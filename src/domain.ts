export const languages = {
  python: { label: 'Python', filename: 'solution.py' },
  javascript: { label: 'JavaScript', filename: 'solution.cjs' },
  cpp: { label: 'C++', filename: 'solution.cpp' },
} as const;

export type Language = keyof typeof languages;

export function isLanguage(value: unknown): value is Language {
  return typeof value === 'string' && Object.hasOwn(languages, value);
}

export const problemDifficulties = ['Easy', 'Medium', 'Hard'] as const;
export type ProblemDifficulty = (typeof problemDifficulties)[number];
export const problemProgressOptions = ['Unattempted', 'In progress', 'Attempted', 'Solved'] as const;
export type ProblemProgress = (typeof problemProgressOptions)[number];

export interface Example {
  input: string;
  output: string;
}

export const classValueTypes = ['int', 'int[]'] as const;
export const functionValueTypes = [...classValueTypes, 'int[][]', 'bool', 'number', 'string'] as const;
export type FunctionValueType = (typeof functionValueTypes)[number];
const scalarParameterTypes = ['int', 'number', 'bool', 'string'] as const;
const arrayDimensions = ['', '[]', '[][]', '[][][]', '[][][][]'] as const;
type ScalarParameterType = (typeof scalarParameterTypes)[number];
export const suppliedParameterTypes = ['TreeNode', 'ListNode', 'GraphNode', 'Graph'] as const;
type SuppliedParameterType = (typeof suppliedParameterTypes)[number];
type StructuredParameterType = SuppliedParameterType | 'json';
export type FunctionParameterType = `${ScalarParameterType}${(typeof arrayDimensions)[number]}` | StructuredParameterType;
export const functionParameterTypes: readonly FunctionParameterType[] = [
  ...scalarParameterTypes,
  ...arrayDimensions.slice(1).flatMap((suffix) => scalarParameterTypes.map((type) => `${type}${suffix}` as const)),
  ...suppliedParameterTypes, 'json',
];

export function isFunctionParameterType(type: unknown): type is FunctionParameterType {
  return functionParameterTypes.some((supported) => supported === type);
}

export const suppliedParameterGuide: Record<SuppliedParameterType, { fields: string; input: string }> = {
  TreeNode: { fields: 'val, left, right', input: 'Use a level-order array with null for missing children.' },
  ListNode: { fields: 'val, next', input: 'Use an array of values in list order.' },
  GraphNode: { fields: 'val, neighbors', input: 'Use values, adjacency, and root. Neighbors and root are zero-based indices.' },
  Graph: { fields: 'adjacency', input: 'Use an adjacency object. Each row lists the zero-based neighbors of its vertex.' },
};

export function functionArgumentExample(type: string): unknown {
  if (type === 'int[]') return [3, 8, 2];
  if (type.endsWith('[]')) return [functionArgumentExample(type.slice(0, -2))];
  switch (type) {
    case 'int': return 3;
    case 'number': return 1.5;
    case 'bool': return true;
    case 'string': return 'hello';
    case 'TreeNode': return [1, 2, 3, null, 4];
    case 'ListNode': return [1, 2, 3];
    case 'GraphNode': return { values: [10, 20], adjacency: [[1], [0]], root: 0 };
    case 'Graph': return { adjacency: [[1], [0], []] };
    case 'json': return { key: 'value' };
  }
}

export interface FunctionParameter {
  name: string;
  type: FunctionParameterType;
}

export interface FunctionSignature {
  name: string;
  parameters: FunctionParameter[];
  returnType: FunctionValueType;
  style?: 'solution';
}

export interface ClassMethod extends Omit<FunctionSignature, 'returnType' | 'style'> {
  returnType: (typeof classValueTypes)[number] | 'void';
}

export interface ClassSignature {
  name: string;
  constructorParameters: FunctionParameter[];
  methods: ClassMethod[];
}

export function javascriptClassBinding(name: string): string {
  // Existing imports can use these Python identifiers, which are reserved in JavaScript classes.
  return name === 'implements' || name === 'interface' ? '_' + name : name;
}

