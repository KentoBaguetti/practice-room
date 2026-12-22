import { PYTHON_UNITTEST } from '../codebase-domain.ts';
import { cachedCompiler } from './compile-cache.ts';
import { runJob } from './docker-runner.ts';
import { createSandboxPool, SandboxCleanupError } from './docker-sandbox.ts';
import { projectJob } from './project-runners.ts';
import type { ProjectTestFramework } from './project-runners.ts';
import type { ClassSignature, FunctionSignature, Language, RunResult, RunStatus } from '../domain.ts';
import type { ProjectTestFile, RunnerJob, RunnerResult } from './docker-runner.ts';
import type { Sandbox } from './docker-sandbox.ts';

export interface RunOptions {
  classSignature?: ClassSignature;
  signature?: FunctionSignature;
  executable?: string;
}

type Compilation =
  | { ok: true; executable: string; stderr: string; durationMs: number }
  | { ok: false; result: RunResult & { status: Exclude<RunStatus, 'completed'> } };

export type CompileCpp = (source: string, signature?: FunctionSignature, classSignature?: ClassSignature) => Promise<Compilation>;
export type RunSolution = (language: Language, source: string, input: string, options?: RunOptions) => Promise<RunResult>;
export type RunProject = (files: ProjectTestFile[], testId?: string, framework?: ProjectTestFramework) => Promise<RunResult>;

export function createRunner(pool = createSandboxPool()) {
  async function execute(job: RunnerJob, batch?: Sandbox): Promise<RunnerResult> {
    const sandbox = batch ?? pool.sandbox();
    let result: RunnerResult;
    try {
      result = await runJob(job, sandbox);
    } catch (error) {
      const message = error instanceof SandboxCleanupError ? error.message : 'The solution runner failed. Check Docker and the runner image.';
      result = { status: 'runner_error', stdout: '', stderr: '', durationMs: 0, message };
    }
    if (result.status === 'runner_error') {
      pool.invalidate();
      compile.clear();
    }
    if (!batch || result.status === 'runner_error') sandbox.close();
    return result;
  }

  const runProject: RunProject = (files, testId, framework = PYTHON_UNITTEST) =>
    execute(projectJob(framework, files, testId));

  const compile = cachedCompiler(async (imageId, source, signature, classSignature) => {
    const { executable, ...result } = await execute({ phase: 'compile', language: 'cpp', imageId, source, signature, classSignature });
    if (result.status !== 'completed') return { ok: false, result: { ...result, status: result.status } };
    if (!executable) {
      return { ok: false, result: { ...result, status: 'runner_error', message: 'The compiler did not produce an executable.' } };
    }
    return { ok: true, executable, stderr: result.stderr, durationMs: result.durationMs };
  });

  const compileCpp: CompileCpp = async (...args) => {
    // A tag can be rebuilt between health checks. Pin the actual compilation
    // to the immutable image used for this lookup, even if the tag moves again.
    let imageId: string;
    try {
      imageId = await pool.imageId('cpp');
    } catch {
      pool.invalidate();
      compile.clear();
      return { ok: false, result: {
        status: 'runner_error', stdout: '', stderr: '', durationMs: 0,
        message: 'Could not inspect the C++ compiler image. Check Docker and the runner image.',
      } };
    }
    return compile(imageId, ...args);
  };

  function solution(batch?: Sandbox): RunSolution {
    return async (language, source, input, options = {}) => {
      const { signature, classSignature, executable } = options;
      if (language !== 'cpp') return execute({ phase: 'run', language, source, input, signature, classSignature }, batch);
      if (executable) return execute({ phase: 'run', language, executable, input, signature, classSignature }, batch);

      const compilation = await compileCpp(source, signature, classSignature);
      if (!compilation.ok) return compilation.result;
      const result = await execute({ phase: 'run', language, executable: compilation.executable, input, signature, classSignature }, batch);
      return {
        ...result,
        stderr: compilation.stderr + result.stderr,
        durationMs: compilation.durationMs + result.durationMs,
      };
    };
  }

  function openBatch() {
    const sandbox = pool.sandbox();
    return { run: solution(sandbox), close: sandbox.close };
  }

  return { runProject, compileCpp, runSolution: solution(), openBatch, runnerAvailability: pool.runnerAvailability, close: pool.close };
}
