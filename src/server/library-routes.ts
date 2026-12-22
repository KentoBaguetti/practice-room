import type { FastifyInstance } from 'fastify';
import { isLanguage } from '../domain.ts';
import type { LibrarySettings } from '../domain.ts';
import { findProblem as findSeedProblem } from './problems.ts';
import { parseCompanies } from './import-draft.ts';
import { storageUsage } from './storage-usage.ts';
import type { openStore } from './store.ts';
import type { createProblemCatalog } from './problem-catalog.ts';
import { availableLanguages } from './problem-catalog.ts';
import { ConflictError, NotFoundError, ValidationError } from './errors.ts';

type ProblemRoute = { Params: { id: string } };
type RedoRoute = ProblemRoute & { Body: { target?: unknown } };

export function registerLibraryRoutes(
  app: FastifyInstance,
  store: ReturnType<typeof openStore>,
  { findProblem, visibleSeeds, summary }: ReturnType<typeof createProblemCatalog>,
  databasePath: string,
  startAttempt: (id: string) => { id: string },
  { runnerPending, interviewPending, testGenerationPending }: {
    runnerPending: () => boolean;
    interviewPending: (id: string) => boolean;
    testGenerationPending: (id: string) => boolean;
  },
) {
  app.get('/api/problems', async () => [...visibleSeeds(), ...store.problems()].map(summary));
  function redoRequest(id: string, target: unknown) {
    const problem = findProblem(id);
    if (!problem) throw new NotFoundError('Problem not found.');
    if ((target === 'codebase' && problem.starterProject)
      || (isLanguage(target) && availableLanguages(problem).includes(target))) return { problem, target } as const;
    throw new ValidationError('Choose a supported redo target.');
  }
  app.put<RedoRoute>('/api/problems/:id/redo', async ({ params, body }) => {
    const { target } = redoRequest(params.id, body?.target);
    store.setRedo(params.id, target);
    return { queued: true };
  });
  app.delete<ProblemRoute>('/api/problems/:id/redo', async ({ params }) => {
    if (!findProblem(params.id)) throw new NotFoundError('Problem not found.');
    store.setRedo(params.id);
    return { queued: false };
  });
  app.post<RedoRoute>('/api/problems/:id/redo', async ({ params, body }) => {
    const { problem, target } = redoRequest(params.id, body?.target);
    return store.startRedo(problem, target, startAttempt);
  });

  app.get('/api/settings', async (): Promise<LibrarySettings> => ({
    problems: { builtIn: visibleSeeds().length, imported: store.problems().length },
    storage: await storageUsage(databasePath).catch(() => null),
  }));
  app.patch<ProblemRoute & { Body: { companies?: unknown } }>('/api/problems/:id/companies', async (request) => {
    const { id } = request.params;
    if (!findProblem(id)) throw new NotFoundError('Problem not found.');
    const companies = parseCompanies(request.body?.companies);
    store.setCompanies(id, companies);
    return { companies };
  });

  app.delete<ProblemRoute>('/api/problems/:id', async (request) => {
    const { id } = request.params;
    if (!findProblem(id)) throw new NotFoundError('Problem not found.');
    if (runnerPending()) throw new ConflictError('Wait for the current code job to finish before deleting a problem.');
    if (interviewPending(id)) throw new ConflictError('Wait for the current interview reply before deleting this problem.');
    if (testGenerationPending(id)) throw new ConflictError('Wait for test generation to finish before deleting this problem.');
    store.deleteProblem(id, Boolean(findSeedProblem(id)));
    return { deleted: true };
  });

}
