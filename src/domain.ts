export const languages = {
  python: { label: 'Python', filename: 'solution.py' },
  javascript: { label: 'JavaScript', filename: 'solution.cjs' },
  cpp: { label: 'C++', filename: 'solution.cpp' },
} as const;

export type Language = keyof typeof languages;

export function isLanguage(value: unknown): value is Language {
  return typeof value === 'string' && Object.hasOwn(languages, value);
}

export type ProblemProgress = 'Unattempted' | 'In progress' | 'Solved';

export interface Example {
  input: string;
  output: string;
}

export type FunctionValueType = 'int' | 'int[]';

export interface FunctionParameter {
  name: string;
  type: FunctionValueType;
}

export interface FunctionSignature {
  name: string;
  parameters: FunctionParameter[];
  returnType: FunctionValueType;
}

export interface ProblemSummary {
  id: string;
  title: string;
  difficulty: 'Easy' | 'Medium';
  topics: string[];
  progress: ProblemProgress;
  format: 'stdio' | 'function';
}

export interface Problem extends ProblemSummary {
  statement: string;
  inputFormat: string;
  outputFormat: string;
  constraints: string[];
  examples: Example[];
  starter: string;
  testCount: number;
  signature?: FunctionSignature;
}

export type RunStatus = 'completed' | 'compile_error' | 'runtime_error' | 'timeout' | 'output_limit' | 'runner_error';

export interface RunResult {
  status: RunStatus;
  stdout: string;
  returnValue?: unknown;
  stderr: string;
  durationMs: number;
  message?: string;
}

export interface RunBatchResult {
  cases: { result: RunResult; passed: boolean }[];
  compileError?: RunResult;
}

export type Verdict =
  | 'running' | 'accepted' | 'wrong_answer' | 'compile_error' | 'runtime_error'
  | 'timeout' | 'output_limit' | 'runner_error' | 'interrupted';

export interface Submission {
  id: number;
  language: Language;
  status: Verdict;
  passed: number;
  total: number;
  createdAt: string;
  durationMs: number | null;
  diagnostics?: string;
}

export interface ProblemWorkspace {
  problem: Problem;
  draft: string | null;
  submissions: Submission[];
}

export interface RunnerAvailability {
  ready: boolean;
  message: string;
}
