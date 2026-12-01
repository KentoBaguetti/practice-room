import type { Example, FunctionSignature, ProblemSummary } from './domain.ts';

export const MAX_IMPORT_BYTES = 128 * 1024;
export const MAX_IMPORT_CASES = 12;

export type ImportSource =
  | { kind: 'file'; name: string; content: string }
  | { kind: 'statement' | 'prompt'; content: string };

export interface ImportCase extends Example {
  origin: 'source' | 'generated' | 'manual';
  visibility: 'sample' | 'hidden';
  approved: boolean;
}

export interface ProblemDraft {
  title: string;
  statement: string;
  inputFormat: string;
  outputFormat: string;
  difficulty: ProblemSummary['difficulty'];
  topics: string[];
  constraints: string[];
  format: ProblemSummary['format'];
  signature?: FunctionSignature;
  cases: ImportCase[];
}

export interface ImportAvailability {
  provider: string | null;
}
