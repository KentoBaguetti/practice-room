import { randomUUID } from 'node:crypto';
import {
  copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { CodebaseAttempt } from '../domain.ts';
import type { SeedProblem } from './problems.ts';
import type { runPythonProject } from './runner.ts';
import { isRelativeProjectPath, validateStarterProject } from './question-bank.ts';
import type { openStore } from './store.ts';

const starters = fileURLToPath(new URL('../../starter-projects/', import.meta.url));
const maxFileBytes = 64 * 1024;
const maxProjectBytes = 1024 * 1024;

function visibleEntry(name: string) {
  return !name.startsWith('.') && name !== '__pycache__';
}

function projectFiles(root: string, prefix = ''): string[] {
  return readdirSync(join(root, prefix), { withFileTypes: true }).flatMap((entry) => {
    if (!visibleEntry(entry.name)) return [];
    const path = prefix + entry.name;
    if (entry.isDirectory()) return projectFiles(root, path + '/');
    return entry.isFile() ? [path] : [];
  });
}

function visibleFile(root: string, path: unknown) {
  if (typeof path !== 'string' || !isRelativeProjectPath(path) || !path.split('/').every(visibleEntry)) return;
  const file = join(root, path);
  if (!existsSync(file)) return;
  const metadata = lstatSync(file, { throwIfNoEntry: false });
  if (metadata?.isFile() && realpathSync(file) === file) return file;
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
  const attemptsRoot = databasePath && databasePath !== ':memory:'
    ? resolve(dirname(databasePath), 'codebase-attempts') : null;
  const endpoint = '/api/problems/:id/codebase/attempts';

  app.post<{ Params: { id: string } }>(endpoint, async ({ params: { id } }, reply) => {
    const project = findProblem(id)?.starterProject;
    if (!project) return reply.code(404).send({ message: 'Codebase problem not found.' });
    if (!attemptsRoot) return reply.code(409).send({ message: 'Codebase attempts require a persistent data directory.' });

    let source: string;
    let files: string[];
    try {
      validateStarterProject(project);
      if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(project.revision)) throw new Error('Invalid revision');
      source = join(realpathSync(starters), project.directory, project.revision);
      if (realpathSync(source) !== source) throw new Error('Linked starter directory');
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

  function findAttemptRoot(id: string, attemptId: string) {
    if (!attemptsRoot || !findProblem(id)?.starterProject) return;
    if (!store.codebaseAttempts(id).some(({ id }) => id === attemptId)) return;
    if (!existsSync(attemptsRoot)) return;
    const root = join(realpathSync(attemptsRoot), attemptId);
    if (!existsSync(root) || realpathSync(root) !== root) return;
    return root;
  }

  app.get<AttemptRoute>(endpoint + '/:attempt', async ({ params }, reply) => {
    const root = findAttemptRoot(params.id, params.attempt);
    if (!root) return reply.code(404).send({ message: 'Codebase attempt not found.' });
    return { files: projectFiles(root).sort() };
  });

  app.post<AttemptRoute>(endpoint + '/:attempt/run-tests', async ({ params }, reply) => {
    const root = findAttemptRoot(params.id, params.attempt);
    if (!root) return reply.code(404).send({ message: 'Codebase attempt not found.' });
    if (findProblem(params.id)?.starterProject?.testFramework !== 'python-unittest') {
      return reply.code(422).send({ message: 'This project has no configured test suite.' });
    }
    return withRunner(reply, async () => {
      const files: Parameters<typeof runProject>[0] = [];
      let bytes = Buffer.byteLength('{"phase":"project","language":"python","files":[]}');
      for (const path of projectFiles(root).sort()) {
        const file = visibleFile(root, path);
        if (!file) return reply.code(409).send({ message: 'A project file changed. Try running tests again.' });
        const size = lstatSync(file).size;
        if (size > maxFileBytes || bytes + size > maxProjectBytes) {
          return reply.code(413).send({ message: 'Keep each project file under 64 KiB and the test snapshot under 1 MiB.' });
        }
        const entry = { path, source: readFileSync(file, 'utf8') };
        bytes += Buffer.byteLength(JSON.stringify(entry)) + Number(files.length > 0);
        if (bytes > maxProjectBytes) return reply.code(413).send({ message: 'The project test snapshot exceeds 1 MiB.' });
        files.push(entry);
      }
      return runProject(files);
    });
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
      if (typeof body?.source !== 'string' || Buffer.byteLength(body.source) > maxFileBytes) {
        return reply.code(400).send({ message: 'Save a text file up to 64 KiB.' });
      }
      saveFile(root, file, body.source);
      return { saved: true };
    },
  });
}
