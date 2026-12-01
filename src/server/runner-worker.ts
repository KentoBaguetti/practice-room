import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { parentPort, workerData } from 'node:worker_threads';
import { languages } from '../domain.ts';
import type { Language, RunResult, RunnerAvailability } from '../domain.ts';

const images: Record<Language, string> = {
  python: 'practice-room-python:0.2',
  javascript: 'practice-room-javascript:0.2',
};
const OUTPUT_LIMIT = 64 * 1024;

interface DockerResult {
  code: number | null;
  stdout: string;
  stderr: string;
  failure?: 'timeout' | 'output_limit' | 'spawn_error';
}

function docker(args: string[], timeout: number, input?: string): Promise<DockerResult> {
  return new Promise((resolve) => {
    const child = spawn('docker', args, { stdio: ['pipe', 'pipe', 'pipe'] });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let remaining = OUTPUT_LIMIT;
    let failure: DockerResult['failure'];
    const timer = setTimeout(() => {
      failure ??= 'timeout';
      child.kill('SIGKILL');
    }, timeout);
    const collect = (chunks: Buffer[], chunk: Buffer) => {
      const kept = chunk.subarray(0, remaining);
      remaining -= kept.byteLength;
      if (kept.byteLength) chunks.push(kept);
      if (kept.byteLength < chunk.byteLength) {
        failure ??= 'output_limit';
        child.kill('SIGKILL');
      }
    };

    child.stdout.on('data', (chunk: Buffer) => collect(stdout, chunk));
    child.stderr.on('data', (chunk: Buffer) => collect(stderr, chunk));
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

interface Job { language: Language; source: string; input: string; entrypoint?: string }

async function runSolution({ language, source, input, entrypoint }: Job): Promise<RunResult> {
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
      '--cpus', '1', '--memory', '256m', '--memory-swap', '256m', '--log-driver', 'none',
      '--tmpfs', '/tmp:rw,noexec,nosuid,nodev,size=16m,mode=1777',
      images[language],
    ], 6000);
    if (created.code !== 0 || created.failure) {
      return result('runner_error', '', '', 'The Docker sandbox could not be created. Check that Docker and the ' + label + ' image are ready.');
    }

    const ran = await docker(['start', '--attach', '--interactive', name], 3000, JSON.stringify({ source, input, entrypoint }) + '\n');
    if (ran.failure === 'timeout') return result('timeout', ran.stdout, ran.stderr, 'The run exceeded 3 seconds.');
    if (ran.failure === 'output_limit') return result('output_limit', ran.stdout, ran.stderr, 'The run exceeded 64 KiB of output.');
    if (ran.code === 0 && !ran.failure) {
      if (!entrypoint) return result('completed', ran.stdout, ran.stderr);
      try {
        const returnValue: unknown = JSON.parse(ran.stdout);
        return { ...result('completed', '', ran.stderr), returnValue };
      } catch {
        return result('runtime_error', '', ran.stderr, 'The function did not produce a valid JSON return value.');
      }
    }

    const state = await docker(['inspect', '--format', '{{.State.Status}} {{.State.ExitCode}} {{.State.OOMKilled}}', name], 2000);
    const [, exitCode, outOfMemory] = state.stdout.trim().split(' ');
    if (state.code === 0 && state.stdout.startsWith('exited ')) {
      const message = outOfMemory === 'true' ? 'The run exceeded its memory limit.' : label + ' exited with code ' + exitCode + '.';
      return result('runtime_error', ran.stdout, ran.stderr, message);
    }
    return result('runner_error', '', '', 'Docker could not start the ' + label + ' sandbox.');
  } finally {
    await docker(['rm', '--force', name], 3000);
  }
}

if (parentPort) {
  const port = parentPort;
  runSolution(workerData as Job).then(
    (result) => port.postMessage(result),
    () => port.postMessage({ status: 'runner_error', stdout: '', stderr: '', durationMs: 0, message: 'The solution runner failed.' }),
  );
}
