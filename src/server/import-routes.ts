import type { FastifyInstance, FastifyReply } from 'fastify';
import { agentPrompts } from './agent-prompts/index.ts';
import { codebaseBundleFromAgent } from './codebase-bundle.ts';
import { MAX_PROBLEM_CASES, problemDifficulties } from '../domain.ts';
import type { Example, ProblemCaseState, ProblemDifficulty } from '../domain.ts';
import { CODEX_MODEL_ID, MAX_IMPORT_CASES } from '../import-domain.ts';
import { ImportAgentError } from './import-agent.ts';
import type { ImportAgent } from './import-agent.ts';
import { casesFromAgent, draftFromAgent, importedProblem, InvalidImport, manualDraft, parseImportFormat, parseImportSource, parseProblemDraft, record } from './import-draft.ts';
import type { openStore } from './store.ts';
import type { SeedProblem } from './problems.ts';
import { judgingCases, problemCaseCount } from './problem-cases.ts';

// Import requests can contain a 128 KiB statement plus up to twelve cases, escaped as JSON.
const largeBody = { bodyLimit: 3 * 1024 * 1024 };

function badDraft(reply: FastifyReply, error: unknown) {
  if (!(error instanceof InvalidImport)) throw error;
  return reply.code(400).send({ message: error.message });
}

function importModel(value: unknown) {
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string' || !CODEX_MODEL_ID.test(value)) {
    throw new InvalidImport('Enter a valid Codex model ID or leave the model blank to use the default.');
  }
  return value;
}

async function ask<T>(agent: ImportAgent, instructions: string, input: unknown, model: string | undefined, validate: (value: unknown) => T): Promise<T> {
  try {
    return validate(await agent.complete(instructions, input, model));
  } catch (error) {
    if (!(error instanceof InvalidImport)) throw error;
    return validate(await agent.complete(instructions + '\n\nValidation feedback: ' + error.message + '\nReturn only valid JSON matching the requested shape.', input, model));
  }
}

export function registerImportRoutes(app: FastifyInstance, store: ReturnType<typeof openStore>, agent: ImportAgent | null) {
  app.get('/api/import/status', async () => {
    if (!agent) return { provider: null, models: [] };
    try {
      return { provider: agent.provider, models: await agent.models?.() ?? [] };
    } catch {
      return { provider: null, models: [] };
    }
  });

  app.post('/api/import/codebase/generate', async ({ body }, reply) => {
    let description: string;
    let includeTests: boolean;
    let difficulty: ProblemDifficulty | undefined;
    let aiAssisted: boolean | undefined;
    let model: string | undefined;
    try {
      const input = record(body);
      if (typeof input.description !== 'string' || !input.description.trim() || Buffer.byteLength(input.description) > 16000) {
        throw new InvalidImport('Enter a codebase exercise description up to 16,000 bytes.');
      }
      if (typeof input.includeTests !== 'boolean') throw new InvalidImport('Choose whether to generate tests.');
      if (input.difficulty !== undefined && input.difficulty !== '') {
        difficulty = problemDifficulties.find((level) => level === input.difficulty);
        if (!difficulty) throw new InvalidImport('Choose a valid difficulty.');
      }
      if (input.aiAssisted !== undefined) {
        if (typeof input.aiAssisted !== 'boolean') throw new InvalidImport('Choose whether to design for an AI-assisted interview.');
        aiAssisted = input.aiAssisted;
      }
      description = input.description.trim();
      includeTests = input.includeTests;
      model = importModel(input.model);
    } catch (error) {
      return badDraft(reply, error);
    }
    if (!agent) return reply.code(503).send({ message: 'Start Practice Room with Codex enabled to generate a codebase.' });

    try {
      const promptInput = {
        description, includeTests,
        ...(difficulty && { difficulty }),
        ...(aiAssisted !== undefined && { aiAssisted }),
      };
      return await ask(agent, agentPrompts.codebaseDraft, promptInput, model,
        (response) => codebaseBundleFromAgent(response, includeTests, aiAssisted));
    } catch (error) {
      return reply.code(502).send({
        message: error instanceof ImportAgentError ? error.message
          : error instanceof InvalidImport ? error.message : 'Codex could not generate this codebase. Try again.',
      });
    }
  });

  app.post('/api/import/preview', largeBody, async (request, reply) => {
    let source;
    let format;
    let manual;
    let model;
    try {
      const body = record(request.body);
      source = parseImportSource(body.source);
      format = parseImportFormat(body.format);
      manual = body.manual === true;
      if (!manual) model = importModel(body.model);
    } catch (error) {
      return badDraft(reply, error);
    }

    if (manual) return manualDraft(source, format);
    if (!agent) return reply.code(503).send({ message: 'Start Practice Room with Codex enabled or use a manual draft.' });
    try {
      const formatInstructions = {
        auto: '',
        class: '\n\nThe user selected Class design. Return format "class" and a classSignature.',
        function: '\n\nThe user selected Function signature. Return format "function" and a signature.',
      };
      const instructions = agentPrompts.problemDraft + formatInstructions[format];
      return await ask(agent, instructions, source, model, (response) => draftFromAgent(response, source, format));
    } catch (error) {
      return reply.code(502).send({
        message: error instanceof ImportAgentError
          ? error.message : 'Codex could not prepare this draft. Try again or start a manual draft.',
      });
    }
  });

  app.post('/api/import/tests', largeBody, async (request, reply) => {
    let draft;
    let model;
    try {
      const body = record(request.body);
      draft = parseProblemDraft(body);
      model = importModel(body.model);
      if (draft.cases.length >= MAX_IMPORT_CASES) throw new InvalidImport('Remove a case before generating more.');
    } catch (error) {
      return badDraft(reply, error);
    }

    if (!agent) return reply.code(503).send({ message: 'Start Practice Room with Codex enabled or add cases manually.' });
    try {
      const limit = Math.min(5, MAX_IMPORT_CASES - draft.cases.length);
      const cases = await ask(agent, agentPrompts.testCases, { draft, limit }, model, (response) => casesFromAgent(response, draft, limit));
      return { cases };
    } catch (error) {
      return reply.code(502).send({
        message: error instanceof ImportAgentError
          ? error.message : 'Codex could not prepare test cases. You can retry or keep editing the draft.',
      });
    }
  });

  app.post('/api/import/problems', largeBody, async (request, reply) => {
    try {
      const draft = parseProblemDraft(request.body);
      const problem = importedProblem(draft);
      store.addProblem(problem, draft.companies);
      return reply.code(201).send({ id: problem.id });
    } catch (error) {
      return badDraft(reply, error);
    }
  });
}

