import { CODEX_SESSION_ID, MAX_INTERVIEW_REPLY_BYTES } from '../interview-domain.ts';
import type { ImportModel } from '../import-domain.ts';
import { CodexBridgeError, connectCodex } from './codex-connection.ts';

export interface ProjectContextFile {
  path: string;
  source: string;
  diff?: string;
}

export interface InterviewTurn {
  sessionId?: string;
  model?: string;
  instructions?: string;
  problem?: unknown;
  message: string;
  code?: { language: string; source: string };
  projectContext?: {
    activeFile?: string;
    files: ProjectContextFile[];
    unchangedFiles?: string[];
    omittedFiles: number;
    testOutput?: string;
    helperTranscript?: { role: 'candidate' | 'interviewer'; text: string }[];
  };
}

interface InterviewReply {
  sessionId?: string;
  text?: string;
  error?: string;
}

export interface InterviewAgent {
  models(): Promise<ImportModel[]>;
  turn(input: InterviewTurn): Promise<InterviewReply>;
}

export function createInterviewAgent(env: NodeJS.ProcessEnv = process.env): InterviewAgent | null {
  const request = connectCodex(env);
  if (!request) return null;
  return {
    async models() {
      const response = await request<{ models?: ImportModel[]; error?: string }>({ action: 'status' }, 2_000);
      if (response.error) throw new CodexBridgeError(response.error);
      return response.models ?? [];
    },
    async turn(input) {
      const reply = await request<InterviewReply>({ action: 'interview', ...input }, 125_000);
      const sessionId = typeof reply.sessionId === 'string' && CODEX_SESSION_ID.test(reply.sessionId) ? reply.sessionId : undefined;
      if (typeof reply.error === 'string') return { sessionId, error: reply.error };
      if (!sessionId || typeof reply.text !== 'string' || !reply.text.trim() || Buffer.byteLength(reply.text) > MAX_INTERVIEW_REPLY_BYTES) {
        throw new CodexBridgeError('Codex CLI returned an incomplete interview response.');
      }
      return { sessionId, text: reply.text };
    },
  };
}
