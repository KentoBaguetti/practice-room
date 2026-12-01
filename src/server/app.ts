import { isDeepStrictEqual } from 'node:util';
import { existsSync } from 'node:fs';
import fastify from 'fastify';
import serveStatic from '@fastify/static';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { isLanguage, languages } from '../domain.ts';
import type { Example, FunctionSignature, Language, Problem, ProblemSummary, RunBatchResult, RunResult, RunnerAvailability, Verdict } from '../domain.ts';
import { findProblem as findSeedProblem, problems } from './problems.ts';
import type { SeedProblem } from './problems.ts';
import { compileCpp, runnerAvailability, runSolution } from './runner.ts';
import { openStore } from './store.ts';
import { createImportAgent } from './import-agent.ts';
import type { ImportAgent } from './import-agent.ts';
import { registerImportRoutes } from './import-routes.ts';
import { matchesType, validArguments } from './function-values.ts';

interface Options {
  databasePath: string;
  port?: number;
  staticRoot?: string;
  importAgent?: ImportAgent | null;
  run?: typeof runSolution;
  compile?: typeof compileCpp;
  availability?: (language: Language) => Promise<RunnerAvailability>;
}

type LanguageQuery = { language?: unknown };
type ProblemRoute = { Params: { id: string }; Querystring: LanguageQuery };

export const DEFAULT_APP_PORT = 4174;

function validString(value: unknown, limit: number): value is string {
  return typeof value === 'string' && Buffer.byteLength(value, 'utf8') <= limit;
}

function normalize(output: string): string {
  return output.replaceAll('\r\n', '\n').replace(/\n$/, '');
}

function missing(reply: FastifyReply) {
  return reply.code(404).send({ message: 'Problem not found.' });
}

function unsupported(reply: FastifyReply) {
  return reply.code(400).send({ message: 'Choose a supported language: ' + Object.values(languages).map(({ label }) => label).join(', ') + '.' });
}

function invalid(reply: FastifyReply) {
  return reply.code(400).send({ message: 'Send up to 16 KiB of code and 12 KiB of input.' });
}

function asVerdict(result: RunResult, example: Example, signature?: FunctionSignature): Exclude<Verdict, 'running' | 'interrupted'> {
  if (result.status !== 'completed') return result.status;
  const matched = signature ? isDeepStrictEqual(result.returnValue, JSON.parse(example.output))
    : normalize(result.stdout) === normalize(example.output);
  return matched ? 'accepted' : 'wrong_answer';
}

