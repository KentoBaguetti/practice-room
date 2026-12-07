import { projectRunnerRegistry } from './project-runners.ts';
import { randomUUID } from 'node:crypto';
import { PYTHON_UNITTEST } from '../codebase-domain.ts';
import type { ProblemDifficulty } from '../domain.ts';
import { problemDifficulties } from '../domain.ts';
import { parseCompanies } from './import-draft.ts';
import { InvalidImport, readList, readText, record } from './validation.ts';
import { normalizeTopics } from '../problem-topics.ts';
import { readStarterFiles, starterFitsProjectLimit, starterRoot } from './starter-projects.ts';
import { agentPrompts } from './agent-prompts/index.ts';
import { codebaseBundleFromAgent } from './codebase-bundle.ts';
import type { ImportAgent } from './import-agent.ts';
import { ask, importModel } from './import-provider.ts';
import { ProviderError, RouteError } from './errors.ts';
import type { openStore } from './store.ts';

function field(value: unknown, label: string, limit: number, optional = false) {
  if (optional && (value === undefined || value === '')) return '';
  return readText(value, limit, 'Enter ' + label + ' up to ' + limit + ' bytes.', true).trim();
}

export function createCodebaseAuthoring(store: ReturnType<typeof openStore>, directories: string[], agent: ImportAgent | null) {
  function inspectStarter(value: unknown) {
    const body = record(value);
    const directory = field(body.directory, 'a starter directory', 200);
    const revision = field(body.revision, 'a starter revision', 100);
    let root: string;
    try {
      root = starterRoot(directories, { directory, revision });
    } catch {
      throw new InvalidImport('The specified starter revision could not be opened.');
    }
    const snapshot = readStarterFiles(root);
    if (!starterFitsProjectLimit(snapshot)) {
      throw new InvalidImport('Keep the starter project under 1 MiB including file paths.');
    }
    const files = snapshot.map(({ path }) => path);
    if (!files.length) throw new InvalidImport('The starter revision has no project files.');
    return { directory, revision, files };
  }

  function importStarter(input: unknown) {
    const { directory, revision, files } = inspectStarter(input);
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
    if (body.runTests && !files.some(projectRunnerRegistry[PYTHON_UNITTEST].isTestFile)) {
      throw new InvalidImport('Add a Python unittest file named test_*.py under tests/ to enable the suite.');
    }
    const topics = normalizeTopics(field(body.topics, 'topics', 500, true).split(',').map((topic) => topic.trim()).filter(Boolean));
    const constraints = body.constraints === undefined
      ? []
      : readList(body.constraints, 100, 'Enter up to 100 constraints.', (item) => field(item, 'a constraint', 500));
    const companies = parseCompanies(body.companies);
    const id = 'imported-' + randomUUID();
    store.addProblem({
      id, title, statement, difficulty, topics,
      inputFormat: '', outputFormat: '', constraints, examples: [], hidden: [], starters: {},
      starterProject: {
        directory, revision, aiAssisted: body.aiAssisted,
        ...(entryFile && { entryFile }),
        ...(body.runTests && { testFramework: PYTHON_UNITTEST }),
      },
    }, companies);
    return { id };
  }

  async function generateStarter(body: unknown) {
    const input = record(body);
    let difficulty: ProblemDifficulty | undefined;
    if (typeof input.description !== 'string' || !input.description.trim() || Buffer.byteLength(input.description) > 16000) {
      throw new InvalidImport('Enter a codebase exercise description up to 16,000 bytes.');
    }
    if (typeof input.includeTests !== 'boolean') throw new InvalidImport('Choose whether to generate tests.');
    if (input.difficulty !== undefined && input.difficulty !== '') {
      difficulty = problemDifficulties.find((level) => level === input.difficulty);
      if (!difficulty) throw new InvalidImport('Choose a valid difficulty.');
    }
    const { aiAssisted, includeTests } = input;
    if (aiAssisted !== undefined && typeof aiAssisted !== 'boolean') {
      throw new InvalidImport('Choose whether to design for an AI-assisted interview.');
    }
    const description = input.description.trim();
    const model = importModel(input.model);
    if (!agent) throw new RouteError(503, 'Start Practice Room with Codex enabled to generate a codebase.');

    try {
      const promptInput = {
        description, includeTests,
        ...(difficulty && { difficulty }),
        ...(aiAssisted !== undefined && { aiAssisted }),
      };
      return await ask(agent, agentPrompts.codebaseDraft, promptInput, model,
        (response) => codebaseBundleFromAgent(response, includeTests, aiAssisted));
    } catch (error) {
      if (error instanceof ProviderError) throw error;
      throw new ProviderError(error instanceof InvalidImport
        ? error.message : 'Codex could not generate this codebase. Try again.');
    }
  }

  return { inspectStarter, importStarter, generateStarter };
}
