import { isDeepStrictEqual } from 'node:util';
import { existsSync } from 'node:fs';
import fastify from 'fastify';
import serveStatic from '@fastify/static';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { isLanguage, languages } from '../domain.ts';
import type { Example, FunctionSignature, FunctionValueType, Language, Problem, ProblemSummary, RunResult, RunnerAvailability, Verdict } from '../domain.ts';
import { findProblem, problems } from './problems.ts';
import type { SeedProblem } from './problems.ts';
import { compileCpp, runnerAvailability, runSolution } from './runner.ts';
import { openStore } from './store.ts';

interface Options {
  databasePath: string;
  port?: number;
  staticRoot?: string;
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

function matchesType(value: unknown, type: FunctionValueType, language: Language): boolean {
  const integer = (item: unknown) => typeof item === 'number' && Number.isSafeInteger(item)
    && (language !== 'cpp' || (item >= -2147483648 && item <= 2147483647));
  return type === 'int' ? integer(value) : Array.isArray(value) && value.every(integer);
}

function validArguments(input: string, signature: FunctionSignature, language: Language): boolean {
  try {
    const values: unknown = JSON.parse(input);
    return Array.isArray(values) && values.length === signature.parameters.length
      && signature.parameters.every(({ type }, index) => matchesType(values[index], type, language));
  } catch {
    return false;
  }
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
      starter: starters[language], signature: getSignature(problem, language),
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
  app.get('/api/problems', async () => problems.map(summary));
  app.get<ProblemRoute>('/api/problems/:id', async (request, reply) => {
    const problem = findProblem(request.params.id);
    if (!problem) return missing(reply);
    const language = request.query.language ?? 'python';
    if (!isLanguage(language)) return unsupported(reply);
    return { problem: details(problem, language), draft: store.getDraft(problem.id, language), submissions: store.submissions(problem.id, language) };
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
      return reply.code(400).send({ message: 'Enter a JSON array of arguments in order (' + parameters + ').' + range });
    }
    if (busy) return reply.code(409).send({ message: 'A code job is already running.' });
    busy = true;
    try {
      return await execute(language, source, input, signature);
    } finally {
      busy = false;
    }
  });

  app.post<ProblemRoute & { Body: { source?: unknown } }>('/api/problems/:id/submit', async (request, reply) => {
    const problem = findProblem(request.params.id);
    if (!problem) return missing(reply);
    const language = request.query.language ?? 'python';
    if (!isLanguage(language)) return unsupported(reply);
    const source = request.body?.source;
    if (!validString(source, 16 * 1024)) return invalid(reply);
    if (busy) return reply.code(409).send({ message: 'A code job is already running.' });
    busy = true;
    try {
      const cases = [...problem.examples, ...problem.hidden];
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
