import { isProjectTestFramework, projectJob } from './project-runners.ts';
import type { ProjectTestFramework } from './project-runners.ts';
import type { ProjectTestFile } from './docker-runner.ts';
import { authorChecks, checkRosterTests, submissionVerdict } from './project-checks.ts';
import { fitsText } from './validation.ts';
import { recoverDeletion, writeTextAtomically } from './fs-utils.ts';
import { randomUUID } from 'node:crypto';
import {
  copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmdirSync, rmSync, unlinkSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { MAX_CODEBASE_FILE_BYTES, MAX_CODEBASE_PROJECT_BYTES, PYTHON_UNITTEST } from '../codebase-domain.ts';
import type { CodebaseAttempt, CodebaseChange, CodebaseSubmission } from '../domain.ts';
import type { SeedProblem } from './problems.ts';
import type { runProject as executeProject } from './runner.ts';
import { isRelativeProjectPath } from './question-bank.ts';
import { codebaseAttemptsDirectory, isPortableStarterPath, isStarterText, MAX_STARTER_FILES, projectFiles, starterPaths, starterRoot, visibleEntry } from './starter-projects.ts';
import type { openStore } from './store.ts';
import { ConflictError, NotFoundError, RouteError, ValidationError } from './errors.ts';
import { createCodebaseAuthoring } from './codebase-import.ts';
import { createCodebaseBundles } from './codebase-bundle.ts';
import type { ImportAgent } from './import-agent.ts';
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

export function createCodebaseService(
  store: ReturnType<typeof openStore>,
  findProblem: (id: string) => SeedProblem | undefined,
  databasePath: string,
  runProject: typeof executeProject,
  agent: ImportAgent | null,
) {
  const attemptsRoot = codebaseAttemptsDirectory(databasePath);
  const starterDirectories = starterPaths(databasePath);
  const authoring = createCodebaseAuthoring(store, starterDirectories, agent);
  const bundles = createCodebaseBundles(store, findProblem, databasePath, starterDirectories);

  function startAttempt(id: string) {
    const project = findProblem(id)?.starterProject;
    if (!project) throw new NotFoundError('Codebase problem not found.');
    if (!attemptsRoot) throw new ConflictError('Codebase attempts require a persistent data directory.');

    let source: string;
    let files: string[];
    try {
      source = starterRoot(starterDirectories, project);
      files = projectFiles(source);
    } catch {
      throw new ConflictError('This starter project revision is unavailable.');
    }
    if (!files.length || (project.entryFile && !files.includes(project.entryFile))) {
      throw new ConflictError('This starter project is missing its files or opening file.');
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
    return attempt;
  }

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

  function requireAttempt(id: string, attemptId: string) {
    const found = findAttempt(id, attemptId);
    if (!found) throw new NotFoundError('Codebase attempt not found.');
    return found;
  }

  function listFiles(id: string, attemptId: string) {
    const { root, problem, attempt } = requireAttempt(id, attemptId);
    return {
      files: projectFiles(root).sort(),
      ...(authorChecks(problem, attempt.revision) && { submissions: store.codebaseSubmissions(attemptId) }),
    };
  }

  function projectSnapshot(root: string, testFramework: ProjectTestFramework, testId?: string, checks?: ProjectTestFile) {
    const files = checks ? [checks] : [];
    let bytes = Buffer.byteLength(JSON.stringify(projectJob(testFramework, files, testId)));
    for (const path of projectFiles(root).sort()) {
      // Replace the entire discovery directory, including package hooks and nested suites.
      if (checks && (path === 'tests' || path.startsWith('tests/'))) continue;
      const file = visibleFile(root, path);
      if (!file) throw new ConflictError('A project file changed. Try running tests again.');
      const size = lstatSync(file).size;
      if (size > MAX_CODEBASE_FILE_BYTES || bytes + size > MAX_CODEBASE_PROJECT_BYTES) {
        throw new RouteError(413, 'Keep each project file under 64 KiB and the test snapshot under 1 MiB.');
      }
      const entry = { path, source: readFileSync(file, 'utf8') };
      bytes += Buffer.byteLength(JSON.stringify(entry)) + Number(files.length > 0);
      if (bytes > MAX_CODEBASE_PROJECT_BYTES) throw new RouteError(413, 'The project test snapshot exceeds 1 MiB.');
      files.push(entry);
    }
    return files;
  }

  function prepareSubmission(id: string, attemptId: string) {
    const { root, problem, attempt } = requireAttempt(id, attemptId);
    const checks = authorChecks(problem, attempt.revision);
    if (!checks) throw new RouteError(422, 'This attempt has no author checks.');
    return async () => {
      const files = projectSnapshot(root, PYTHON_UNITTEST, undefined, checks);
      // Capture both snapshots before awaiting the runner so later edits cannot affect grading.
      const rosterTests = id === 'attendance-csv' ? projectSnapshot(root, PYTHON_UNITTEST) : undefined;
      let verdict: CodebaseSubmission['verdict'];
      try {
        verdict = submissionVerdict(await runProject(files, undefined, PYTHON_UNITTEST));
        if (verdict === 'passed' && rosterTests) verdict = await checkRosterTests(rosterTests, runProject);
      } catch {
        verdict = 'incomplete';
      }
      const submission = store.recordCodebaseSubmission(attemptId, verdict);
      if (verdict !== 'incomplete') store.recordCodebaseActivity(id, attemptId);
      return submission;
    };
  }

  function prepareTestRun(id: string, attemptId: string, testId: unknown) {
    const { root, project } = requireAttempt(id, attemptId);
    const { testFramework } = project;
    if (!isProjectTestFramework(testFramework)) {
      throw new RouteError(422, 'This project has no configured test suite.');
    }
    if (testId !== undefined && (typeof testId !== 'string' || !testId.trim() ||
      testId.length > 1024 || /[\x00-\x1f\x7f]/.test(testId))) {
      throw new ValidationError('Choose a valid test from the last run.');
    }
    return async () => {
      const files = projectSnapshot(root, testFramework, testId);
      const result = await runProject(files, testId, testFramework);
      const verdict = store.recordCodebaseRun(attemptId, testId, result);
      if (verdict !== 'incomplete') store.recordCodebaseActivity(id, attemptId);
      return result;
    };
  }

  function compareAttempt(id: string, attemptId: string) {
    const found = requireAttempt(id, attemptId);
    try {
      return { root: found.root, baseline: starterRoot(starterDirectories, found.project, found.attempt.revision) };
    } catch {
      throw new ConflictError('The starter revision for this attempt is unavailable.');
    }
  }

  function changes(id: string, attemptId: string) {
    const { baseline, root } = compareAttempt(id, attemptId);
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
  }

  function diff(id: string, attemptId: string, path: unknown) {
    const comparison = compareAttempt(id, attemptId);
    const original = visibleFile(comparison.baseline, path);
    const modified = visibleFile(comparison.root, path);
    if (!original && !modified) throw new NotFoundError('Project file not found.');
    if ([original, modified].some((file) => file && lstatSync(file).size > MAX_CODEBASE_FILE_BYTES)) {
      throw new RouteError(413, 'Diffs are available for files up to 64 KiB.');
    }
    return {
      original: original ? readFileSync(original, 'utf8') : '',
      modified: modified ? readFileSync(modified, 'utf8') : '',
    };
  }

  function requireFile(id: string, attemptId: string, path: unknown) {
    const file = visibleFile(requireAttempt(id, attemptId).root, path);
    if (!file) throw new NotFoundError('Project file not found.');
    return file;
  }

  function readFile(id: string, attemptId: string, path: unknown) {
    return { source: readFileSync(requireFile(id, attemptId, path), 'utf8') };
  }

  function writableFile(root: string, path: string) {
    const segments = path.split('/');
    const comparable = (name: string) => name.normalize('NFC').toLowerCase();
    let parent = root;
    for (const [index, segment] of segments.entries()) {
      const entries = readdirSync(parent);
      if (entries.some((name) => name !== segment && comparable(name) === comparable(segment))) {
        throw new ConflictError('A project path differs only by case or Unicode normalization.');
      }
      if (!entries.includes(segment)) break;
      const candidate = join(parent, segment);
      const stat = lstatSync(candidate, { throwIfNoEntry: false });
      if (!stat || (index === segments.length - 1 ? !stat.isFile() : !stat.isDirectory()) ||
        realpathSync(candidate) !== candidate) {
        throw new NotFoundError('Project file not found.');
      }
      parent = candidate;
    }
    return join(root, path);
  }

  function saveFile(id: string, attemptId: string, path: unknown, source: unknown, createOnly = false) {
    const { root, project } = requireAttempt(id, attemptId);
    if (typeof path !== 'string' || !isPortableStarterPath(path)) {
      if (createOnly) throw new ValidationError('Enter a relative path such as utils/helpers.py without hidden folders or parent directories.');
      throw new NotFoundError('Project file not found.');
    }
    if (!fitsText(source, MAX_CODEBASE_FILE_BYTES) || !isStarterText(source)) {
      throw new ValidationError('Save a UTF-8 text file up to 64 KiB without NUL bytes.');
    }
    const destination = writableFile(root, path);
    const paths = projectFiles(root);
    const existing = paths.includes(path);
    const duplicate = () => new RouteError(412, 'A file with this path already exists.');
    if (createOnly && existing) throw duplicate();
    const framework = project.testFramework ?? PYTHON_UNITTEST;
    const overhead = Buffer.byteLength(JSON.stringify(projectJob(framework, [])));
    const entryBytes = (path: string, source: string) => Buffer.byteLength(JSON.stringify({ path, source }));
    const nextBytes = entryBytes(path, source);
    let bytes = overhead + nextBytes + paths.length - Number(existing);
    let previousBytes = 0;
    for (const currentPath of paths) {
      const file = join(root, currentPath);
      const stat = lstatSync(file, { throwIfNoEntry: false });
      if (!stat?.isFile() || realpathSync(file) !== file) throw new ConflictError('A project file changed. Try saving again.');
      const size = stat.size;
      // Large legacy files already exceed the budget. Avoid reading them just to estimate their contribution.
      const contents = size > MAX_CODEBASE_PROJECT_BYTES ? undefined : readFileSync(file, 'utf8');
      if (currentPath === path && contents === source) return { saved: true };
      const currentBytes = contents === undefined ? size : entryBytes(currentPath, contents);
      if (currentPath === path) previousBytes = currentBytes;
      else bytes += currentBytes;
    }
    // Existing attempts over the current limits can still be edited without growing them.
    if ((!existing && paths.length >= MAX_STARTER_FILES) ||
      (bytes > MAX_CODEBASE_PROJECT_BYTES && (!existing || nextBytes > previousBytes))) {
      throw new RouteError(413, 'Keep the project under 1 MiB and at most ' + MAX_STARTER_FILES + ' files.');
    }
    mkdirSync(dirname(destination), { recursive: true });
    try {
      writeTextAtomically(destination, source, !createOnly);
    } catch (error) {
      if (createOnly && (error as NodeJS.ErrnoException).code === 'EEXIST') throw duplicate();
      throw error;
    }
    store.recordCodebaseActivity(id, attemptId);
    return { saved: true };
  }

  function deleteFile(id: string, attemptId: string, path: unknown) {
    const { root } = requireAttempt(id, attemptId);
    const file = visibleFile(root, path);
    if (!file) throw new NotFoundError('Project file not found.');
    unlinkSync(file);
    store.recordCodebaseActivity(id, attemptId);
    recoverDeletion(() => {
      for (let parent = dirname(file); parent !== root; parent = dirname(parent)) {
        try {
          rmdirSync(parent);
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code;
          if (code === 'ENOTEMPTY' || code === 'EEXIST') break;
          if (code !== 'ENOENT') throw error;
        }
      }
    }, 'prune empty directories in attempt ' + attemptId);
    return { deleted: true };
  }

  function testRuns(id: string, attemptId: string) {
    requireAttempt(id, attemptId);
    return { runs: store.codebaseRuns(attemptId) };
  }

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
    ...authoring, ...bundles, startAttempt, listFiles, prepareTestRun, prepareSubmission, changes, diff, readFile, saveFile, deleteFile, testRuns,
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
