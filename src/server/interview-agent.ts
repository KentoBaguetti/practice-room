import type { ImportModel } from '../import-domain.ts';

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

export interface InterviewReply {
  sessionId?: string;
  text?: string;
  error?: string;
}

export interface InterviewAgent {
  models(): Promise<ImportModel[]>;
  turn(input: InterviewTurn): Promise<InterviewReply>;
}
