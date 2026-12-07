import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { isProjectTestFile, isStarterRevision, MAX_CODEBASE_FILE_BYTES } from '../codebase-domain.ts';
import { normalizeTopics } from '../problem-topics.ts';
import { problemDifficulties } from '../domain.ts';
import { InvalidImport, parseCompanies, record } from './import-draft.ts';
import type { SeedProblem, StarterProject } from './problems.ts';
import { questionDirectory } from './question-bank.ts';
import {
  isPortableStarterPath, isStarterText, MANAGED_BUNDLE_PREFIX, MAX_STARTER_FILES,
  readStarterFiles, starterFitsProjectLimit, starterPaths, starterRoot,
} from './starter-projects.ts';
import type { openStore } from './store.ts';

const format = 'practice-room-codebase';
const maxBundleBytes = 2 * 1024 * 1024;

type BundleFile = { path: string; source: string };
type BundleQuestion = Pick<SeedProblem, 'id' | 'title' | 'statement' | 'difficulty' | 'topics' |
  'inputFormat' | 'outputFormat' | 'constraints'> & { companies: string[]; starterProject: StarterProject };

export interface CodebaseBundle {
  format: typeof format;
  version: 1;
  question: BundleQuestion;
  files: BundleFile[];
}

function textField(value: unknown, label: string, limit: number, required = false) {
  if (typeof value !== 'string' || Buffer.byteLength(value) > limit || (required && !value.trim())) {
    throw new InvalidImport('Enter ' + label + ' as text up to ' + limit + ' bytes.');
  }
  return value;
}

function textList(value: unknown, label: string, count: number, limit: number) {
  if (!Array.isArray(value) || value.length > count) throw new InvalidImport('Enter up to ' + count + ' ' + label + '.');
  return value.map((item) => textField(item, label, limit, true));
}

function parseQuestion(value: unknown): BundleQuestion {
  const question = record(value);
  const starter = record(question.starterProject);
  const id = textField(question.id, 'a question ID', 100, true);
  if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) throw new InvalidImport('The bundle question ID is invalid.');
  const difficulty = problemDifficulties.find((candidate) => candidate === question.difficulty);
  if (!difficulty) throw new InvalidImport('Choose a difficulty.');
  const directory = textField(starter.directory, 'a starter directory', 512, true);
  const revision = textField(starter.revision, 'a starter revision', 100, true);
  const entryFile = starter.entryFile === undefined ? undefined : textField(starter.entryFile, 'an opening file', 512, true);
  if (!isPortableStarterPath(directory) || !isStarterRevision(revision) ||
    (entryFile && !isPortableStarterPath(entryFile))) {
    throw new InvalidImport('The bundle contains an invalid starter directory, revision, or opening file.');
  }
  if ((starter.aiAssisted !== undefined && typeof starter.aiAssisted !== 'boolean') ||
    (starter.testFramework !== undefined && starter.testFramework !== 'python-unittest')) {
    throw new InvalidImport('The bundle contains invalid AI Helper or test settings.');
  }
  return {
    id,
    difficulty,
    title: textField(question.title, 'a title', 120, true),
    statement: textField(question.statement, 'a task statement', 16000, true),
    inputFormat: textField(question.inputFormat, 'an input description', 4096),
    outputFormat: textField(question.outputFormat, 'an output description', 4096),
    topics: normalizeTopics(textList(question.topics, 'topics', 50, 100)),
    constraints: textList(question.constraints, 'constraints', 100, 500),
    companies: parseCompanies(question.companies),
    starterProject: {
      directory, revision,
      ...(entryFile && { entryFile }),
      ...(starter.aiAssisted !== undefined && { aiAssisted: starter.aiAssisted }),
      ...(starter.testFramework && { testFramework: starter.testFramework }),
    },
  };
}

function parseFiles(value: unknown, starter: StarterProject): BundleFile[] {
  if (!Array.isArray(value) || !value.length || value.length > MAX_STARTER_FILES) {
    throw new InvalidImport('A bundle must contain 1 to ' + MAX_STARTER_FILES + ' starter files.');
  }
  const files = new Set<string>();
  const directories = new Map<string, string>();
  const comparable = (path: string) => path.normalize('NFC').toLowerCase();
  const result = value.map((entry) => {
    const file = record(entry);
    const path = textField(file.path, 'a starter file path', 512, true);
    const source = textField(file.source, 'each starter file', MAX_CODEBASE_FILE_BYTES);
    if (!isPortableStarterPath(path) || !isStarterText(source)) {
      throw new InvalidImport('Starter files must contain UTF-8 text and use visible relative paths.');
    }
    const key = comparable(path);
    const parts = path.split('/');
    let prefix = '';
    for (const segment of parts.slice(0, -1)) {
      prefix = prefix ? prefix + '/' + segment : segment;
      const directory = comparable(prefix);
      if (files.has(directory) || (directories.has(directory) && directories.get(directory) !== prefix)) {
        throw new InvalidImport('The bundle contains conflicting starter paths.');
      }
      directories.set(directory, prefix);
    }
    if (files.has(key) || directories.has(key)) {
      throw new InvalidImport('The bundle contains conflicting starter paths.');
    }
    files.add(key);
    return { path, source };
  });
  if (starter.entryFile && !result.some(({ path }) => path === starter.entryFile)) {
    throw new InvalidImport('The bundle is missing its opening file.');
  }
  if (starter.testFramework && !result.some(({ path }) => isProjectTestFile(path))) {
    throw new InvalidImport('The bundle is missing its Python unittest files.');
  }
  if (!starterFitsProjectLimit(result)) {
    throw new InvalidImport('Keep the starter project under 1 MiB including file paths.');
  }
  return result;
}

