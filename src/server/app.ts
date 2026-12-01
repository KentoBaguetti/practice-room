import { existsSync } from 'node:fs';
import fastify from 'fastify';
import serveStatic from '@fastify/static';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Example, Problem, ProblemSummary, RunResult, RunnerAvailability, Verdict } from '../domain.ts';
import { findProblem, problems } from './problems.ts';
import type { SeedProblem } from './problems.ts';
import { runnerAvailability, runPython } from './runner.ts';
import { openStore } from './store.ts';

type Run = (source: string, input: string) => Promise<RunResult>;

interface Options {
  databasePath: string;
  staticRoot?: string;
  run?: Run;
  availability?: () => Promise<RunnerAvailability>;
}

const portAllowlist = ['4174', '5173'];
const localHosts = ['127.0.0.1', 'localhost'];
const origins = new Set(portAllowlist.flatMap((port) => localHosts.map((host) => 'http://' + host + ':' + port)));
const hosts = new Set([...origins].map((origin) => new URL(origin).host));

function validString(value: unknown, limit: number): value is string {
  return typeof value === 'string' && Buffer.byteLength(value, 'utf8') <= limit;
}

function normalize(output: string): string {
  return output.replaceAll('\r\n', '\n').replace(/\n$/, '');
}

function missing(reply: FastifyReply) {
  return reply.code(404).send({ message: 'Problem not found.' });
}

function invalid(reply: FastifyReply) {
  return reply.code(400).send({ message: 'Send up to 16 KiB of code and 12 KiB of input.' });
}

function asVerdict(result: RunResult, example: Example): Exclude<Verdict, 'running' | 'interrupted'> {
  if (result.status !== 'completed') return result.status;
  return normalize(result.stdout) === normalize(example.output) ? 'accepted' : 'wrong_answer';
}

export function createApp(options: Options) {
  const app = fastify({ bodyLimit: 180 * 1024 });
  const store = openStore(options.databasePath);
  const run = options.run ?? runPython;
  const availability = options.availability ?? runnerAvailability;
  let busy = false;

  function summary(problem: SeedProblem): ProblemSummary {
    const { id, title, difficulty, topics } = problem;
    return { id, title, difficulty, topics, progress: store.progress(id) };
  }

  function details(problem: SeedProblem): Problem {
    const { statement, inputFormat, outputFormat, constraints, examples, starter } = problem;
    return { ...summary(problem), statement, inputFormat, outputFormat, constraints, examples, starter };
  }

  async function protect(request: FastifyRequest, reply: FastifyReply) {
    if (!hosts.has(request.host)) return reply.code(403).send({ message: 'Use a local Practice room address.' });
    if (request.method !== 'GET' && request.method !== 'HEAD' && !origins.has(request.headers.origin ?? '')) {
      return reply.code(403).send({ message: 'Open Practice room before making this request.' });
    }
  }

  app.addHook('onRequest', protect);
  app.addHook('onClose', async () => store.close());

  app.get('/api/health', async () => availability());
  app.get('/api/problems', async () => problems.map(summary));
  app.get<{ Params: { id: string } }>('/api/problems/:id', async (request, reply) => {
    const problem = findProblem(request.params.id);
    if (!problem) return missing(reply);
    return { problem: details(problem), draft: store.getDraft(problem.id), submissions: store.submissions(problem.id) };
  });

  app.put<{ Params: { id: string }; Body: { source?: unknown } }>('/api/problems/:id/draft', async (request, reply) => {
    const problem = findProblem(request.params.id);
    if (!problem) return missing(reply);
    const source = request.body?.source;
    if (!validString(source, 16 * 1024)) return invalid(reply);
    store.saveDraft(problem.id, source);
    return { saved: true };
  });

  app.post<{ Params: { id: string }; Body: { source?: unknown; input?: unknown } }>('/api/problems/:id/run', async (request, reply) => {
    if (!findProblem(request.params.id)) return missing(reply);
    const { source, input } = request.body ?? {};
    if (!validString(source, 16 * 1024) || !validString(input, 12 * 1024)) return invalid(reply);
    if (busy) return reply.code(409).send({ message: 'A Python job is already running.' });
    busy = true;
    try {
      return await run(source, input);
    } finally {
      busy = false;
    }
  });

  app.post<{ Params: { id: string }; Body: { source?: unknown } }>('/api/problems/:id/submit', async (request, reply) => {
    const problem = findProblem(request.params.id);
    if (!problem) return missing(reply);
    const source = request.body?.source;
    if (!validString(source, 16 * 1024)) return invalid(reply);
    if (busy) return reply.code(409).send({ message: 'A Python job is already running.' });
    busy = true;
    try {
      const cases = [...problem.examples, ...problem.hidden];
      const submission = store.begin(problem.id, source, cases.length);
      let status: Exclude<Verdict, 'running' | 'interrupted'> = 'accepted';
      let passed = 0;
      let duration = 0;
      try {
        for (const example of cases) {
          const result = await run(source, example.input);
          duration += result.durationMs;
          status = asVerdict(result, example);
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
