import { existsSync } from 'node:fs';
import fastify from 'fastify';
import serveStatic from '@fastify/static';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Language, RunnerAvailability } from '../domain.ts';
import { createRunner, type CompileCpp, type RunProject, type RunSolution } from './runner.ts';
import { openStore } from './store.ts';
import { createCodexProvider } from './codex-connection.ts';
import type { AiProvider } from './codex-connection.ts';
import type { ImportAgent } from './import-agent.ts';
import type { InterviewAgent } from './interview-agent.ts';
import { registerInterviewRoutes } from './interview-routes.ts';
import { registerEditorTestGeneration, registerImportRoutes } from './import-routes.ts';
import { createJudge } from './judge.ts';
import { createCodebaseService } from './codebase-service.ts';
import { registerCodebaseRoutes } from './codebase-routes.ts';
import { registerLibraryRoutes } from './library-routes.ts';
import { registerProblemRoutes } from './problem-routes.ts';
import { createProblemCatalog } from './problem-catalog.ts';
import { CODEX_MODEL_ID } from '../import-domain.ts';
import { AI_HELPER_MODEL } from '../interview-domain.ts';
import { ConflictError, sendRouteError } from './errors.ts';

interface Options {
  databasePath: string;
  port?: number;
  staticRoot?: string;
  provider?: AiProvider | null;
  importAgent?: ImportAgent | null;
  interviewAgent?: InterviewAgent | null;
  helperModel?: string;
  run?: RunSolution;
  runProject?: RunProject;
  compile?: CompileCpp;
  availability?: (language: Language) => Promise<RunnerAvailability>;
}

export const DEFAULT_APP_PORT = 4174;

export function createApp(options: Options) {
  const app = fastify({ bodyLimit: 180 * 1024 });
  const ports = [options.port ?? DEFAULT_APP_PORT, 5173];
  const localHosts = ['127.0.0.1', 'localhost'];
  const origins = new Set(ports.flatMap((port) => localHosts.map((host) => 'http://' + host + ':' + port)));
  const hosts = new Set([...origins].map((origin) => new URL(origin).host));
  const override = (options.helperModel ?? process.env.PRACTICE_ROOM_HELPER_MODEL)?.trim();
  if (override && !CODEX_MODEL_ID.test(override)) {
    throw new Error('PRACTICE_ROOM_HELPER_MODEL must be a valid Codex model ID.');
  }
  const helperModel = override && override !== AI_HELPER_MODEL.id ? { id: override, name: override } : AI_HELPER_MODEL;
  const store = openStore(options.databasePath);
  const runner = createRunner();
  const judge = createJudge(options.run ?? runner.runSolution, options.compile ?? runner.compileCpp,
    options.run ? undefined : runner.openBatch);
  const availability = options.availability ?? runner.runnerAvailability;
  let activeJob: Promise<unknown> | undefined;

  const catalog = createProblemCatalog(store);
  const { findProblem, caseState } = catalog;

  async function withRunner<T>(task: () => Promise<T>): Promise<T> {
    if (activeJob) throw new ConflictError('A code job is already running.');
    try {
      const job = task();
      activeJob = job;
      return await job;
    } finally {
      activeJob = undefined;
    }
  }

  async function protect(request: FastifyRequest, reply: FastifyReply) {
    if (!hosts.has(request.host)) return reply.code(403).send({ message: 'Use a local Practice room address.' });
    if (request.method !== 'GET' && request.method !== 'HEAD' && !origins.has(request.headers.origin ?? '')) {
      return reply.code(403).send({ message: 'Open Practice room before making this request.' });
    }
  }

  app.addHook('onRequest', protect);
  // Fastify waits for connected requests before onClose. Cancel their work
  // first, then observe the same cleanup result in onClose to propagate errors.
  let runnerShutdown: Promise<void> | undefined;
  app.addHook('preClose', async () => {
    runnerShutdown = runner.close();
    await runnerShutdown.catch(() => {});
  });
  app.addHook('onClose', async () => {
    try {
      await (runnerShutdown ?? runner.close());
    } finally {
      // A disconnected client can leave its handler finishing a submission.
      // Fastify handles the request error, but its database must stay open.
      await activeJob?.catch(() => {});
      store.close();
    }
  });

  app.setErrorHandler(sendRouteError);
  registerProblemRoutes(app, store, catalog, judge, availability, withRunner);

  const provider = options.provider === undefined ? createCodexProvider() : options.provider;
  const importAgent = options.importAgent === undefined ? provider : options.importAgent;
  registerImportRoutes(app, store, importAgent);
  const testGenerationPending = registerEditorTestGeneration(app, store, importAgent, findProblem, caseState);
  const codebaseContext = createCodebaseService(
    store, findProblem, options.databasePath, options.runProject ?? runner.runProject, importAgent,
  );
  registerCodebaseRoutes(app, codebaseContext, withRunner);
  const interviewAgent = options.interviewAgent === undefined ? provider : options.interviewAgent;
  const interviewPending = registerInterviewRoutes(
    app, store.interviews, interviewAgent, '/api/problems/:id/interview', ({ id }) => {
      const problem = findProblem(id);
      return problem && !problem.starterProject ? { problem } : undefined;
    },
  );
  const helperPending = registerInterviewRoutes(
    app, store.interviews, interviewAgent, '/api/problems/:id/codebase/attempts/:attempt/helper', codebaseContext.helper, helperModel,
  );
  const codebaseInterviewerPending = registerInterviewRoutes(
    app, store.interviews, interviewAgent, '/api/problems/:id/codebase/attempts/:attempt/interviewer', codebaseContext.interviewer,
  );
  registerLibraryRoutes(app, store, catalog, options.databasePath, codebaseContext.startAttempt, {
    runnerPending: () => Boolean(activeJob),
    interviewPending: (id) => interviewPending(id) || helperPending(id) || codebaseInterviewerPending(id),
    testGenerationPending,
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