export function codebaseBundleFromAgent(value: unknown, includeTests: boolean, aiAssisted?: boolean): CodebaseBundle {
  const output = record(value);
  const draft = record(output.question);
  const id = 'imported-' + randomUUID();
  const question = parseQuestion({
    ...draft, id, companies: [], inputFormat: '', outputFormat: '',
    starterProject: {
      directory: id, revision: 'v1',
      entryFile: textField(draft.entryFile, 'an opening file', 512, true),
      ...(aiAssisted !== undefined && { aiAssisted }),
      ...(includeTests && { testFramework: 'python-unittest' }),
    },
  });
  if (!Array.isArray(output.files) || output.files.length > 16) {
    throw new InvalidImport('Return up to 16 starter files.');
  }
  const files = parseFiles(output.files, question.starterProject);
  const isTest = (path: string) => path.toLowerCase().startsWith('tests/') ||
    /(^|\/)(test_[^/]+|[^/]+_test)\.py$/i.test(path);
  const pythonSources = files.filter(({ path }) => path.endsWith('.py') && !isTest(path));
  if (pythonSources.length < 2 || !pythonSources.some(({ path }) => path === question.starterProject.entryFile)) {
    throw new InvalidImport('Return at least two Python source files and open one of them.');
  }
  if (!includeTests && files.some(({ path }) => isTest(path))) {
    throw new InvalidImport('Omit test files when test generation is disabled.');
  }
  return { format, version: 1, question, files };
}

export function registerCodebaseBundleRoutes(
  app: FastifyInstance,
  store: ReturnType<typeof openStore>,
  findProblem: (id: string) => SeedProblem | undefined,
  databasePath: string,
) {
  const directories = starterPaths(databasePath);
  app.get<{ Params: { id: string } }>('/api/problems/:id/codebase/bundle', async ({ params: { id } }, reply) => {
    const problem = findProblem(id);
    if (!problem?.starterProject) return reply.code(404).send({ message: 'Codebase problem not found.' });
    let root: string;
    try {
      root = starterRoot(directories, problem.starterProject);
    } catch {
      return reply.code(409).send({ message: 'This starter project revision is unavailable.' });
    }
    try {
      const question = parseQuestion({ ...problem, companies: store.companies(id) });
      const files = parseFiles(readStarterFiles(root), question.starterProject);
      return reply.header('Content-Disposition', 'attachment; filename="' + question.id + '.codebase.json"')
        .send({ format, version: 1, question, files });
    } catch (error) {
      if (error instanceof InvalidImport) return reply.code(422).send({ message: error.message });
      throw error;
    }
  });

  app.post('/api/codebase/bundles', { bodyLimit: maxBundleBytes }, async ({ body }, reply) => {
    if (!databasePath || databasePath === ':memory:') {
      return reply.code(409).send({ message: 'Bundle imports require a persistent data directory.' });
    }

    let question: BundleQuestion;
    let files: BundleFile[];
    try {
      const bundle = record(body);
      if (bundle.format !== format || bundle.version !== 1) {
        throw new InvalidImport('Choose a Practice Room codebase bundle with version 1.');
      }
      question = parseQuestion(bundle.question);
      files = parseFiles(bundle.files, question.starterProject);
    } catch (error) {
      if (error instanceof InvalidImport) return reply.code(400).send({ message: error.message });
      throw error;
    }

    const id = store.getProblem(question.id) || store.codebaseAttempts(question.id).length
      ? 'imported-' + randomUUID()
      : question.id;
    const bank = realpathSync(questionDirectory(databasePath));
    const starters = join(bank, 'starter-projects');
    mkdirSync(starters, { recursive: true });
    if (realpathSync(starters) !== starters) {
      return reply.code(409).send({ message: 'Keep the starter projects directory inside the local question bank.' });
    }
    const starterDirectory = mkdtempSync(join(starters, MANAGED_BUNDLE_PREFIX));
    try {
      const { companies, starterProject, ...metadata } = question;
      const revision = join(starterDirectory, starterProject.revision);
      for (const { path, source } of files) {
        const destination = join(revision, path);
        mkdirSync(dirname(destination), { recursive: true });
        writeFileSync(destination, source, { flag: 'wx' });
      }
      store.addProblem({
        ...metadata, id, examples: [], hidden: [], starters: {},
        starterProject: { ...starterProject, directory: basename(starterDirectory) },
      }, companies);
    } catch (error) {
      rmSync(starterDirectory, { recursive: true, force: true });
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
        return reply.code(409).send({ message: 'An exercise or starter file already exists. Try importing the bundle again.' });
      }
      throw error;
    }
    return reply.code(201).send({ id });
  });
}
