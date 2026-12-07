import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { PYTHON_UNITTEST } from '../codebase-domain.ts';
import { projectRunnerRegistry } from './project-runners.ts';
import type { ProjectTestFramework } from './project-runners.ts';
import { cppClassBinding, javascriptClassBinding, languages } from '../domain.ts';
import type { ClassSignature, FunctionSignature, Language, ProjectTestCaseResult, RunResult, RunnerAvailability } from '../domain.ts';

const images: Record<Language, string> = {
  python: projectRunnerRegistry[PYTHON_UNITTEST].image,
  javascript: 'practice-room-javascript:0.6',
  cpp: 'practice-room-cpp:0.6',
};
const OUTPUT_LIMIT = 64 * 1024;
const ARTIFACT_LIMIT = 1024 * 1024;
const COMPILE_TIMEOUT = 15_000;
const RUN_TIMEOUT = 3000;

export interface ProjectTestFile {
  path: string;
  source: string;
}

interface DockerResult {
  code: number | null;
  stdout: string;
  stderr: string;
  failure?: 'timeout' | 'output_limit' | 'spawn_error';
}

function docker(args: string[], timeout: number, input?: string, stdoutLimit?: number): Promise<DockerResult> {
  return new Promise((resolve) => {
    const child = spawn('docker', args, { stdio: ['pipe', 'pipe', 'pipe'] });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    const output = { remaining: OUTPUT_LIMIT };
    const stdoutBudget = stdoutLimit === undefined ? output : { remaining: stdoutLimit };
    let failure: DockerResult['failure'];
    const timer = setTimeout(() => {
      failure ??= 'timeout';
      child.kill('SIGKILL');
    }, timeout);
    const collect = (chunks: Buffer[], chunk: Buffer, budget: { remaining: number }) => {
      const kept = chunk.subarray(0, budget.remaining);
      budget.remaining -= kept.byteLength;
      if (kept.byteLength) chunks.push(kept);
      if (kept.byteLength < chunk.byteLength) {
        failure ??= 'output_limit';
        child.kill('SIGKILL');
      }
    };

    child.stdout.on('data', (chunk: Buffer) => collect(stdout, chunk, stdoutBudget));
    child.stderr.on('data', (chunk: Buffer) => collect(stderr, chunk, output));
    child.stdin.on('error', () => { /* The daemon can exit before accepting input. */ });
    child.on('error', () => { failure ??= 'spawn_error'; });
    child.once('close', (code) => {
      clearTimeout(timer);
      resolve({
        code, failure,
        stdout: Buffer.concat(stdout).toString('utf8'),
        stderr: Buffer.concat(stderr).toString('utf8'),
      });
    });
    child.stdin.end(input);
  });
}

export async function runnerAvailability(language: Language): Promise<RunnerAvailability> {
  const engine = await docker(['version', '--format', '{{.Server.Version}}'], 2500);
  if (engine.code !== 0 || engine.failure) {
    return { ready: false, message: 'Start your Docker engine (for example, OrbStack), then check again.' };
  }
  const image = await docker(['image', 'inspect', '--format', '{{.Id}}', images[language]], 2500);
  return image.code === 0 && !image.failure
    ? { ready: true, message: languages[language].label + ' runner ready' }
    : { ready: false, message: 'Run npm run setup:runner in the project, then check again.' };
}

export type RunnerJob = (
  | { phase: 'project'; language: Language; framework: ProjectTestFramework; discovery: { directory: string; pattern: string }; files: ProjectTestFile[]; testId?: string }
  | { phase: 'compile'; language: 'cpp'; source: string }
  | { phase: 'run'; language: 'cpp'; executable: string; input: string }
  | { phase: 'run'; language: Exclude<Language, 'cpp'>; source: string; input: string }
) & { signature?: FunctionSignature; classSignature?: ClassSignature };

export interface RunnerResult extends RunResult {
  executable?: string;
}

function projectReport(output: string): { tests: ProjectTestCaseResult[]; message?: string } | undefined {
  try {
    const { tests, message } = JSON.parse(output);
    if (!Array.isArray(tests) || (message !== undefined && typeof message !== 'string') ||
      tests.some((test) => !test || typeof test.id !== 'string' ||
        !['passed', 'failed', 'error', 'skipped'].includes(test.status) ||
        (test.details !== undefined && typeof test.details !== 'string') ||
        (test.rerunnable !== undefined && test.rerunnable !== false))) return;
    return { tests, message };
  } catch {
    return;
  }
}

