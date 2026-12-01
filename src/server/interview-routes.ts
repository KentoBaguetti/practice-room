import type { FastifyInstance } from 'fastify';
import { isLanguage } from '../domain.ts';
import { CODEX_MODEL_ID } from '../import-domain.ts';
import { CODEX_SESSION_ID, MAX_INTERVIEW_MESSAGE_BYTES, MAX_INTERVIEW_REPLY_BYTES } from '../interview-domain.ts';
import type { InterviewWorkspace } from '../interview-domain.ts';
import { agentPrompts } from './agent-prompts/index.ts';
import { CodexBridgeError } from './codex-connection.ts';
import type { InterviewAgent } from './interview-agent.ts';
import type { SeedProblem } from './problems.ts';
import type { openStore } from './store.ts';

type InterviewRoute = { Params: { id: string }; Body: {
  interviewId?: unknown;
  model?: unknown;
  message?: unknown;
  code?: { language?: unknown; source?: unknown };
} };

const unavailable = 'Start Practice Room with Codex enabled to send interview messages.';
const changed = 'The active interview changed. Reload it before continuing.';

export function registerInterviewRoutes(
  app: FastifyInstance,
  store: ReturnType<typeof openStore>['interviews'],
  findProblem: (id: string) => SeedProblem | undefined,
  agent: InterviewAgent | null,
) {
  const pending = new Set<string>();
  const endpoint = '/api/problems/:id/interview';

  app.get<InterviewRoute>(endpoint, async ({ params: { id } }, reply): Promise<InterviewWorkspace | typeof reply> => {
    if (!findProblem(id)) return reply.code(404).send({ message: 'Problem not found.' });
    const models = agent ? await agent.models().catch(() => null) : null;
    const active = store.active(id);
    return { interview: active && store.view(active), available: models !== null, models: models ?? [] };
  });

  app.post<InterviewRoute>(endpoint + '/new', async ({ params: { id }, body }, reply) => {
    if (!findProblem(id)) return reply.code(404).send({ message: 'Problem not found.' });
    if (pending.has(id)) return reply.code(409).send({ message: 'Wait for the current interviewer reply.' });
    const active = store.active(id);
    if ((active?.id ?? null) !== body?.interviewId) return reply.code(409).send({ message: changed });
    const model = body.model;
    if (model !== undefined && (typeof model !== 'string' || !CODEX_MODEL_ID.test(model))) {
      return reply.code(400).send({ message: 'Choose a valid Codex model.' });
    }
    return store.view(store.create(id, model ?? null));
  });

  app.post<InterviewRoute>(endpoint, async ({ params: { id }, body }, reply) => {
    const problem = findProblem(id);
    if (!problem) return reply.code(404).send({ message: 'Problem not found.' });
    if (!agent) return reply.code(503).send({ message: unavailable });
    if (pending.has(id)) return reply.code(409).send({ message: 'Wait for the current interviewer reply.' });
    const active = store.active(id);
    if ((active?.id ?? null) !== body?.interviewId) return reply.code(409).send({ message: changed });

    const { message, model, code } = body;
    if (typeof message !== 'string' || !message.trim() || Buffer.byteLength(message) > MAX_INTERVIEW_MESSAGE_BYTES) {
      return reply.code(400).send({ message: 'Enter a message up to 8 KiB.' });
    }
    if (model !== undefined && (typeof model !== 'string' || !CODEX_MODEL_ID.test(model))) {
      return reply.code(400).send({ message: 'Choose a valid Codex model.' });
    }
    if (code !== undefined && (!code || !isLanguage(code.language) || typeof code.source !== 'string'
        || Buffer.byteLength(code.source) > 16 * 1024)) {
      return reply.code(400).send({ message: 'Share up to 16 KiB of code in a supported language.' });
    }

    const session = active ?? store.create(id, model ?? null);
    const question = session.sessionId ? {} : {
      instructions: agentPrompts.interviewer,
      problem: {
        title: problem.title, statement: problem.statement, inputFormat: problem.inputFormat, outputFormat: problem.outputFormat,
        constraints: problem.constraints, examples: problem.examples, classSignature: problem.classSignature,
        ...(problem.signature && { signature: problem.signature }),
      },
    };
    pending.add(id);
    try {
      const result = await agent.turn({
        ...question, sessionId: session.sessionId ?? undefined, model: session.model ?? undefined, message: message.trim(),
        ...(code && { code: { language: String(code.language), source: String(code.source) } }),
      });
      const sessionId = result.sessionId;
      const knownSession = typeof sessionId === 'string' && CODEX_SESSION_ID.test(sessionId)
        && (!session.sessionId || session.sessionId === sessionId);
      if (!knownSession || result.error || typeof result.text !== 'string' || !result.text.trim()
          || Buffer.byteLength(result.text) > MAX_INTERVIEW_REPLY_BYTES) {
        if (knownSession && !session.sessionId) store.bind(session.id, sessionId);
        return reply.code(502).send({
          message: result.error || 'Codex CLI did not return a reply for this interview.',
        });
      }
      return store.finish(session, sessionId, message.trim(), result.text.trim(), code !== undefined);
    } catch (error) {
      return reply.code(502).send({
        message: error instanceof CodexBridgeError ? error.message : 'Could not save or complete the interviewer turn.',
      });
    } finally {
      pending.delete(id);
    }
  });

  return (problemId: string) => pending.has(problemId);
}
