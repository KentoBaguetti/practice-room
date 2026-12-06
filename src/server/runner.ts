import { Worker } from 'node:worker_threads';
import type { ClassSignature, FunctionSignature, Language, RunResult, RunStatus } from '../domain.ts';
import type { ProjectTestFile, RunnerJob, WorkerResult } from './runner-worker.ts';

export { runnerAvailability } from './runner-worker.ts';

export interface RunOptions {
  classSignature?: ClassSignature;
  signature?: FunctionSignature;
  executable?: string;
}

type Compilation =
  | { ok: true; executable: string; stderr: string; durationMs: number }
  | { ok: false; result: RunResult & { status: Exclude<RunStatus, 'completed'> } };

function runWorker(job: RunnerJob): Promise<WorkerResult> {
  return new Promise((resolve) => {
    const failure: RunResult = {
      status: 'runner_error', stdout: '', stderr: '', durationMs: 0, message: 'The solution worker exited unexpectedly.',
    };
    const worker = new Worker(new URL('./runner-worker.ts', import.meta.url), { workerData: job });
    worker.once('message', (result: WorkerResult) => resolve(result));
    worker.once('error', () => resolve(failure));
    worker.once('exit', () => resolve(failure));
  });
}

export function runPythonProject(files: ProjectTestFile[], testId?: string): Promise<RunResult> {
  return runWorker({ phase: 'project', language: 'python', files, testId });
}

export async function compileCpp(source: string, signature?: FunctionSignature, classSignature?: ClassSignature): Promise<Compilation> {
  const { executable, ...result } = await runWorker({ phase: 'compile', language: 'cpp', source, signature, classSignature });
  if (result.status !== 'completed') return { ok: false, result: { ...result, status: result.status } };
  if (!executable) {
    return { ok: false, result: { ...result, status: 'runner_error', message: 'The compiler did not produce an executable.' } };
  }
  return { ok: true, executable, stderr: result.stderr, durationMs: result.durationMs };
}

export async function runSolution(language: Language, source: string, input: string, options: RunOptions = {}): Promise<RunResult> {
  const { signature, classSignature, executable } = options;
  if (language !== 'cpp') return runWorker({ phase: 'run', language, source, input, signature, classSignature });
  if (executable) return runWorker({ phase: 'run', language, executable, input, signature, classSignature });

  const compilation = await compileCpp(source, signature, classSignature);
  if (!compilation.ok) return compilation.result;
  const result = await runWorker({ phase: 'run', language, executable: compilation.executable, input, signature, classSignature });
  return {
    ...result,
    stderr: compilation.stderr + result.stderr,
    durationMs: compilation.durationMs + result.durationMs,
  };
}