export function registerEditorTestGeneration(
  app: FastifyInstance,
  store: ReturnType<typeof openStore>,
  agent: ImportAgent | null,
  findProblem: (id: string) => SeedProblem | undefined,
  caseState: (problem: SeedProblem) => ProblemCaseState,
) {
  const pending = new Set<string>();
  app.post<{ Params: { id: string }; Body: { count?: unknown } }>('/api/problems/:id/generate-tests', async (request, reply) => {
    const { id } = request.params;
    const problem = findProblem(id);
    if (!problem) return reply.code(404).send({ message: 'Problem not found.' });
    if (problem.starterProject) return reply.code(422).send({ message: 'This exercise runs a project test suite.' });
    if (pending.has(id)) return reply.code(409).send({ message: 'Test generation is already running for this problem.' });

    const count = request.body?.count;
    const remaining = MAX_PROBLEM_CASES - problemCaseCount(problem);
    if (remaining <= 0) return reply.code(409).send({ message: 'This problem has reached the 100-case limit.' });
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 1 || count > remaining) {
      return reply.code(400).send({ message: 'Enter a whole number from 1 to ' + remaining + '.' });
    }
    if (!agent) return reply.code(503).send({ message: 'Start Practice Room with Codex enabled to generate cases.' });

    const { title, statement, inputFormat, outputFormat, constraints, classSignature } = problem;
    const signature = problem.signature && {
      name: problem.signature.names.python, parameters: problem.signature.parameters,
      returnType: problem.signature.returnType,
    };
    const format = classSignature ? 'class' : signature ? 'function' : 'stdio';
    const cases = [...problem.examples, ...problem.hidden, ...judgingCases(problem)];
    const draft = { title, statement, inputFormat, outputFormat, constraints, format, signature, classSignature, cases };
    const added: Example[] = [];
    pending.add(id);
    try {
      for (let requested = 0; requested < count; requested += 10) {
        const limit = Math.min(count - requested, 10);
        const previous = [...cases, ...added];
        // Bound the context sent to Codex. Server-side deduplication still checks every saved input.
        const inputs = [...new Set(previous.map(({ input }) => input))];
        let bytes = 0;
        const known = [];
        for (const input of inputs) {
          bytes += Buffer.byteLength(JSON.stringify(input));
          if (bytes > 192 * 1024) break;
          known.push({ input });
        }
        const batch = await ask(agent, agentPrompts.testCases, { draft: { ...draft, cases: known }, limit }, undefined,
          (response) => casesFromAgent(response, { ...draft, cases: previous }, limit));
        added.push(...batch);
      }
    } catch (error) {
      return reply.code(502).send({
        message: error instanceof ImportAgentError ? error.message : 'Codex could not generate distinct, valid cases. Try a smaller batch.',
      });
    } finally {
      pending.delete(id);
    }

    const current = findProblem(id);
    if (!current) return reply.code(404).send({ message: 'Problem not found.' });
    if (!store.addGeneratedExamples(id, added)) {
      return reply.code(409).send({ message: 'The test cases changed during generation. Refresh the exercise and try again.' });
    }
    return { ...caseState(findProblem(id) ?? current), added: added.length };
  });
  return (id: string) => pending.has(id);
}
