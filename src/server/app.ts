import { existsSync } from 'node:fs';
import fastify from 'fastify';
import serveStatic from '@fastify/static';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { isLanguage, languages, suppliedParameterGuide, suppliedTypes } from '../domain.ts';
import type { FunctionSignature, Language, LibrarySettings, Problem, ProblemCaseState, ProblemSummary, RunBatchResult, RunnerAvailability } from '../domain.ts';
import { normalizeTopics } from '../problem-topics.ts';
import { findProblem as findSeedProblem, problems } from './problems.ts';
import type { SeedProblem } from './problems.ts';
import { compileCpp, runPythonProject, runnerAvailability, runSolution } from './runner.ts';
import { openStore } from './store.ts';
import { createImportAgent } from './import-agent.ts';
import type { ImportAgent } from './import-agent.ts';
import { createInterviewAgent } from './interview-agent.ts';
import type { InterviewAgent } from './interview-agent.ts';
import { registerInterviewRoutes } from './interview-routes.ts';
import { InvalidImport, parseCompanies } from './import-draft.ts';
import { registerEditorTestGeneration, registerImportRoutes } from './import-routes.ts';
import { judgingCases, problemCaseCount } from './problem-cases.ts';
import { validArguments } from './function-values.ts';
import { classSequence, fitsCppClassCase } from './class-values.ts';
import { cppClassStarter, javascriptClassStarter } from './solution-starters.ts';
import { createJudge } from './judge.ts';
import { storageUsage } from './storage-usage.ts';
import { registerCodebaseRoutes } from './codebase-routes.ts';
import { registerCodebaseImport } from './codebase-import.ts';
import { registerCodebaseBundleRoutes } from './codebase-bundle.ts';

interface Options {
  databasePath: string;
  port?: number;
  staticRoot?: string;
  importAgent?: ImportAgent | null;
  interviewAgent?: InterviewAgent | null;
  run?: typeof runSolution;
  runProject?: typeof runPythonProject;
  compile?: typeof compileCpp;
  availability?: (language: Language) => Promise<RunnerAvailability>;
}

type LanguageQuery = { language?: unknown };
type ProblemRoute = { Params: { id: string }; Querystring: LanguageQuery };

export const DEFAULT_APP_PORT = 4174;

function validString(value: unknown, limit: number): value is string {
  return typeof value === 'string' && Buffer.byteLength(value, 'utf8') <= limit;
}

function missing(reply: FastifyReply) {
  return reply.code(404).send({ message: 'Problem not found.' });
}

function availableLanguages(problem: SeedProblem) {
  if (problem.starterProject) return [];
  const available = Object.keys(problem.starters).filter(isLanguage);
  const signature = problem.classSignature;
  if (!signature) return available;

  if (!available.includes('javascript')) available.push('javascript');
  // Older imports may have accepted integers outside the C++ int range.
  const cases = [...problem.examples, ...(problem.testCases ?? problem.hidden)];
  if (!available.includes('cpp') && cases.every((example) => fitsCppClassCase(example, signature))) available.push('cpp');
  return available;
}

function classStarter(problem: SeedProblem, language: Language) {
  const signature = problem.classSignature;
  if (!signature) return;
  if (language === 'javascript') return javascriptClassStarter(signature);
  if (language === 'cpp') return cppClassStarter(signature);
}

function unsupported(reply: FastifyReply, options = Object.keys(languages).filter(isLanguage)) {
  return reply.code(400).send({ message: 'Choose a supported language: ' + options.map((language) => languages[language].label).join(', ') + '.' });
}

function invalid(reply: FastifyReply) {
  return reply.code(400).send({ message: 'Send up to 16 KiB of code and 12 KiB of input.' });
}

