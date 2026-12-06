import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { isLanguage } from '../domain.ts';
import { CODEX_MODEL_ID } from '../import-domain.ts';
import { AI_HELPER_MODEL, CODEX_SESSION_ID, MAX_INTERVIEW_MESSAGE_BYTES, MAX_INTERVIEW_REPLY_BYTES } from '../interview-domain.ts';
import type { HelperContextPreview, InterviewWorkspace } from '../interview-domain.ts';
import { agentPrompts } from './agent-prompts/index.ts';
import { CodexBridgeError } from './codex-connection.ts';
import type { InterviewAgent, InterviewTurn } from './interview-agent.ts';
import type { SeedProblem } from './problems.ts';
import type { openStore } from './store.ts';

type InterviewParams = { id: string; attempt?: string };
type InterviewRoute = { Params: InterviewParams; Body: {
  interviewId?: unknown;
  model?: unknown;
  message?: unknown;
  code?: { language?: unknown; source?: unknown };
  project?: { activeFile?: unknown; testOutput?: unknown; previewToken?: unknown };
} };

type ProjectContext = NonNullable<InterviewTurn['projectContext']>;

interface InterviewContext {
  problem: SeedProblem;
  snapshot?: (activeFile?: string) => ProjectContext;
}

function focusedSnapshot(snapshot: NonNullable<InterviewContext['snapshot']>, activeFile?: string): ProjectContext {
  const context = snapshot(activeFile);
  return context.files.some(({ path }) => path === activeFile) ? { ...context, activeFile } : context;
}

function contextToken(context: ProjectContext) {
  return createHash('sha256').update(JSON.stringify(context)).digest('hex');
}

const unavailable = 'Start Practice Room with Codex enabled to send interview messages.';
const changed = 'The active conversation changed. Reload it before continuing.';

