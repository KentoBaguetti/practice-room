import type { FastifyInstance, FastifyReply } from 'fastify';
import { agentPrompts } from './agent-prompts/index.ts';
import { CODEX_MODEL_ID, MAX_IMPORT_CASES } from '../import-domain.ts';
import { ImportAgentError } from './import-agent.ts';
import type { ImportAgent } from './import-agent.ts';
import { casesFromAgent, draftFromAgent, importedProblem, InvalidImport, manualDraft, parseImportFormat, parseImportSource, parseProblemDraft, record } from './import-draft.ts';
import type { openStore } from './store.ts';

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
      const instructions = format === 'class'
        ? agentPrompts.problemDraft + '\n\nThe user selected Class design. Return format "class" and a classSignature.'
        : agentPrompts.problemDraft;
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
