import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { isLanguage } from '../domain.ts';
import type { ImportModel } from '../import-domain.ts';
import { CODEX_MODEL_ID } from '../import-domain.ts';
import {
  AI_HELPER_MODEL, CODEX_SESSION_ID, END_INTERVIEW, isHelperMode, MAX_INTERVIEW_MESSAGE_BYTES, MAX_INTERVIEW_REPLY_BYTES,
  RECAP_HEADING, recapTarget,
} from '../interview-domain.ts';
import type { HelperContextPreview, HelperMode, InterviewWorkspace } from '../interview-domain.ts';
import { agentPrompts } from './agent-prompts/index.ts';
import { ConflictError, NotFoundError, ProviderError, RouteError, ValidationError } from './errors.ts';
import type { InterviewAgent, InterviewTurn } from './interview-agent.ts';
import type { SeedProblem } from './problems.ts';
import type { openStore } from './store.ts';

type InterviewParams = { id: string; attempt?: string };
type InterviewRoute = { Params: InterviewParams; Body: {
  interviewId?: unknown;
  model?: unknown;
  mode?: unknown;
  message?: unknown;
  recapOf?: unknown;
  elapsed?: unknown;
  code?: { language?: unknown; source?: unknown };
  project?: { activeFile?: unknown; testOutput?: unknown; previewToken?: unknown };
} };

type ProjectContext = NonNullable<InterviewTurn['projectContext']>;
type TranscriptEntry = { role: 'candidate' | 'interviewer'; text: string };

interface InterviewContext {
  problem: SeedProblem;
  kind?: 'single' | 'helper' | 'codebase-interviewer';
  scope?: string;
  snapshot?: (activeFile?: string) => ProjectContext;
  helperTranscript?: () => TranscriptEntry[];
}

function focusedSnapshot(snapshot: NonNullable<InterviewContext['snapshot']>, activeFile?: string): ProjectContext {
  const context = snapshot(activeFile);
  return context.files.some(({ path }) => path === activeFile) ? { ...context, activeFile } : context;
}

function hashText(text: string) {
  return createHash('sha256').update(text).digest('hex');
}

function fileHashes(files: ProjectContext['files']): Record<string, string> {
  const hashes: Record<string, string> = {};
  for (const { path, source } of files) hashes[path] = hashText(source);
  return hashes;
}

function contextToken(context: ProjectContext) {
  return hashText(JSON.stringify(context));
}

function deltaSnapshot(context: ProjectContext, lastShared: Record<string, string>): ProjectContext {
  const files: ProjectContext['files'] = [];
  const unchangedFiles: string[] = [];
  for (const file of context.files) {
    const unchangedSinceLastTurn = lastShared[file.path] === hashText(file.source);
    if (file.path === context.activeFile || file.diff !== undefined || !unchangedSinceLastTurn) {
      files.push(file);
    } else {
      unchangedFiles.push(file.path);
    }
  }
  return {
    ...context,
    files,
    ...(unchangedFiles.length > 0 && { unchangedFiles }),
  };
}

function boundedTranscript(entries: TranscriptEntry[], limit = 8 * 1024): { entries: TranscriptEntry[]; turns: number } {
  const selected: TranscriptEntry[] = [];
  let bytes = 0;
  let turns = 0;
  for (let i = entries.length - 1; i >= 1; i -= 2) {
    const reply = entries[i];
    const prompt = entries[i - 1];
    if (prompt.role !== 'candidate' || reply.role !== 'interviewer') continue;
    const size = Buffer.byteLength(JSON.stringify(prompt)) + Buffer.byteLength(JSON.stringify(reply));
    if (bytes + size > limit) break;
    bytes += size;
    selected.unshift(prompt, reply);
    turns++;
  }
  return { entries: selected, turns };
}

function prepareProjectContext(context: InterviewContext, activeFile?: string) {
  const snapshot = focusedSnapshot(context.snapshot!, activeFile);
  if (!context.helperTranscript) return { projectContext: snapshot, helperTurns: undefined };
  const { entries, turns } = boundedTranscript(context.helperTranscript());
  return {
    projectContext: entries.length > 0 ? { ...snapshot, helperTranscript: entries } : snapshot,
    helperTurns: turns,
  };
}

function promptFor(kind: InterviewContext['kind'], mode: HelperMode) {
  if (kind === 'helper') return mode === 'hints' ? agentPrompts.codebaseHints : agentPrompts.codebaseAssistant;
  if (kind === 'codebase-interviewer') return agentPrompts.codebaseInterviewer;
  return agentPrompts.interviewer;
}

function formatRecap(text: string, elapsed?: string) {
  const invalid = new ProviderError('The interviewer returned an incomplete recap. Try ending the interview again.');
  let recap;
  try {
    recap = JSON.parse(text);
  } catch {
    throw invalid;
  }
  const { strength, missedEdgeCase, practice } = recap ?? {};
  if (![strength, missedEdgeCase, practice].every((item) => typeof item === 'string' && item.trim())) throw invalid;
  return [
    RECAP_HEADING + (elapsed ? ' · ' + elapsed + ' elapsed' : ''),
    '**Strength**\n' + strength.trim(),
    '**Missed edge case**\n' + missedEdgeCase.trim(),
    '**Practice next**\n' + practice.trim(),
  ].join('\n\n');
}