export function registerInterviewRoutes(
  app: FastifyInstance,
  store: ReturnType<typeof openStore>['interviews'],
  agent: InterviewAgent | null,
  endpoint: string,
  resolveContext: (params: InterviewParams) => InterviewContext | undefined,
) {
  const pending = new Map<string, string>();

  app.get<InterviewRoute>(endpoint, async ({ params }, reply): Promise<InterviewWorkspace | typeof reply> => {
    const context = resolveContext(params);
    if (!context) return reply.code(404).send({ message: 'Conversation not available.' });
    const models = agent ? await agent.models().catch(() => null) : null;
    const active = store.active(params.id, params.attempt);
    return {
      interview: active && store.view(active), available: models !== null,
      ...(context.snapshot
        ? { models: models ? [AI_HELPER_MODEL] : [], fixedModel: AI_HELPER_MODEL }
        : { models: models ?? [] }),
    };
  });

  app.get<{ Params: InterviewParams; Querystring: { activeFile?: unknown } }>(
    endpoint + '/context', async ({ params, query }, reply): Promise<HelperContextPreview | typeof reply> => {
      const snapshot = resolveContext(params)?.snapshot;
      if (!snapshot) return reply.code(404).send({ message: 'AI Helper context is unavailable.' });
      const activeFile = query.activeFile;
      if (activeFile !== undefined && (typeof activeFile !== 'string' || Buffer.byteLength(activeFile) > 4096)) {
        return reply.code(400).send({ message: 'Choose a valid project file.' });
      }
      try {
        const context = focusedSnapshot(snapshot, activeFile);
        return {
          token: contextToken(context), activeFile: context.activeFile ?? null, fileCount: context.files.length,
          changedFiles: context.files.filter(({ starterSource }) => starterSource !== undefined).map(({ path }) => path),
          omittedFiles: context.omittedFiles,
        };
      } catch {
        return reply.code(409).send({ message: 'Could not preview saved project files.' });
      }
    },
  );

  app.post<InterviewRoute>(endpoint + '/new', async ({ params, body }, reply) => {
    const { id, attempt } = params;
    const context = resolveContext(params);
    if (!context) return reply.code(404).send({ message: 'Conversation not available.' });
    if (pending.has(attempt ?? id)) return reply.code(409).send({ message: 'Wait for the current reply.' });
    const active = store.active(id, attempt);
    if ((active?.id ?? null) !== body?.interviewId) return reply.code(409).send({ message: changed });
    const model = body?.model;
    if (model !== undefined && (typeof model !== 'string' || !CODEX_MODEL_ID.test(model))) {
      return reply.code(400).send({ message: 'Choose a valid Codex model.' });
    }
    if (context.snapshot && model !== undefined && model !== AI_HELPER_MODEL.id) {
      return reply.code(400).send({ message: 'The AI Helper uses ' + AI_HELPER_MODEL.name + '.' });
    }
    return store.view(store.create(id, context.snapshot ? AI_HELPER_MODEL.id : model ?? null, attempt));
  });

  app.post<InterviewRoute>(endpoint, async ({ params, body }, reply) => {
    const { id, attempt } = params;
    const context = resolveContext(params);
    if (!context) return reply.code(404).send({ message: 'Conversation not available.' });
    const { problem, snapshot } = context;
    if (!agent) return reply.code(503).send({ message: unavailable });
    const key = attempt ?? id;
    if (pending.has(key)) return reply.code(409).send({ message: 'Wait for the current reply.' });
    const active = store.active(id, attempt);
    if ((active?.id ?? null) !== body?.interviewId) return reply.code(409).send({ message: changed });

    const { message, model, code, project } = body;
    if (typeof message !== 'string' || !message.trim() || Buffer.byteLength(message) > MAX_INTERVIEW_MESSAGE_BYTES) {
      return reply.code(400).send({ message: 'Enter a message up to 8 KiB.' });
    }
    if (model !== undefined && (typeof model !== 'string' || !CODEX_MODEL_ID.test(model))) {
      return reply.code(400).send({ message: 'Choose a valid Codex model.' });
    }
    if (context.snapshot && model !== undefined && model !== AI_HELPER_MODEL.id) {
      return reply.code(400).send({ message: 'The AI Helper uses ' + AI_HELPER_MODEL.name + '.' });
    }
    if (code !== undefined && (snapshot || !code || !isLanguage(code.language) || typeof code.source !== 'string'
        || Buffer.byteLength(code.source) > 16 * 1024)) {
      return reply.code(400).send({ message: 'Share up to 16 KiB of code in a supported language.' });
    }
    if (project !== undefined && (!snapshot || !project || typeof project !== 'object' || Array.isArray(project)
        || (project.activeFile !== undefined && (typeof project.activeFile !== 'string' || Buffer.byteLength(project.activeFile) > 4096))
        || (project.testOutput !== undefined && (typeof project.testOutput !== 'string' || Buffer.byteLength(project.testOutput) > 16 * 1024))
        || (project.previewToken !== undefined && (typeof project.previewToken !== 'string' || !/^[a-f0-9]{64}$/.test(project.previewToken))))) {
      return reply.code(400).send({ message: 'Project context can include a file name and up to 16 KiB of test output.' });
    }

    const instructions = snapshot ? agentPrompts.codebaseAssistant : agentPrompts.interviewer;
    const problemInfo = snapshot ? { title: problem.title, statement: problem.statement } : {
      title: problem.title, statement: problem.statement, inputFormat: problem.inputFormat, outputFormat: problem.outputFormat,
      constraints: problem.constraints, examples: problem.examples, classSignature: problem.classSignature,
      ...(problem.signature && { signature: problem.signature }),
    };

    pending.set(key, id);
    try {
      const projectContext = project && snapshot
        ? focusedSnapshot(snapshot, typeof project.activeFile === 'string' ? project.activeFile : undefined)
        : undefined;
      if (projectContext && project?.previewToken !== undefined && project.previewToken !== contextToken(projectContext)) {
        return reply.code(409).send({ message: 'Saved files changed. Review the updated context before sending again.' });
      }
      if (projectContext && typeof project?.testOutput === 'string') projectContext.testOutput = project.testOutput;
      const session = active ?? store.create(id, context.snapshot ? AI_HELPER_MODEL.id : model ?? null, attempt);
      const selectedModel = snapshot ? AI_HELPER_MODEL.id : session.model;
      const result = await agent.turn({
        ...((!session.sessionId || snapshot) && { instructions }),
        ...(!session.sessionId && { problem: problemInfo }),
        sessionId: session.sessionId ?? undefined, model: selectedModel ?? undefined, message: message.trim(),
        ...(code && { code: { language: String(code.language), source: String(code.source) } }),
        ...(projectContext && { projectContext }),
      });
      const sessionId = result.sessionId;
      const knownSession = typeof sessionId === 'string' && CODEX_SESSION_ID.test(sessionId)
        && (!session.sessionId || session.sessionId === sessionId);
      if (!knownSession || result.error || typeof result.text !== 'string' || !result.text.trim()
          || Buffer.byteLength(result.text) > MAX_INTERVIEW_REPLY_BYTES) {
        if (knownSession && !session.sessionId) store.bind(session.id, sessionId);
        return reply.code(502).send({
          message: result.error || 'Codex CLI did not return a reply.',
        });
      }
      return store.finish(session, sessionId, message.trim(), result.text.trim(), Boolean(code || projectContext), selectedModel);
    } catch (error) {
      return reply.code(502).send({
        message: error instanceof CodexBridgeError ? error.message : 'Could not read context or complete the conversation turn.',
      });
    } finally {
      pending.delete(key);
    }
  });

  return (problemId: string) => [...pending.values()].includes(problemId);
}
