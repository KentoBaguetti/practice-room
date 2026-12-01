import { Worker } from 'node:worker_threads';
import type { Language, RunResult } from '../domain.ts';

export { runnerAvailability } from './runner-worker.ts';

export function runSolution(language: Language, source: string, input: string, entrypoint?: string): Promise<RunResult> {
  return new Promise((resolve) => {
    const failure: RunResult = {
      status: 'runner_error', stdout: '', stderr: '', durationMs: 0, message: 'The solution worker exited unexpectedly.',
    };
    const worker = new Worker(new URL('./runner-worker.ts', import.meta.url), {
      workerData: { language, source, input, entrypoint },
    });
    worker.once('message', (result: RunResult) => resolve(result));
    worker.once('error', () => resolve(failure));
    worker.once('exit', () => resolve(failure));
  });
}
