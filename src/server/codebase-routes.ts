import { randomUUID } from 'node:crypto';
import {
  copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { MAX_CODEBASE_FILE_BYTES, MAX_CODEBASE_PROJECT_BYTES } from '../codebase-domain.ts';
import type { CodebaseAttempt, CodebaseChange } from '../domain.ts';
import type { SeedProblem } from './problems.ts';
import type { runPythonProject } from './runner.ts';
import { isRelativeProjectPath } from './question-bank.ts';
import { codebaseAttemptsDirectory, projectFiles, starterPaths, starterRoot, visibleEntry } from './starter-projects.ts';
import type { openStore } from './store.ts';
import { unifiedDiff } from './text-diff.ts';

function visibleFile(root: string, path: unknown) {
  if (typeof path !== 'string' || !isRelativeProjectPath(path) || !path.split('/').every(visibleEntry)) return;
  const file = join(root, path);
  if (!existsSync(file)) return;
  const metadata = lstatSync(file, { throwIfNoEntry: false });
  if (metadata?.isFile() && realpathSync(file) === file) return file;
}

function snapshotPriority(path: string, activeFile: string | undefined, changed: boolean) {
  if (path === activeFile) return 0;
  if (changed) return 1;
  if (/^tests\/|(?:^|\/)test_[^/]+\.py$/i.test(path)) return 2;
  if (path.endsWith('.py')) return 3;
  if (path.toLowerCase().endsWith('.md')) return 4;
  return 5;
}

function assistantSnapshot(root: string, starter: string | undefined, activeFile?: string) {
  const totalLimit = 96 * 1024;
  const fileLimit = 16 * 1024;
  const paths = projectFiles(root).sort();
  const candidates: { path: string; source: string; diff?: string; priority: number }[] = [];

  for (const path of paths) {
    const file = visibleFile(root, path);
    if (!file || lstatSync(file).size > fileLimit) continue;
    const source = readFileSync(file, 'utf8');
    const original = starter ? visibleFile(starter, path) : undefined;
    const starterSource = original && lstatSync(original).size <= MAX_CODEBASE_FILE_BYTES
      ? readFileSync(original, 'utf8') : undefined;
    const diff = starterSource !== undefined
      ? unifiedDiff(path, starterSource, source)
      : starter ? unifiedDiff(path, '', source) : undefined;
    candidates.push({
      path, source, ...(diff !== undefined && { diff }),
      priority: snapshotPriority(path, activeFile, diff !== undefined),
    });
  }
  candidates.sort((a, b) => a.priority - b.priority || a.path.localeCompare(b.path));

  const files: { path: string; source: string; diff?: string }[] = [];
  let size = 0;
  for (const { priority: _, ...entry } of candidates) {
    const bytes = Buffer.byteLength(JSON.stringify(entry));
    if (size + bytes > totalLimit) continue;
    size += bytes;
    files.push(entry);
  }
  return { files, omittedFiles: paths.length - files.length };
}

function saveFile(root: string, file: string, source: string) {
  const directory = mkdtempSync(join(root, '.save-'));
  try {
    const temporary = join(directory, 'source');
    writeFileSync(temporary, source, 'utf8');
    renameSync(temporary, file);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

type AttemptRoute = {
  Params: { id: string; attempt: string };
  Querystring: { path?: unknown };
  Body: { source?: unknown };
};

export function registerCodebaseRoutes(
  app: FastifyInstance,
  store: ReturnType<typeof openStore>,
  findProblem: (id: string) => SeedProblem | undefined,
  databasePath: string,
  runProject: typeof runPythonProject,
  withRunner: <T>(reply: FastifyReply, task: () => Promise<T>) => Promise<T | FastifyReply>,
) {
  const attemptsRoot = codebaseAttemptsDirectory(databasePath);
  const starterDirectories = starterPaths(databasePath);
  const endpoint = '/api/problems/:id/codebase/attempts';

  app.post<{ Params: { id: string } }>(endpoint, async ({ params: { id } }, reply) => {
    const project = findProblem(id)?.starterProject;
    if (!project) return reply.code(404).send({ message: 'Codebase problem not found.' });
    if (!attemptsRoot) return reply.code(409).send({ message: 'Codebase attempts require a persistent data directory.' });

    let source: string;
    let files: string[];
    try {
      source = starterRoot(starterDirectories, project);
      files = projectFiles(source);
    } catch {
      return reply.code(409).send({ message: 'This starter project revision is unavailable.' });
    }
    if (!files.length || (project.entryFile && !files.includes(project.entryFile))) {
      return reply.code(409).send({ message: 'This starter project is missing its files or opening file.' });
    }

    const attempt: CodebaseAttempt = {
      id: randomUUID(), revision: project.revision, entryFile: project.entryFile ?? null,
    };
    mkdirSync(attemptsRoot, { recursive: true, mode: 0o700 });
    const root = join(realpathSync(attemptsRoot), attempt.id);
    mkdirSync(root, { mode: 0o700 });
    try {
      for (const file of files) {
        const destination = join(root, file);
        mkdirSync(dirname(destination), { recursive: true });
        copyFileSync(join(source, file), destination);
      }
      store.addCodebaseAttempt(id, attempt);
    } catch (error) {
      rmSync(root, { recursive: true, force: true });
      throw error;
    }
    return reply.code(201).send(attempt);
  });

  function findAttempt(id: string, attemptId: string) {
    const problem = findProblem(id);
    const project = problem?.starterProject;
    if (!attemptsRoot || !project || !existsSync(attemptsRoot)) return;
    const attempt = store.codebaseAttempts(id).find(({ id }) => id === attemptId);
    if (!attempt) return;
    const root = join(realpathSync(attemptsRoot), attemptId);
    if (!existsSync(root) || realpathSync(root) !== root) return;
    return { root, problem, project, attempt };
  }

  function findAttemptRoot(id: string, attemptId: string) {
    return findAttempt(id, attemptId)?.root;
  }

  app.get<AttemptRoute>(endpoint + '/:attempt', async ({ params }, reply) => {
    const root = findAttemptRoot(params.id, params.attempt);
    if (!root) return reply.code(404).send({ message: 'Codebase attempt not found.' });
    return { files: projectFiles(root).sort() };
  });

  app.post<{ Params: AttemptRoute['Params']; Body: { testId?: unknown } }>(
    endpoint + '/:attempt/run-tests', async ({ params, body }, reply) => {
      const root = findAttemptRoot(params.id, params.attempt);
      if (!root) return reply.code(404).send({ message: 'Codebase attempt not found.' });
      if (findProblem(params.id)?.starterProject?.testFramework !== 'python-unittest') {
        return reply.code(422).send({ message: 'This project has no configured test suite.' });
      }
      const testId = body?.testId;
      if (testId !== undefined && (typeof testId !== 'string' || !testId.trim() ||
        testId.length > 1024 || /[\x00-\x1f\x7f]/.test(testId))) {
        return reply.code(400).send({ message: 'Choose a valid test from the last run.' });
      }
      return withRunner(reply, async () => {
        const files: Parameters<typeof runProject>[0] = [];
        let bytes = Buffer.byteLength(JSON.stringify({ phase: 'project', language: 'python', files: [], testId }));
        for (const path of projectFiles(root).sort()) {
          const file = visibleFile(root, path);
          if (!file) return reply.code(409).send({ message: 'A project file changed. Try running tests again.' });
          const size = lstatSync(file).size;
          if (size > MAX_CODEBASE_FILE_BYTES || bytes + size > MAX_CODEBASE_PROJECT_BYTES) {
            return reply.code(413).send({ message: 'Keep each project file under 64 KiB and the test snapshot under 1 MiB.' });
          }
          const entry = { path, source: readFileSync(file, 'utf8') };
          bytes += Buffer.byteLength(JSON.stringify(entry)) + Number(files.length > 0);
          if (bytes > MAX_CODEBASE_PROJECT_BYTES) return reply.code(413).send({ message: 'The project test snapshot exceeds 1 MiB.' });
          files.push(entry);
        }
        return runProject(files, testId);
      });
    },
  );

  function compareAttempt(params: AttemptRoute['Params'], reply: FastifyReply) {
    const found = findAttempt(params.id, params.attempt);
    if (!found) {
      reply.code(404).send({ message: 'Codebase attempt not found.' });
      return;
    }
    try {
      const baseline = starterRoot(starterDirectories, found.project, found.attempt.revision);
      return { baseline, root: found.root };
    } catch {
      reply.code(409).send({ message: 'The starter revision for this attempt is unavailable.' });
    }
  }

  app.get<AttemptRoute>(endpoint + '/:attempt/changes', async ({ params }, reply) => {
    const comparison = compareAttempt(params, reply);
    if (!comparison) return reply;
    const { baseline, root } = comparison;
    const paths = new Set([...projectFiles(baseline), ...projectFiles(root)]);
    const changes: CodebaseChange[] = [];
    for (const path of [...paths].sort()) {
      const original = visibleFile(baseline, path);
      const modified = visibleFile(root, path);
      if (!original && !modified) continue;
      if (!original) changes.push({ path, status: 'added' });
      else if (!modified) changes.push({ path, status: 'deleted' });
      else if (!readFileSync(original).equals(readFileSync(modified))) changes.push({ path, status: 'modified' });
    }
    return { changes };
  });

  app.get<AttemptRoute>(endpoint + '/:attempt/changes/file', async ({ params, query }, reply) => {
    const comparison = compareAttempt(params, reply);
    if (!comparison) return reply;
    const original = visibleFile(comparison.baseline, query.path);
    const modified = visibleFile(comparison.root, query.path);
    if (!original && !modified) return reply.code(404).send({ message: 'Project file not found.' });
    if ([original, modified].some((file) => file && lstatSync(file).size > MAX_CODEBASE_FILE_BYTES)) {
      return reply.code(413).send({ message: 'Diffs are available for files up to 64 KiB.' });
    }
    return {
      original: original ? readFileSync(original, 'utf8') : '',
      modified: modified ? readFileSync(modified, 'utf8') : '',
    };
  });

  app.route<AttemptRoute>({
    method: ['GET', 'PUT'],
    url: endpoint + '/:attempt/file',
    async handler({ params, query, body, method }, reply) {
      const root = findAttemptRoot(params.id, params.attempt);
      if (!root) return reply.code(404).send({ message: 'Codebase attempt not found.' });
      const file = visibleFile(root, query.path);
      if (!file) {
        return reply.code(404).send({ message: 'Project file not found.' });
      }
      if (method === 'GET') return { source: readFileSync(file, 'utf8') };
      if (typeof body?.source !== 'string' || Buffer.byteLength(body.source) > MAX_CODEBASE_FILE_BYTES) {
        return reply.code(400).send({ message: 'Save a text file up to 64 KiB.' });
      }
      saveFile(root, file, body.source);
      return { saved: true };
    },
  });

  function attemptSnapshot(found: NonNullable<ReturnType<typeof findAttempt>>) {
    return (activeFile?: string) => {
      let baseline: string | undefined;
      try {
        baseline = starterRoot(starterDirectories, found.project, found.attempt.revision);
      } catch {
        // An old attempt can still be shared when its starter is unavailable.
      }
      return assistantSnapshot(found.root, baseline, activeFile);
    };
  }

  return {
    helper({ id, attempt: attemptId }: { id: string; attempt?: string }) {
      const found = attemptId && findAttempt(id, attemptId);
      if (!found || found.project.aiAssisted !== true) return;
      return {
        kind: 'helper' as const,
        scope: found.attempt.id,
        problem: found.problem,
        snapshot: attemptSnapshot(found),
      };
    },
    interviewer({ id, attempt: attemptId }: { id: string; attempt?: string }) {
      const found = attemptId && findAttempt(id, attemptId);
      if (!found) return;
      return {
        kind: 'codebase-interviewer' as const,
        scope: 'interviewer:' + found.attempt.id,
        problem: found.problem,
        snapshot: attemptSnapshot(found),
        ...(found.project.aiAssisted === true && {
          helperTranscript() {
            const active = store.interviews.active(id, found.attempt.id);
            if (!active) return [];
            return store.interviews.view(active).messages.map(({ role, text }) => ({ role, text }));
          },
        }),
      };
    },
  };
}