export function createApp(options: Options) {
  const app = fastify({ bodyLimit: 180 * 1024 });
  const ports = [options.port ?? DEFAULT_APP_PORT, 5173];
  const localHosts = ['127.0.0.1', 'localhost'];
  const origins = new Set(ports.flatMap((port) => localHosts.map((host) => 'http://' + host + ':' + port)));
  const hosts = new Set([...origins].map((origin) => new URL(origin).host));
  const store = openStore(options.databasePath);
  const run = options.run ?? runSolution;
  const compile = options.compile ?? compileCpp;
  const availability = options.availability ?? runnerAvailability;
  let busy = false;

  function findProblem(id: string) {
    const seeded = findSeedProblem(id);
    if (seeded) return store.isDeletedSeed(id) ? undefined : seeded;
    return store.getProblem(id);
  }

  function judgingCases(problem: SeedProblem) {
    return problem.testCases ?? [...problem.examples, ...problem.hidden];
  }

  function summary(problem: SeedProblem): ProblemSummary {
    const { id, title, difficulty, topics } = problem;
    return { id, title, difficulty, topics, progress: store.progress(id), format: problem.signature ? 'function' : 'stdio' };
  }

  function getSignature(problem: SeedProblem, language: Language): FunctionSignature | undefined {
    if (!problem.signature) return undefined;
    const { names, parameters, returnType } = problem.signature;
    return { name: names[language], parameters, returnType };
  }

  async function execute(language: Language, source: string, input: string, signature?: FunctionSignature, executable?: string) {
    const result = await run(language, source, input, { signature, executable });
    if (signature && result.status === 'completed' && !matchesType(result.returnValue, signature.returnType, language)) {
      return { ...result, status: 'runtime_error', message: 'Return a value of type ' + signature.returnType + '.' } as const;
    }
    return result;
  }

  function details(problem: SeedProblem, language: Language): Problem {
    const { statement, inputFormat, outputFormat, constraints, examples, starters } = problem;
    return {
      ...summary(problem), statement, inputFormat, outputFormat, constraints, examples,
      starter: starters[language], signature: getSignature(problem, language), testCount: judgingCases(problem).length,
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
  registerImportRoutes(app, store, options.importAgent === undefined ? createImportAgent() : options.importAgent);
  app.get('/api/problems', async () => {
    const availableSeeds = problems.filter(({ id }) => !store.isDeletedSeed(id));
    return [...availableSeeds, ...store.problems()].map(summary);
  });
  app.get<ProblemRoute>('/api/problems/:id', async (request, reply) => {
    const problem = findProblem(request.params.id);
    if (!problem) return missing(reply);
    const language = request.query.language ?? 'python';
    if (!isLanguage(language)) return unsupported(reply);
    return { problem: details(problem, language), draft: store.getDraft(problem.id, language), submissions: store.submissions(problem.id, language) };
  });

  app.delete<ProblemRoute>('/api/problems/:id', async (request, reply) => {
    const { id } = request.params;
    if (!findProblem(id)) return missing(reply);
    if (busy) return reply.code(409).send({ message: 'Wait for the current code job to finish before deleting a problem.' });
    store.deleteProblem(id, Boolean(findSeedProblem(id)));
    return { deleted: true };
  });

  app.put<ProblemRoute & { Body: { source?: unknown } }>('/api/problems/:id/draft', async (request, reply) => {
    const problem = findProblem(request.params.id);
    if (!problem) return missing(reply);
    const language = request.query.language ?? 'python';
    if (!isLanguage(language)) return unsupported(reply);
    const source = request.body?.source;
    if (!validString(source, 16 * 1024)) return invalid(reply);
    store.saveDraft(problem.id, language, source);
    return { saved: true };
  });

  app.post<ProblemRoute & { Body: { source?: unknown; input?: unknown } }>('/api/problems/:id/run', async (request, reply) => {
    const problem = findProblem(request.params.id);
    if (!problem) return missing(reply);
    const language = request.query.language ?? 'python';
    if (!isLanguage(language)) return unsupported(reply);
    const { source, input } = request.body ?? {};
    if (!validString(source, 16 * 1024) || !validString(input, 12 * 1024)) return invalid(reply);
    const signature = getSignature(problem, language);
    if (signature && !validArguments(input, signature, language)) {
      const parameters = signature.parameters.map(({ name, type }) => name + ': ' + type).join(', ');
      const range = language === 'cpp' ? ' C++ integers must fit in 32 bits.' : '';
      const treeHint = signature.parameters.some(({ type }) => type === 'TreeNode')
        ? ' Write a tree in level order with null for missing children, for example [1, null, 2].' : '';
      return reply.code(400).send({ message: 'Enter a JSON array of arguments in order (' + parameters + ').' + treeHint + range });
    }
    if (busy) return reply.code(409).send({ message: 'A code job is already running.' });
    busy = true;
    try {
      return await execute(language, source, input, signature);
    } finally {
      busy = false;
    }
  });

  app.post<ProblemRoute & { Body: { source?: unknown } }>('/api/problems/:id/run-all', async (request, reply): Promise<RunBatchResult | FastifyReply> => {
    const problem = findProblem(request.params.id);
    if (!problem) return missing(reply);
    const language = request.query.language ?? 'python';
    if (!isLanguage(language)) return unsupported(reply);
    const source = request.body?.source;
    if (!validString(source, 16 * 1024)) return invalid(reply);
    if (!problem.examples.length) return reply.code(422).send({ message: 'This problem has no visible examples to run.' });
    if (busy) return reply.code(409).send({ message: 'A code job is already running.' });
    busy = true;
    try {
      const signature = getSignature(problem, language);
      const compilation = language === 'cpp' ? await compile(source, signature) : undefined;
      if (compilation && !compilation.ok) return { cases: [], compileError: compilation.result };
      const cases: RunBatchResult['cases'] = [];
      for (const example of problem.examples) {
        const result = await execute(language, source, example.input, signature, compilation?.executable);
        cases.push({ result, passed: asVerdict(result, example, signature) === 'accepted' });
      }
      return { cases };
    } finally {
      busy = false;
    }
  });

  app.post<ProblemRoute>('/api/problems/:id/approve-examples', async (request, reply) => {
    const { id } = request.params;
    const problem = store.getProblem(id);
    if (!problem) return missing(reply);
    if (!problem.examples.length) return reply.code(422).send({ message: 'This problem has no visible examples to approve.' });
    store.approveExamples(id);
    return { testCount: judgingCases(store.getProblem(id) ?? problem).length };
  });

  app.post<ProblemRoute & { Body: { source?: unknown } }>('/api/problems/:id/submit', async (request, reply) => {
    const problem = findProblem(request.params.id);
    if (!problem) return missing(reply);
    const language = request.query.language ?? 'python';
    if (!isLanguage(language)) return unsupported(reply);
    const source = request.body?.source;
    if (!validString(source, 16 * 1024)) return invalid(reply);
    const cases = judgingCases(problem);
    if (!cases.length) return reply.code(422).send({ message: 'This problem has no approved test cases. Use Run to try your code.' });
    if (busy) return reply.code(409).send({ message: 'A code job is already running.' });
    busy = true;
    try {
      const signature = getSignature(problem, language);
      const submission = store.begin(problem.id, language, source, cases.length);
      let status: Exclude<Verdict, 'running' | 'interrupted'> = 'accepted';
      let passed = 0;
      let duration = 0;
      try {
        const compilation = language === 'cpp' ? await compile(source, signature) : undefined;
        if (compilation && !compilation.ok) {
          const result = compilation.result;
          const failure = store.finish(submission.id, result.status, 0, result.durationMs);
          const diagnostics = [result.message, result.stderr].filter(Boolean).join('\n');
          return { ...failure, diagnostics };
        }
        duration += compilation?.durationMs ?? 0;
        for (const example of cases) {
          const result = await execute(language, source, example.input, signature, compilation?.executable);
          duration += result.durationMs;
          status = asVerdict(result, example, signature);
          if (status !== 'accepted') break;
          passed++;
        }
      } catch {
        status = 'runner_error';
      }
      return store.finish(submission.id, status, passed, duration);
    } finally {
      busy = false;
    }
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
