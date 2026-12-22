import type { FastifyInstance } from 'fastify';
import type { createCodebaseService } from './codebase-service.ts';

type AttemptRoute = {
  Params: { id: string; attempt: string };
  Querystring: { path?: unknown };
  Body: { source?: unknown };
};

export function registerCodebaseRoutes(
  app: FastifyInstance,
  codebase: ReturnType<typeof createCodebaseService>,
  withRunner: <T>(task: () => Promise<T>) => Promise<T>,
) {
  const endpoint = '/api/problems/:id/codebase/attempts';
  app.post<{ Params: { id: string } }>(endpoint, async ({ params: { id } }, reply) =>
    reply.code(201).send(codebase.startAttempt(id)));
  app.get<AttemptRoute>(endpoint + '/:attempt', async ({ params: { id, attempt } }) => codebase.listFiles(id, attempt));
  app.post<{ Params: AttemptRoute['Params']; Body: { testId?: unknown } }>(
    endpoint + '/:attempt/run-tests', async ({ params: { id, attempt }, body }) =>
      withRunner(codebase.prepareTestRun(id, attempt, body?.testId)),
  );
  app.post<AttemptRoute>(endpoint + '/:attempt/submit', async ({ params: { id, attempt } }) =>
    withRunner(codebase.prepareSubmission(id, attempt)));
  app.get<AttemptRoute>(endpoint + '/:attempt/changes', async ({ params: { id, attempt } }) =>
    codebase.changes(id, attempt));
  app.get<AttemptRoute>(endpoint + '/:attempt/changes/file', async ({ params: { id, attempt }, query }) =>
    codebase.diff(id, attempt, query.path));
  app.get<AttemptRoute>(endpoint + '/:attempt/file', async ({ params: { id, attempt }, query }) =>
    codebase.readFile(id, attempt, query.path));
  app.put<AttemptRoute>(endpoint + '/:attempt/file', async ({ params: { id, attempt }, query, body, headers }) =>
    codebase.saveFile(id, attempt, query.path, body?.source, headers['if-none-match'] === '*'));

  app.delete<AttemptRoute>(endpoint + '/:attempt/file', async ({ params: { id, attempt }, query }) =>
    codebase.deleteFile(id, attempt, query.path));
  app.get<AttemptRoute>(endpoint + '/:attempt/test-runs', async ({ params: { id, attempt } }) =>
    codebase.testRuns(id, attempt));

  app.post('/api/import/codebase/preview', async ({ body }) => codebase.inspectStarter(body));
  app.post('/api/import/codebase', async ({ body }, reply) => reply.code(201).send(codebase.importStarter(body)));
  app.post('/api/import/codebase/generate', async ({ body }) => codebase.generateStarter(body));
  app.get<{ Params: { id: string } }>('/api/problems/:id/codebase/bundle', async ({ params: { id } }, reply) => {
    const bundle = codebase.exportBundle(id);
    return reply.header('Content-Disposition', 'attachment; filename="' + bundle.question.id + '.codebase.json"').send(bundle);
  });
  app.post('/api/codebase/bundles', { bodyLimit: 2 * 1024 * 1024 }, async ({ body }, reply) =>
    reply.code(201).send(codebase.importBundle(body)));
}
