import type { Sandbox } from './docker-sandbox.ts';
import { performance } from 'node:perf_hooks';
import { projectRunnerRegistry } from './project-runners.ts';
import type { ProjectTestFramework } from './project-runners.ts';
import { cppClassBinding, javascriptClassBinding, languages } from '../domain.ts';
import type { ClassSignature, FunctionSignature, Language, ProjectTestCaseResult, RunResult } from '../domain.ts';

const OUTPUT_LIMIT = 64 * 1024;
const ARTIFACT_LIMIT = 1024 * 1024;
const COMPILE_TIMEOUT = 15_000;
const RUN_TIMEOUT = 3000;

export interface ProjectTestFile {
  path: string;
  source: string;
}

export type RunnerJob = (
  | { phase: 'project'; language: Language; framework: ProjectTestFramework; discovery: { directory: string; pattern: string }; files: ProjectTestFile[]; testId?: string }
  | { phase: 'compile'; language: 'cpp'; imageId: string; source: string }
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

export async function runJob(job: RunnerJob, sandbox: Sandbox): Promise<RunnerResult> {
  const { language, signature, classSignature } = job;
  const compiling = job.phase === 'compile';
  const project = job.phase === 'project';
  const config = project ? projectRunnerRegistry[job.framework] : undefined;
  const label = languages[language].label;
  const started = performance.now();
  const result = (status: RunResult['status'], stdout = '', stderr = '', message?: string): RunResult => ({
    status, stdout, stderr, message, durationMs: Math.round(performance.now() - started),
  });

  const classBinding = classSignature && language === 'javascript' ? javascriptClassBinding(classSignature.name) : undefined;
  const payload = compiling
    ? { ...job, artifactLimit: ARTIFACT_LIMIT, classBinding: classSignature && cppClassBinding(classSignature) }
    : { ...job, entrypoint: signature?.name, classBinding };
  const timeout = compiling ? COMPILE_TIMEOUT : config?.timeoutMs ?? RUN_TIMEOUT;
  const stdoutLimit = compiling ? 4 * Math.ceil(ARTIFACT_LIMIT / 3) : project ? OUTPUT_LIMIT : undefined;
  let input = JSON.stringify(payload) + '\n';
  if (job.phase === 'run' && job.language === 'javascript') {
    input = signature || classSignature ? 'structured\n' + input
      : 'stdio\n' + Buffer.from(job.source).toString('base64') + '\n' + Buffer.from(job.input).toString('base64') + '\n';
  }
  const ran = await sandbox.execute(job, input, timeout, stdoutLimit);
  const stdout = compiling || project ? '' : ran.stdout;
  if (ran.failure === 'timeout') {
    return result('timeout', stdout, ran.stderr, compiling ? 'Compilation exceeded 15 seconds.' : 'The run exceeded ' + timeout / 1000 + ' seconds.');
  }
  if (ran.failure === 'output_limit') {
    return result('output_limit', stdout, ran.stderr, compiling ? 'Compiler output or executable exceeded its limit.' : 'The run exceeded 64 KiB of output.');
  }
  if (project && (ran.code === 0 || ran.code === 1)) {
    const report = projectReport(ran.stdout);
    if (report) {
      const status = ran.code === 0 ? 'completed' : 'runtime_error';
      const message = report.message ?? (status === 'runtime_error' ? 'The project test command did not pass.' : undefined);
      return { ...result(status, '', ran.stderr, message), tests: report.tests };
    }
    if (ran.code === 0) return result('runner_error', '', ran.stderr, 'The project runner did not report test results.');
  }
  if (ran.code === 0) {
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
  const { code: exitCode, outOfMemory } = ran;
  if (compiling) {
    if (exitCode === 66) return result('output_limit', '', ran.stderr, 'The executable exceeded 1 MiB.');
    return result('compile_error', '', ran.stderr, outOfMemory
      ? 'Compilation exceeded its memory limit.'
      : 'C++ compilation failed.');
  }
  const message = outOfMemory ? 'The run exceeded its memory limit.'
    : project ? 'The project test command did not pass.' : label + ' exited with code ' + exitCode + '.';
  return result('runtime_error', ran.stdout, ran.stderr, message);
}
