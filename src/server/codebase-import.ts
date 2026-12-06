import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { problemDifficulties } from '../domain.ts';
import { InvalidImport, parseCompanies, record } from './import-draft.ts';
import { normalizeTopics } from '../problem-topics.ts';
import { projectFiles, starterPaths, starterRoot } from './starter-projects.ts';
import type { openStore } from './store.ts';

function field(value: unknown, label: string, limit: number, optional = false) {
  if (optional && (value === undefined || value === '')) return '';
  if (typeof value !== 'string' || !value.trim() || Buffer.byteLength(value) > limit) {
    throw new InvalidImport('Enter ' + label + ' up to ' + limit + ' bytes.');
  }
  return value.trim();
}

export function registerCodebaseImport(app: FastifyInstance, store: ReturnType<typeof openStore>, databasePath: string) {
  const directories = starterPaths(databasePath);
  function inspect(value: unknown) {
    const body = record(value);
    const directory = field(body.directory, 'a starter directory', 200);
    const revision = field(body.revision, 'a starter revision', 100);
    let files: string[];
    try {
      files = projectFiles(starterRoot(directories, { directory, revision })).sort();
    } catch {
      throw new InvalidImport('The specified starter revision could not be opened.');
    }
    if (!files.length) throw new InvalidImport('The starter revision has no project files.');
    return { directory, revision, files };
  }

  app.post('/api/import/codebase/preview', async ({ body }, reply) => {
    try {
      return inspect(body);
    } catch (error) {
      if (error instanceof InvalidImport) return reply.code(400).send({ message: error.message });
      throw error;
    }
  });

  app.post('/api/import/codebase', async ({ body: input }, reply) => {
    try {
      const { directory, revision, files } = inspect(input);
      const body = record(input);
      const title = field(body.title, 'a title', 120);
      const statement = field(body.statement, 'a task and acceptance criteria', 16000);
      const difficulty = problemDifficulties.find((item) => item === body.difficulty);
      if (!difficulty) throw new InvalidImport('Choose a difficulty.');
      const entryFile = field(body.entryFile, 'an opening file', 300, true);
      if (entryFile && !files.includes(entryFile)) throw new InvalidImport('Choose an opening file from the starter.');
      if (typeof body.aiAssisted !== 'boolean' || typeof body.runTests !== 'boolean') {
        throw new InvalidImport('Choose whether to enable the AI Helper and Python tests.');
      }
      if (body.runTests && !files.some((path) => /^tests\/(?:.*\/)?test_.*\.py$/.test(path))) {
        throw new InvalidImport('Add a Python unittest file named test_*.py under tests/ to enable the suite.');
      }
      const topics = normalizeTopics(field(body.topics, 'topics', 500, true).split(',').map((topic) => topic.trim()).filter(Boolean));
      const constraints = body.constraints === undefined
        ? []
        : Array.isArray(body.constraints) && body.constraints.length <= 100
          ? body.constraints.map((item) => field(item, 'a constraint', 500))
          : (() => { throw new InvalidImport('Enter up to 100 constraints.'); })();
      const companies = parseCompanies(body.companies);
      const id = 'imported-' + randomUUID();
      store.addProblem({
        id, title, statement, difficulty, topics,
        inputFormat: '', outputFormat: '', constraints, examples: [], hidden: [], starters: {},
        starterProject: {
          directory, revision, aiAssisted: body.aiAssisted,
          ...(entryFile && { entryFile }),
          ...(body.runTests && { testFramework: 'python-unittest' }),
        },
      }, companies);
      return reply.code(201).send({ id });
    } catch (error) {
      if (error instanceof InvalidImport) return reply.code(400).send({ message: error.message });
      throw error;
    }
  });
}
