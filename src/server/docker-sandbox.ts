import { randomUUID } from 'node:crypto';
import { languages } from '../domain.ts';
import type { Language, RunnerAvailability } from '../domain.ts';
import { PYTHON_UNITTEST } from '../codebase-domain.ts';
import { createDockerEngine, DockerHttpError } from './docker-engine.ts';
import { dockerSocketPath } from './docker-socket.ts';
import { projectRunnerRegistry } from './project-runners.ts';
import type { RunnerJob } from './docker-runner.ts';

const images: Record<Language, string> = {
  python: projectRunnerRegistry[PYTHON_UNITTEST].image,
  javascript: 'practice-room-javascript:0.7',
  cpp: 'practice-room-cpp:0.6',
};
const API = '/v1.44';
const HEALTH_TTL = 5000;
const containers = API + '/containers/';
type Engine = ReturnType<typeof createDockerEngine>;

function containerConfig(job: RunnerJob) {
  const project = job.phase === 'project' ? projectRunnerRegistry[job.framework] : undefined;
  const memory = (project?.memoryMiB ?? (job.phase === 'compile' ? 512 : 256)) * 1024 * 1024;
  const scratch = job.language === 'cpp' ? 'exec' : 'noexec';
  return {
    Image: project?.image ?? images[job.language],
    User: '65534:65534',
    OpenStdin: true, StdinOnce: true, AttachStdin: true, AttachStdout: true, AttachStderr: true,
    HostConfig: {
      NetworkMode: 'none', ReadonlyRootfs: true, CapDrop: ['ALL'], SecurityOpt: ['no-new-privileges:true'],
      PidsLimit: 32, NanoCpus: 1_000_000_000, Memory: memory, MemorySwap: memory, LogConfig: { Type: 'none' },
      Tmpfs: { '/tmp': 'rw,' + scratch + ',nosuid,nodev,size=16m,mode=1777' },
    },
  };
}

export function createSandboxPool(connect = () => createDockerEngine(dockerSocketPath()), now = Date.now) {
  let client: Engine | undefined;
  const engine = () => client ??= connect();
  const pending = new Set<Promise<void>>();
  const sessions = new Set<() => Promise<void>>();
  let closing = false;
  const readyUntil = new Map<Language, number>();
  let revision = 0;

  function invalidate() {
    revision++;
    readyUntil.clear();
  }

  async function runnerAvailability(language: Language): Promise<RunnerAvailability> {
    const ready = { ready: true, message: languages[language].label + ' runner ready' };
    if ((readyUntil.get(language) ?? 0) > now()) return ready;
    const version = revision;
    try {
      // Image inspection also checks daemon reachability. A 404 distinguishes a missing image.
      const image = await engine().request<{ Id: string }>('GET', API + '/images/' + images[language] + '/json', 2500);
      if (!image.Id) throw new Error('Missing image ID');
      if (version === revision) readyUntil.set(language, now() + HEALTH_TTL);
      return ready;
    } catch (error) {
      invalidate();
      return { ready: false, message: error instanceof DockerHttpError && error.statusCode === 404
        ? 'Run npm run setup:runner in the project, then check again.'
        : 'Start your Docker engine (for example, OrbStack), then check again.' };
    }
  }

  async function remove(path: string) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await engine().request('DELETE', path + '?force=1', 3000);
        return;
      } catch (error) {
        if (error instanceof DockerHttpError && error.statusCode === 404) return;
        invalidate();
        if (attempt) console.warn('Could not remove Docker sandbox', path);
      }
    }
  }

  function sandbox() {
    let path: string | undefined;
    let running: Promise<unknown> | undefined;
    let interrupt: (() => void) | undefined;

    async function shutdown() {
      // Cancel the attachment, keeping the HTTP client alive for force removal.
      interrupt?.();
      // The caller handles execution failures. Wait for its cleanup either way.
      await running?.catch(() => {});
      close();
    }

    // Completed jobs are stopped already. Only the deletion of an exited
    // container can safely overlap the next execution.
    function close() {
      sessions.delete(shutdown);
      if (!path) return;
      const cleanup = remove(path);
      path = undefined;
      pending.add(cleanup);
      void cleanup.then(() => pending.delete(cleanup));
    }

    async function execute(...args: Parameters<typeof run>) {
      if (closing || running) throw new Error('Sandbox unavailable');
      sessions.add(shutdown);
      const task = run(...args);
      running = task;
      try {
        return await task;
      } finally {
        running = undefined;
      }
    }

    async function run(job: RunnerJob, input: string, timeout: number, stdoutLimit?: number) {
      const docker = engine();
      if (!path) {
        // Backpressure if the daemon is slow to remove old containers.
        if (pending.size >= 4) await Promise.race(pending);
        if (closing) throw new Error('Runner closing');
        const name = 'practice-room-' + randomUUID();
        try {
          const { Id } = await docker.request<{ Id: string }>('POST', containers + 'create?name=' + name, 6000, containerConfig(job));
          if (!/^[0-9a-f]{64}$/.test(Id)) throw new Error('Invalid Docker container ID');
          path = containers + Id;
        } catch (error) {
          // A lost response can leave an unstarted container. Never remove a
          // pre-existing container when the daemon explicitly rejected creation.
          if (!(error instanceof DockerHttpError)) {
            path = containers + name;
            close();
          }
          throw error;
        }
      }
      // Re-start the stopped container for each case. Docker gives each start
      // a fresh process namespace and tmpfs. Never expose later cases to it.
      const target = path;
      let stopped = false;
      try {
        if (closing) throw new Error('Runner closing');
        const stream = await docker.attach(target + '/attach?stream=1&stdin=1&stdout=1&stderr=1', timeout);
        try {
          if (closing) throw new Error('Runner closing');
          interrupt = () => stream.destroy();
          await docker.request('POST', target + '/start', timeout);
          if (closing) throw new Error('Runner closing');
          const output = await stream.exchange(input, stdoutLimit);
          if (output.failure) return { ...output, code: null, outOfMemory: false };
          const { StatusCode: code } = await docker.request<{ StatusCode: number }>('POST', target + '/wait', 2000);
          if (!Number.isInteger(code)) throw new Error('Docker did not report an exit code');
          stopped = true;
          let outOfMemory = false;
          if (code !== 0) {
            const { State } = await docker.request<{ State: { OOMKilled: boolean } }>('GET', target + '/json', 2000);
            outOfMemory = State.OOMKilled;
            if (outOfMemory) close();
          }
          return { ...output, code, outOfMemory };
        } finally {
          interrupt = undefined;
          stream.destroy();
        }
      } finally {
        if (!stopped) {
          path = undefined;
          await remove(target);
        }
      }
    }

    return { execute, close };
  }

  async function close() {
    closing = true;
    await Promise.all(Array.from(sessions, shutdown => shutdown()));
    await Promise.all(pending);
    client?.close();
  }
  return { runnerAvailability, sandbox, invalidate, close };
}

export type Sandbox = ReturnType<ReturnType<typeof createSandboxPool>['sandbox']>;
