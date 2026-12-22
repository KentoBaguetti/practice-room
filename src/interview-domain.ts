import type { ImportModel } from './import-domain.ts';

export const AI_HELPER_MODEL = { id: 'gpt-6.1-terra', name: 'GPT-6.1 Terra' } as const;

export const helperModes = ['assistant', 'hints'] as const;
export type HelperMode = (typeof helperModes)[number];

export function isHelperMode(value: unknown): value is HelperMode {
  return typeof value === 'string' && (helperModes as readonly string[]).includes(value);
}

export const MAX_INTERVIEW_MESSAGE_BYTES = 8 * 1024;
export const MAX_INTERVIEW_REPLY_BYTES = 32 * 1024;
export const CODEX_SESSION_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export interface InterviewMessage {
  id: number;
  role: 'candidate' | 'interviewer';
  text: string;
  sharedCode: boolean;
}

export interface Interview {
  id: number;
  model: string | null;
  messages: InterviewMessage[];
}

export const END_INTERVIEW = 'End interview';
export const RECAP_HEADING = '**Interview recap**';

// Recaps are ordinary saved turns. A follow-up makes the conversation eligible again.
export function recapTarget(interview: Interview) {
  const last = interview.messages.at(-1);
  if (last?.role !== 'interviewer') return undefined;
  if (interview.messages.at(-2)?.text === END_INTERVIEW && last.text.startsWith(RECAP_HEADING)) return undefined;
  return last.id;
}

export interface InterviewWorkspace {
  interview: Interview | null;
  available: boolean;
  unavailableReason?: string;
  models: ImportModel[];
  fixedModel?: ImportModel;
}

export interface HelperContextPreview {
  token: string;
  activeFile: string | null;
  fileCount: number;
  changedFiles: string[];
  omittedFiles: number;
  helperTurns?: number;
}
