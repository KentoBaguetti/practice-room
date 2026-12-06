import type { ClassSignature, Example, FunctionSignature, ProblemSummary } from './domain.ts';

export const MAX_IMPORT_BYTES = 128 * 1024;
export const MAX_IMPORT_CASES = 12;
export const MAX_CLASS_METHODS = 12;

export type ImportFormat = 'auto' | 'function' | 'class';
export const CODEX_MODEL_ID = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/;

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
  companies?: string[];
  constraints: string[];
  format: Extract<ProblemSummary['format'], 'function' | 'class'>;
  signature?: FunctionSignature;
  classSignature?: ClassSignature;
  cases: ImportCase[];
}

export interface ImportModel {
  id: string;
  name: string;
}

export interface ImportAvailability {
  provider: string | null;
  models: ImportModel[];
}

export function emptyFunctionSignature(): FunctionSignature {
  return { name: 'solve', parameters: [], returnType: 'int' };
}

export function emptyClassSignature(): ClassSignature {
  return {
    name: '',
    constructorParameters: [],
    methods: [{ name: '', parameters: [], returnType: 'int' }],
  };
}
