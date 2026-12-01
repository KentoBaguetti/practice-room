export type ProblemProgress = 'Unattempted' | 'In progress' | 'Solved';

export interface Example {
  input: string;
  output: string;
}

export interface ProblemSummary {
  id: string;
  title: string;
  difficulty: 'Easy' | 'Medium';
  topics: string[];
  progress: ProblemProgress;
}

export interface Problem extends ProblemSummary {
  statement: string;
  inputFormat: string;
  outputFormat: string;
  constraints: string[];
  examples: Example[];
  starter: string;
}

export type RunStatus = 'completed' | 'runtime_error' | 'timeout' | 'output_limit' | 'runner_error';

export interface RunResult {
  status: RunStatus;
  stdout: string;
  stderr: string;
  durationMs: number;
  message?: string;
}

export type Verdict =
  | 'running' | 'accepted' | 'wrong_answer' | 'runtime_error'
  | 'timeout' | 'output_limit' | 'runner_error' | 'interrupted';

export interface Submission {
  id: number;
  status: Verdict;
  passed: number;
  total: number;
  createdAt: string;
  durationMs: number | null;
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
