import { Worker } from 'node:worker_threads';
import type { RunResult } from '../domain.ts';

export { runnerAvailability } from './runner-worker.ts';

export function runPython(source: string, input: string): Promise<RunResult> {
  return new Promise((resolve) => {
    const failure: RunResult = {
      status: 'runner_error', stdout: '', stderr: '', durationMs: 0, message: 'The Python worker exited unexpectedly.',
    };
    const worker = new Worker(new URL('./runner-worker.ts', import.meta.url), {
      workerData: { source, input },
    });
    worker.once('message', (result: RunResult) => resolve(result));
    worker.once('error', () => resolve(failure));
    worker.once('exit', () => resolve(failure));
  });
}
