import { ConflictError, NotFoundError, ProviderError, RouteError, ValidationError } from './errors.ts';
import { ask, importModel } from './import-provider.ts';
import type { FastifyInstance } from 'fastify';
import { agentPrompts } from './agent-prompts/index.ts';
import { MAX_PROBLEM_CASES } from '../domain.ts';
import type { Example, ProblemCaseState } from '../domain.ts';
import { MAX_IMPORT_CASES } from '../import-domain.ts';
import { ImportAgentError } from './import-agent.ts';
import type { ImportAgent } from './import-agent.ts';
import { casesFromAgent, draftFromAgent, importedProblem, manualDraft, parseImportFormat, parseImportSource, parseProblemDraft } from './import-draft.ts';
import { InvalidImport, record } from './validation.ts';
import type { openStore } from './store.ts';
import type { SeedProblem } from './problems.ts';
import { judgingCases, problemCaseCount } from './problem-cases.ts';

// Import requests can contain a 128 KiB statement plus up to twelve cases, escaped as JSON.
const largeBody = { bodyLimit: 3 * 1024 * 1024 };

export function registerImportRoutes(app: FastifyInstance, store: ReturnType<typeof openStore>, agent: ImportAgent | null) {
  app.get('/api/import/status', async () => {
    if (!agent) return { provider: null, models: [] };
    try {
      return { provider: agent.provider, models: await agent.models?.() ?? [] };
    } catch {
      return { provider: null, models: [] };
    }
  });

  app.post('/api/import/preview', largeBody, async (request) => {
    const body = record(request.body);
    const source = parseImportSource(body.source);
    const format = parseImportFormat(body.format);
    const manual = body.manual === true;
    const model = manual ? undefined : importModel(body.model);

    if (manual) return manualDraft(source, format);
    if (!agent) throw new RouteError(503, 'Start Practice Room with Codex enabled or use a manual draft.');
    try {
      const formatInstructions = {
        auto: '',
        class: '\n\nThe user selected Class design. Return format "class" and a classSignature.',
        function: '\n\nThe user selected Function signature. Return format "function" and a signature.',
      };
      const instructions = agentPrompts.problemDraft + formatInstructions[format];
      return await ask(agent, instructions, source, model, (response) => draftFromAgent(response, source, format));
    } catch (error) {
      if (error instanceof ImportAgentError) throw new ProviderError(error.message);
      throw new ProviderError('Codex could not prepare this draft. Try again or start a manual draft.');
    }
  });

  app.post('/api/import/tests', largeBody, async (request) => {
    const body = record(request.body);
    const draft = parseProblemDraft(body);
    const model = importModel(body.model);
    if (draft.cases.length >= MAX_IMPORT_CASES) throw new InvalidImport('Remove a case before generating more.');

    if (!agent) throw new RouteError(503, 'Start Practice Room with Codex enabled or add cases manually.');
    try {
      const limit = Math.min(5, MAX_IMPORT_CASES - draft.cases.length);
      const cases = await ask(agent, agentPrompts.testCases, { draft, limit }, model, (response) => casesFromAgent(response, draft, limit));
      return { cases };
    } catch (error) {
      if (error instanceof ImportAgentError) throw new ProviderError(error.message);
      throw new ProviderError('Codex could not prepare test cases. You can retry or keep editing the draft.');
    }
  });

  app.post('/api/import/problems', largeBody, async (request, reply) => {
    const draft = parseProblemDraft(request.body);
    const problem = importedProblem(draft);
    store.addProblem(problem, draft.companies);
    return reply.code(201).send({ id: problem.id });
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
  app.post<{ Params: { id: string }; Body: { count?: unknown } }>('/api/problems/:id/generate-tests', async (request) => {
    const { id } = request.params;
    const problem = findProblem(id);
    if (!problem) throw new NotFoundError('Problem not found.');
    if (problem.starterProject) throw new RouteError(422, 'This exercise runs a project test suite.');
    if (pending.has(id)) throw new ConflictError('Test generation is already running for this problem.');

    const count = request.body?.count;
    const remaining = MAX_PROBLEM_CASES - problemCaseCount(problem);
    if (remaining <= 0) throw new ConflictError('This problem has reached the 100-case limit.');
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 1 || count > remaining) {
      throw new ValidationError('Enter a whole number from 1 to ' + remaining + '.');
    }
    if (!agent) throw new RouteError(503, 'Start Practice Room with Codex enabled to generate cases.');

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
      if (error instanceof ImportAgentError) throw new ProviderError(error.message);
      throw new ProviderError('Codex could not generate distinct, valid cases. Try a smaller batch.');
    } finally {
      pending.delete(id);
    }

    const current = findProblem(id);
    if (!current) throw new NotFoundError('Problem not found.');
    if (!store.addGeneratedExamples(id, added)) {
      throw new ConflictError('The test cases changed during generation. Refresh the exercise and try again.');
    }
    return { ...caseState(findProblem(id) ?? current), added: added.length };
  });
  return (id: string) => pending.has(id);
}