export async function runJob(job: RunnerJob): Promise<RunnerResult> {
  const { language, signature, classSignature } = job;
  const compiling = job.phase === 'compile';
  const project = job.phase === 'project';
  const config = project ? projectRunnerRegistry[job.framework] : undefined;
  const memory = config?.memory ?? (compiling ? '512m' : '256m');
  const scratch = language === 'cpp' ? 'exec,nosuid,nodev,size=16m' : 'noexec,nosuid,nodev,size=16m';
  const label = languages[language].label;
  const name = 'practice-room-' + randomUUID();
  const started = performance.now();
  const result = (status: RunResult['status'], stdout = '', stderr = '', message?: string): RunResult => ({
    status, stdout, stderr, message, durationMs: Math.round(performance.now() - started),
  });

  try {
    const created = await docker([
      'create', '--name', name, '--interactive', '--attach', 'stdin', '--attach', 'stdout', '--attach', 'stderr',
      '--pull', 'never', '--network', 'none', '--read-only', '--user', '65534:65534',
      '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true', '--pids-limit', '32',
      '--cpus', '1', '--memory', memory, '--memory-swap', memory, '--log-driver', 'none',
      '--tmpfs', '/tmp:rw,' + scratch + ',mode=1777',
      config?.image ?? images[language],
    ], 6000);
    if (created.code !== 0 || created.failure) {
      return result('runner_error', '', '', 'The Docker sandbox could not be created. Check that Docker and the ' + label + ' image are ready.');
    }

    const classBinding = classSignature && language === 'javascript' ? javascriptClassBinding(classSignature.name) : undefined;
    const payload = compiling
      ? { ...job, artifactLimit: ARTIFACT_LIMIT, classBinding: classSignature && cppClassBinding(classSignature) }
      : { ...job, entrypoint: signature?.name, classBinding };
    const timeout = compiling ? COMPILE_TIMEOUT : config?.timeoutMs ?? RUN_TIMEOUT;
    const stdoutLimit = compiling ? 4 * Math.ceil(ARTIFACT_LIMIT / 3) : project ? OUTPUT_LIMIT : undefined;
    const ran = await docker(['start', '--attach', '--interactive', name], timeout, JSON.stringify(payload) + '\n', stdoutLimit);
    const stdout = compiling || project ? '' : ran.stdout;
    if (ran.failure === 'timeout') {
      return result('timeout', stdout, ran.stderr, compiling ? 'Compilation exceeded 15 seconds.' : 'The run exceeded ' + timeout / 1000 + ' seconds.');
    }
    if (ran.failure === 'output_limit') {
      return result('output_limit', stdout, ran.stderr, compiling ? 'Compiler output or executable exceeded its limit.' : 'The run exceeded 64 KiB of output.');
    }
    if (project && !ran.failure && (ran.code === 0 || ran.code === 1)) {
      const report = projectReport(ran.stdout);
      if (report) {
        const status = ran.code === 0 ? 'completed' : 'runtime_error';
        const message = report.message ?? (status === 'runtime_error' ? 'The project test command did not pass.' : undefined);
        return { ...result(status, '', ran.stderr, message), tests: report.tests };
      }
      if (ran.code === 0) return result('runner_error', '', ran.stderr, 'The project runner did not report test results.');
    }
    if (ran.code === 0 && !ran.failure) {
      if (compiling) return { ...result('completed', '', ran.stderr), executable: ran.stdout };
      if (!signature && !classSignature) return result('completed', ran.stdout, ran.stderr);
      try {
        if (classSignature) {
          const { outputs, failedStep } = JSON.parse(ran.stdout);
          if (!Array.isArray(outputs)) throw new TypeError('Expected class call outputs');
          const outcome = failedStep === undefined
            ? result('completed', '', ran.stderr)
            : result('runtime_error', '', ran.stderr, failedStep === 0 ? 'The constructor failed.' : 'Call ' + failedStep + ' failed.');
          return { ...outcome, returnValue: outputs, failedStep };
        }
        const returnValue: unknown = JSON.parse(ran.stdout);
        return { ...result('completed', '', ran.stderr), returnValue };
      } catch {
        return result('runtime_error', '', ran.stderr, classSignature ? 'The class did not produce valid call results.' : 'The function did not produce a valid JSON return value.');
      }
    }

    const state = await docker(['inspect', '--format', '{{.State.Status}} {{.State.ExitCode}} {{.State.OOMKilled}}', name], 2000);
    const [, exitCode, outOfMemory] = state.stdout.trim().split(' ');
    if (state.code === 0 && state.stdout.startsWith('exited ')) {
      if (compiling) {
        if (exitCode === '66') return result('output_limit', '', ran.stderr, 'The executable exceeded 1 MiB.');
        return result('compile_error', '', ran.stderr, outOfMemory === 'true'
          ? 'Compilation exceeded its memory limit.'
          : 'C++ compilation failed.');
      }
      const message = outOfMemory === 'true' ? 'The run exceeded its memory limit.'
        : project ? 'The project test command did not pass.' : label + ' exited with code ' + exitCode + '.';
      return result('runtime_error', ran.stdout, ran.stderr, message);
    }
    return result('runner_error', '', '', 'Docker could not start the ' + label + ' sandbox.');
  } finally {
    await docker(['rm', '--force', name], 3000);
  }
}
