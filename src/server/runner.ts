import { runJob } from './docker-runner.ts';
import { PYTHON_UNITTEST } from '../codebase-domain.ts';
import { projectJob } from './project-runners.ts';
import type { ProjectTestFramework } from './project-runners.ts';
import type { ClassSignature, FunctionSignature, Language, RunResult, RunStatus } from '../domain.ts';
import type { ProjectTestFile, RunnerJob, RunnerResult } from './docker-runner.ts';

export { runnerAvailability } from './docker-runner.ts';

export interface RunOptions {
  classSignature?: ClassSignature;
  signature?: FunctionSignature;
  executable?: string;
}

type Compilation =
  | { ok: true; executable: string; stderr: string; durationMs: number }
  | { ok: false; result: RunResult & { status: Exclude<RunStatus, 'completed'> } };

async function runSandbox(job: RunnerJob): Promise<RunnerResult> {
  try {
    return await runJob(job);
  } catch {
    return { status: 'runner_error', stdout: '', stderr: '', durationMs: 0, message: 'The solution runner failed.' };
  }
}

export function runProject(files: ProjectTestFile[], testId?: string, framework: ProjectTestFramework = PYTHON_UNITTEST): Promise<RunResult> {
  return runSandbox(projectJob(framework, files, testId));
}

export async function compileCpp(source: string, signature?: FunctionSignature, classSignature?: ClassSignature): Promise<Compilation> {
  const { executable, ...result } = await runSandbox({ phase: 'compile', language: 'cpp', source, signature, classSignature });
  if (result.status !== 'completed') return { ok: false, result: { ...result, status: result.status } };
  if (!executable) {
    return { ok: false, result: { ...result, status: 'runner_error', message: 'The compiler did not produce an executable.' } };
  }
  return { ok: true, executable, stderr: result.stderr, durationMs: result.durationMs };
}

export async function runSolution(language: Language, source: string, input: string, options: RunOptions = {}): Promise<RunResult> {
  const { signature, classSignature, executable } = options;
  if (language !== 'cpp') return runSandbox({ phase: 'run', language, source, input, signature, classSignature });
  if (executable) return runSandbox({ phase: 'run', language, executable, input, signature, classSignature });

  const compilation = await compileCpp(source, signature, classSignature);
  if (!compilation.ok) return compilation.result;
  const result = await runSandbox({ phase: 'run', language, executable: compilation.executable, input, signature, classSignature });
  return {
    ...result,
    stderr: compilation.stderr + result.stderr,
    durationMs: compilation.durationMs + result.durationMs,
  };
}