const unavailable = 'Start Practice Room with Codex enabled to send interview messages.';
const changed = 'The active conversation changed. Reload it before continuing.';

export function registerInterviewRoutes(
  app: FastifyInstance,
  store: ReturnType<typeof openStore>['interviews'],
  agent: InterviewAgent | null,
  endpoint: string,
  resolveContext: (params: InterviewParams) => InterviewContext | undefined,
  helperModel: ImportModel = AI_HELPER_MODEL,
) {
  const pending = new Map<string, string>();
  function helperModelMissing(models: ImportModel[]) {
    return helperModel.id !== AI_HELPER_MODEL.id && models.length > 0 && !models.some(({ id }) => id === helperModel.id);
  }
  const missingModelMessage = 'The configured AI Helper model ' + helperModel.id + ' is not in the Codex model catalog.';


  app.get<InterviewRoute>(endpoint, async ({ params }): Promise<InterviewWorkspace> => {
    const context = resolveContext(params);
    if (!context) throw new NotFoundError('Conversation not available.');
    const models = agent ? await agent.models().catch(() => null) : null;
    const scope = context.scope ?? params.attempt;
    const active = store.active(params.id, scope);
    const missingModel = context.kind === 'helper' && models !== null && helperModelMissing(models);
    const helperDisplay = helperModel.id === AI_HELPER_MODEL.id
      ? helperModel
      : models?.find(({ id }) => id === helperModel.id) ?? helperModel;
    return {
      interview: active && store.view(active), available: models !== null && !missingModel,
      ...(missingModel && { unavailableReason: missingModelMessage }),
      ...(context.kind === 'helper'
        ? { models: models && !missingModel ? [helperDisplay] : [], fixedModel: helperDisplay }
        : { models: models ?? [] }),
    };
  });

  app.get<{ Params: InterviewParams; Querystring: { activeFile?: unknown } }>(
    endpoint + '/context', async ({ params, query }): Promise<HelperContextPreview> => {
      const context = resolveContext(params);
      const snapshot = context?.snapshot;
      if (!snapshot) throw new NotFoundError('Project context is unavailable.');
      const activeFile = query.activeFile;
      if (activeFile !== undefined && (typeof activeFile !== 'string' || Buffer.byteLength(activeFile) > 4096)) {
        throw new ValidationError('Choose a valid project file.');
      }
      try {
        const { projectContext: current, helperTurns } = prepareProjectContext(context, activeFile);
        return {
          token: contextToken(current), activeFile: current.activeFile ?? null, fileCount: current.files.length,
          changedFiles: current.files.filter(({ diff }) => diff !== undefined).map(({ path }) => path),
          omittedFiles: current.omittedFiles,
          ...(helperTurns !== undefined && { helperTurns }),
        };
      } catch {
        throw new ConflictError('Could not preview saved project files.');
      }
    },
  );

  app.post<InterviewRoute>(endpoint + '/new', async ({ params, body }) => {
    const { id, attempt } = params;
    const context = resolveContext(params);
    if (!context) throw new NotFoundError('Conversation not available.');
    const scope = context.scope ?? attempt;
    const key = scope ?? id;
    if (pending.has(key)) throw new ConflictError('Wait for the current reply.');
    const active = store.active(id, scope);
    if ((active?.id ?? null) !== body?.interviewId) throw new ConflictError(changed);
    const model = body?.model;
    if (model !== undefined && (typeof model !== 'string' || !CODEX_MODEL_ID.test(model))) {
      throw new ValidationError('Choose a valid Codex model.');
    }
    const isHelper = context.kind === 'helper';
    if (isHelper && model !== undefined && model !== helperModel.id) {
      throw new ValidationError('The AI Helper uses ' + helperModel.name + '.');
    }
    return store.view(store.create(id, isHelper ? helperModel.id : model ?? null, scope));
  });

  app.post<InterviewRoute>(endpoint, async ({ params, body }) => {
    const { id, attempt } = params;
    const context = resolveContext(params);
    if (!context) throw new NotFoundError('Conversation not available.');
    const { problem, snapshot, kind = snapshot ? 'helper' : 'single' } = context;
    const isHelper = kind === 'helper';
    const scope = context.scope ?? attempt;
    const key = scope ?? id;
    if (!agent) throw new RouteError(503, unavailable);
    if (pending.has(key)) throw new ConflictError('Wait for the current reply.');
    const active = store.active(id, scope);
    if ((active?.id ?? null) !== body?.interviewId) throw new ConflictError(changed);

    const { model, mode, code, project, recapOf, elapsed } = body;
    const ending = recapOf !== undefined;
    if (ending) {
      if (kind !== 'single' || code !== undefined || project !== undefined || body.message !== undefined) {
        throw new ValidationError('End a single-file interview using only the existing conversation.');
      }
      if (!active?.sessionId || typeof recapOf !== 'number' || recapTarget(store.view(active)) !== recapOf) {
        throw new ConflictError(changed);
      }
    }
    if (elapsed !== undefined && (!ending || typeof elapsed !== 'string' || !/^(?:[1-9]\d{0,9}:)?[0-5]\d:[0-5]\d$/.test(elapsed))) {
      throw new ValidationError('Choose a valid elapsed time.');
    }
    const message = ending ? END_INTERVIEW : body.message;
    if (typeof message !== 'string' || !message.trim() || Buffer.byteLength(message) > MAX_INTERVIEW_MESSAGE_BYTES) {
      throw new ValidationError('Enter a message up to 8 KiB.');
    }
    if (model !== undefined && (typeof model !== 'string' || !CODEX_MODEL_ID.test(model))) {
      throw new ValidationError('Choose a valid Codex model.');
    }
    if (isHelper && model !== undefined && model !== helperModel.id) {
      throw new ValidationError('The AI Helper uses ' + helperModel.name + '.');
    }
    if (mode !== undefined && (!isHelper || !isHelperMode(mode))) {
      throw new ValidationError('Choose Assistant or Hints only for the AI Helper.');
    }
    if (code !== undefined && (snapshot || !code || !isLanguage(code.language) || typeof code.source !== 'string'
        || Buffer.byteLength(code.source) > 16 * 1024)) {
      throw new ValidationError('Share up to 16 KiB of code in a supported language.');
    }
    if (project !== undefined && (!snapshot || !project || typeof project !== 'object' || Array.isArray(project)
        || (project.activeFile !== undefined && (typeof project.activeFile !== 'string' || Buffer.byteLength(project.activeFile) > 4096))
        || (project.testOutput !== undefined && (typeof project.testOutput !== 'string' || Buffer.byteLength(project.testOutput) > 16 * 1024))
        || (project.previewToken !== undefined && (typeof project.previewToken !== 'string' || !/^[a-f0-9]{64}$/.test(project.previewToken))))) {
      throw new ValidationError('Project context can include a file name and up to 16 KiB of test output.');
    }

    const helperMode: HelperMode = isHelper && isHelperMode(mode) ? mode : 'assistant';
    const instructions = ending ? agentPrompts.interviewRecap : promptFor(kind, helperMode);
    const problemInfo = snapshot ? {
      title: problem.title,
      difficulty: problem.difficulty,
      statement: problem.statement,
      ...(problem.inputFormat && { inputFormat: problem.inputFormat }),
      ...(problem.outputFormat && { outputFormat: problem.outputFormat }),
      ...(problem.constraints.length > 0 && { constraints: problem.constraints }),
    } : {
      title: problem.title, statement: problem.statement, inputFormat: problem.inputFormat, outputFormat: problem.outputFormat,
      constraints: problem.constraints, examples: problem.examples, classSignature: problem.classSignature,
      ...(problem.signature && { signature: problem.signature }),
    };

    pending.set(key, id);
    let sentProjectContextSessionId: number | undefined;
    try {
      if (isHelper && helperModel.id !== AI_HELPER_MODEL.id && helperModelMissing(await agent.models())) {
        throw new RouteError(503, missingModelMessage);
      }
      const prepared = project && snapshot
        ? prepareProjectContext(context, typeof project.activeFile === 'string' ? project.activeFile : undefined)
        : undefined;
      const fullContext = prepared?.projectContext;
      if (fullContext && project?.previewToken !== undefined && project.previewToken !== contextToken(fullContext)) {
        throw new ConflictError('Saved files or helper chat changed. Review the updated context before sending again.');
      }
      const session = active ?? store.create(id, isHelper ? helperModel.id : model ?? null, scope);
      const nextSharedFiles = fullContext ? fileHashes(fullContext.files) : undefined;
      const projectContext = fullContext
        ? (session.sessionId && session.sharedFiles ? deltaSnapshot(fullContext, session.sharedFiles) : fullContext)
        : undefined;
      if (projectContext && typeof project?.testOutput === 'string') projectContext.testOutput = project.testOutput;
      const selectedModel = isHelper ? helperModel.id : session.model;
      if (projectContext) sentProjectContextSessionId = session.id;
      const result = await agent.turn({
        ...((ending || !session.sessionId || snapshot) && { instructions }),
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
        throw new ProviderError(result.error || 'Codex CLI did not return a reply.');
      }
      return store.finish(
        session, sessionId, message.trim(), ending ? formatRecap(result.text, elapsed) : result.text.trim(),
        Boolean(code || projectContext), selectedModel, nextSharedFiles,
      );
    } catch (error) {
      if (sentProjectContextSessionId !== undefined) store.clearSharedFiles(sentProjectContextSessionId);
      if (error instanceof RouteError) throw error;
      throw new ProviderError('Could not read context or complete the conversation turn.');
    } finally {
      pending.delete(key);
    }
  });

  return (problemId: string) => [...pending.values()].includes(problemId);
}