export function createApp(options: Options) {
  const app = fastify({ bodyLimit: 180 * 1024 });
  const ports = [options.port ?? DEFAULT_APP_PORT, 5173];
  const localHosts = ['127.0.0.1', 'localhost'];
  const origins = new Set(ports.flatMap((port) => localHosts.map((host) => 'http://' + host + ':' + port)));
  const hosts = new Set([...origins].map((origin) => new URL(origin).host));
  const store = openStore(options.databasePath);
  const judge = createJudge(options.run ?? runSolution, options.compile ?? compileCpp);
  const availability = options.availability ?? runnerAvailability;
  let busy = false;

  function findProblem(id: string) {
    const seeded = findSeedProblem(id);
    if (seeded && store.isDeletedSeed(id)) return undefined;
    return store.getProblem(id);
  }

  function visibleSeeds() {
    return problems.filter(({ id }) => !store.isDeletedSeed(id));
  }

  function caseState(problem: SeedProblem): ProblemCaseState {
    return {
      examples: problem.examples,
      testCount: judgingCases(problem).length,
      caseCount: problemCaseCount(problem),
      unapprovedGeneratedCount: store.unapprovedGeneratedCount(problem.id),
    };
  }

  function summary(problem: SeedProblem): ProblemSummary {
    const { id, title, difficulty, topics } = problem;
    const supported = availableLanguages(problem);
    const format = problem.starterProject ? 'codebase'
      : problem.classSignature ? 'class' : problem.signature ? 'function' : 'stdio';
    return {
      id, title, difficulty, topics: normalizeTopics(topics), companies: store.companies(id), format,
      progress: problem.starterProject && store.codebaseAttempts(id).length ? 'In progress' : store.progress(id),
      ...(problem.starterProject?.aiAssisted === true && { aiAssisted: true }),
      ...(supported.length < Object.keys(languages).length && { supportedLanguages: supported }),
    };
  }

  function getSignature(problem: SeedProblem, language: Language): FunctionSignature | undefined {
    if (!problem.signature) return undefined;
    const { names, ...signature } = problem.signature;
    return { name: names[language], ...signature };
  }

  async function withRunner<T>(reply: FastifyReply, task: () => Promise<T>): Promise<T | FastifyReply> {
    if (busy) return reply.code(409).send({ message: 'A code job is already running.' });
    busy = true;
    try {
      return await task();
    } finally {
      busy = false;
    }
  }

  function details(problem: SeedProblem, language: Language, starter: string): Problem {
    const { statement, inputFormat, outputFormat, constraints, classSignature } = problem;
    return {
      ...summary(problem), ...caseState(problem), statement, inputFormat, outputFormat, constraints,
      starter, signature: getSignature(problem, language), classSignature,
    };
  }

  async function protect(request: FastifyRequest, reply: FastifyReply) {
    if (!hosts.has(request.host)) return reply.code(403).send({ message: 'Use a local Practice room address.' });
    if (request.method !== 'GET' && request.method !== 'HEAD' && !origins.has(request.headers.origin ?? '')) {
      return reply.code(403).send({ message: 'Open Practice room before making this request.' });
    }
  }

  app.addHook('onRequest', protect);
  app.addHook('onClose', async () => store.close());

  app.get<{ Querystring: LanguageQuery }>('/api/health', async (request, reply) => {
    const language = request.query.language ?? 'python';
    if (!isLanguage(language)) return unsupported(reply);
    return availability(language);
  });
  const importAgent = options.importAgent === undefined ? createImportAgent() : options.importAgent;
  registerImportRoutes(app, store, importAgent);
  registerCodebaseImport(app, store, options.databasePath);
  registerCodebaseBundleRoutes(app, store, findProblem, options.databasePath);
  const testGenerationPending = registerEditorTestGeneration(app, store, importAgent, findProblem, caseState);
  const codebaseContext = registerCodebaseRoutes(
    app, store, findProblem, options.databasePath, options.runProject ?? runPythonProject, withRunner,
  );
  const interviewAgent = options.interviewAgent === undefined ? createInterviewAgent() : options.interviewAgent;
  const interviewPending = registerInterviewRoutes(
    app, store.interviews, interviewAgent, '/api/problems/:id/interview', ({ id }) => {
      const problem = findProblem(id);
      return problem && !problem.starterProject ? { problem } : undefined;
    },
  );
  const helperPending = registerInterviewRoutes(
    app, store.interviews, interviewAgent, '/api/problems/:id/codebase/attempts/:attempt/helper', codebaseContext.helper,
  );
  const codebaseInterviewerPending = registerInterviewRoutes(
    app, store.interviews, interviewAgent, '/api/problems/:id/codebase/attempts/:attempt/interviewer', codebaseContext.interviewer,
  );
  app.get('/api/problems', async () => [...visibleSeeds(), ...store.problems()].map(summary));
  app.get('/api/settings', async (): Promise<LibrarySettings> => ({
    problems: { builtIn: visibleSeeds().length, imported: store.problems().length },
    storage: await storageUsage(options.databasePath).catch(() => null),
  }));
  app.get<ProblemRoute>('/api/problems/:id', async (request, reply) => {
    const problem = findProblem(request.params.id);
    if (!problem) return missing(reply);
    if (problem.starterProject) {
      return {
        problem: {
          ...summary(problem),
          statement: problem.statement,
          ...(problem.inputFormat && { inputFormat: problem.inputFormat }),
          ...(problem.outputFormat && { outputFormat: problem.outputFormat }),
          ...(problem.constraints.length > 0 && { constraints: problem.constraints }),
          canRunTests: problem.starterProject.testFramework === 'python-unittest',
        },
        attempts: store.codebaseAttempts(problem.id),
      };
    }
    const language = request.query.language ?? 'python';
    if (!isLanguage(language)) return unsupported(reply);
    const supported = availableLanguages(problem);
    const selected = supported.includes(language) ? language : supported[0];
    const starter = problem.starters[selected] ?? classStarter(problem, selected);
    if (starter === undefined) return unsupported(reply, supported);
    return {
      problem: details(problem, selected, starter),
      draft: store.getDraft(problem.id, selected, problem.convertedFromStdio),
      ...(problem.convertedFromStdio && { legacyDraft: store.getDraft(problem.id, selected) ?? undefined }),
      submissions: store.submissions(problem.id, selected),
      ...(selected !== language && { language: selected }),
    };
  });

  app.patch<ProblemRoute & { Body: { companies?: unknown } }>('/api/problems/:id/companies', async (request, reply) => {
    const { id } = request.params;
    if (!findProblem(id)) return missing(reply);
    try {
      const companies = parseCompanies(request.body?.companies);
      store.setCompanies(id, companies);
      return { companies };
    } catch (error) {
      if (!(error instanceof InvalidImport)) throw error;
      return reply.code(400).send({ message: error.message });
    }
  });

  app.delete<ProblemRoute>('/api/problems/:id', async (request, reply) => {
    const { id } = request.params;
    if (!findProblem(id)) return missing(reply);
    if (busy) return reply.code(409).send({ message: 'Wait for the current code job to finish before deleting a problem.' });
    if (interviewPending(id) || helperPending(id) || codebaseInterviewerPending(id)) return reply.code(409).send({ message: 'Wait for the current interview reply before deleting this problem.' });
    if (testGenerationPending(id)) return reply.code(409).send({ message: 'Wait for test generation to finish before deleting this problem.' });
    store.deleteProblem(id, Boolean(findSeedProblem(id)));
    return { deleted: true };
  });

  app.put<ProblemRoute & { Body: { source?: unknown } }>('/api/problems/:id/draft', async (request, reply) => {
    const problem = findProblem(request.params.id);
    if (!problem) return missing(reply);
    const language = request.query.language ?? 'python';
    const supported = availableLanguages(problem);
    if (!isLanguage(language) || !supported.includes(language)) return unsupported(reply, supported);
    const source = request.body?.source;
    if (!validString(source, 16 * 1024)) return invalid(reply);
    store.saveDraft(problem.id, language, source, problem.convertedFromStdio);
    return { saved: true };
  });

  app.post<ProblemRoute & { Body: { source?: unknown; input?: unknown } }>('/api/problems/:id/run', async (request, reply) => {
    const problem = findProblem(request.params.id);
    if (!problem) return missing(reply);
    const language = request.query.language ?? 'python';
    const supported = availableLanguages(problem);
    if (!isLanguage(language) || !supported.includes(language)) return unsupported(reply, supported);
    const { source, input } = request.body ?? {};
    if (!validString(source, 16 * 1024) || !validString(input, 12 * 1024)) return invalid(reply);
    const signature = getSignature(problem, language);
    if (signature && !validArguments(input, signature, language)) {
      const parameters = signature.parameters.map(({ name, type }) => name + ': ' + type).join(', ');
      const range = language === 'cpp' ? ' C++ integers must fit in 32 bits.' : '';
      const hints = suppliedTypes(signature).map((type) => type + '. ' + suppliedParameterGuide[type].input);
      const message = ['Enter a JSON array of arguments in order (' + parameters + ').' + range, ...hints].join(' ');
      return reply.code(400).send({ message });
    }
    const classSignature = problem.classSignature;
    if (classSignature && !classSequence(input, classSignature, language)) {
      return reply.code(400).send({ message: 'Enter a JSON object with constructorArgs and calls. Each call needs a declared method and its arguments in args.'
        + (language === 'cpp' ? ' C++ integers must fit in 32 bits.' : '') });
    }
    return withRunner(reply, () => judge.runCase(language, source, input, { signature, classSignature }));
  });

  app.post<ProblemRoute & { Body: { source?: unknown } }>('/api/problems/:id/run-all', async (request, reply): Promise<RunBatchResult | FastifyReply> => {
    const problem = findProblem(request.params.id);
    if (!problem) return missing(reply);
    const language = request.query.language ?? 'python';
    const supported = availableLanguages(problem);
    if (!isLanguage(language) || !supported.includes(language)) return unsupported(reply, supported);
    const source = request.body?.source;
    if (!validString(source, 16 * 1024)) return invalid(reply);
    if (!problem.examples.length) return reply.code(422).send({ message: 'This problem has no visible examples to run.' });
    return withRunner(reply, async () => {
      const signature = getSignature(problem, language);
      const batch = await judge.evaluateCases({ language, source, signature, classSignature: problem.classSignature, examples: problem.examples, stopOnFailure: false });
      return {
        cases: batch.cases.map(({ result, verdict }) => ({ result, passed: verdict === 'accepted' })),
        ...(batch.compileError && { compileError: batch.compileError }),
      };
    });
  });

  app.post<ProblemRoute>('/api/problems/:id/approve-examples', async (request, reply) => {
    const { id } = request.params;
    const problem = findProblem(id);
    if (!problem || problem.starterProject) return missing(reply);
    if (!problem.examples.length) return reply.code(422).send({ message: 'This problem has no visible examples to approve.' });
    store.approveExamples(id);
    return caseState(findProblem(id) ?? problem);
  });

  app.post<ProblemRoute & { Body: { source?: unknown } }>('/api/problems/:id/submit', async (request, reply) => {
    const problem = findProblem(request.params.id);
    if (!problem) return missing(reply);
    const language = request.query.language ?? 'python';
    const supported = availableLanguages(problem);
    if (!isLanguage(language) || !supported.includes(language)) return unsupported(reply, supported);
    const source = request.body?.source;
    if (!validString(source, 16 * 1024)) return invalid(reply);
    const cases = judgingCases(problem);
    if (!cases.length) return reply.code(422).send({ message: 'This problem has no approved test cases. Use Run to try your code.' });
    return withRunner(reply, async () => {
      const signature = getSignature(problem, language);
      const submission = store.begin(problem.id, language, source, cases.length);
      let batch;
      try {
        batch = await judge.evaluateCases({ language, source, signature, classSignature: problem.classSignature, examples: cases, stopOnFailure: true });
      } catch {
        return store.finish(submission.id, 'runner_error', 0, 0);
      }
      if (batch.compileError) {
        const error = batch.compileError;
        const failure = store.finish(submission.id, error.status, 0, batch.durationMs);
        const diagnostics = [error.message, error.stderr].filter(Boolean).join('\n');
        return { ...failure, diagnostics };
      }
      const failure = batch.cases.find((item) => item.verdict !== 'accepted');
      const passed = batch.cases.length - Number(Boolean(failure));
      return store.finish(submission.id, failure?.verdict ?? 'accepted', passed, batch.durationMs);
    });
  });

  if (options.staticRoot && existsSync(options.staticRoot)) {
    app.register(serveStatic, { root: options.staticRoot });
  } else {
    app.get('/', async (_request, reply) => {
      return reply.type('text/plain').send('Run npm run build before serving the browser app, or open the Vite development server.');
    });
  }

  return { app, interruptPending: store.interruptPending };
}