export function cppClassBinding({ name, methods }: ClassSignature): string {
  const methodNames = new Set(methods.map((method) => method.name));
  // C++ uses the class name for its constructor and reserves the harness namespace.
  let binding = name;
  while (binding === 'practice_room' || methodNames.has(binding)) binding += '_';
  return binding;
}

export interface ClassSequence {
  constructorArgs: unknown[];
  calls: { method: string; args: unknown[] }[];
}

export function suppliedTypes(signature?: Pick<FunctionSignature, 'parameters'>) {
  return suppliedParameterTypes.filter((type) => signature?.parameters.some((parameter) => parameter.type === type));
}

export interface LibrarySettings {
  problems: { builtIn: number; imported: number };
  storage: { databaseBytes: number; questionBytes: number; interviewBytes: number; codebaseAttemptBytes: number } | null;
}

export type RedoTarget = Language | 'codebase';

export interface ProblemSummary {
  id: string;
  title: string;
  difficulty: ProblemDifficulty;
  companies: string[];
  topics: string[];
  progress: ProblemProgress;
  redo?: RedoTarget;
  resume?: { updatedAt: string; language?: Language; attemptId?: string; attemptNumber?: number };
  format: 'stdio' | 'function' | 'class' | 'codebase';
  aiAssisted?: boolean;
  supportedLanguages?: Language[];
}

export const MAX_PROBLEM_CASES = 100;

export interface ProblemCaseState {
  examples: Example[];
  testCount: number;
  caseCount: number;
  unapprovedGeneratedCount: number;
}

export interface Problem extends ProblemSummary, ProblemCaseState {
  statement: string;
  inputFormat: string;
  outputFormat: string;
  constraints: string[];
  starter: string;
  signature?: FunctionSignature;
  classSignature?: ClassSignature;
}

export type RunStatus = 'completed' | 'compile_error' | 'runtime_error' | 'timeout' | 'output_limit' | 'runner_error';

export interface ProjectTestCaseResult {
  id: string;
  status: 'passed' | 'failed' | 'error' | 'skipped';
  details?: string;
  rerunnable?: false;
}

export interface CodebaseTestRun {
  id: number;
  testId: string | null;
  verdict: 'passed' | 'failed' | 'incomplete';
  createdAt: string;
  result: RunResult;
}

export interface RunResult {
  /** Set for a selected visible example. Custom input has no expected value. */
  passed?: boolean;
  tests?: ProjectTestCaseResult[];
  status: RunStatus;
  stdout: string;
  returnValue?: unknown;
  /** Zero identifies the constructor. Method calls are numbered from one. */
  failedStep?: number;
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
  /** Only the immediate submit response can include a failed public example. */
  failedExample?: { example: Example; result: RunResult };
}

export interface ProblemWorkspace {
  language?: Language;
  problem: Problem;
  draft: string | null;
  previousDrafts: { source: string; savedAt: string }[];
  legacyDraft?: string;
  submissions: Submission[];
}

export interface CodebaseAttempt {
  id: string;
  revision: string;
  entryFile: string | null;
}

export interface CodebaseWorkspace {
  problem: ProblemSummary & {
    statement: string;
    inputFormat?: string;
    outputFormat?: string;
    constraints?: string[];
    canRunTests: boolean;
  };
  attempts: CodebaseAttempt[];
}

export interface CodebaseChange {
  path: string;
  status: 'added' | 'modified' | 'deleted';
}

export interface CodebaseDiff {
  original: string;
  modified: string;
}

export interface CodebaseSubmission {
  id: number;
  verdict: 'passed' | 'failed' | 'timeout' | 'output_limit' | 'incomplete';
  createdAt: string;
}

export interface CodebaseFiles {
  /** Present only for attempts with independent author checks. */
  submissions?: CodebaseSubmission[];
  files: string[];
}

export interface RunnerAvailability {
  ready: boolean;
  message: string;
}
