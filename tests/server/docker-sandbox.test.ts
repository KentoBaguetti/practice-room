import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DockerHttpError } from '../../src/server/docker-engine.ts';
import { createSandboxPool } from '../../src/server/docker-sandbox.ts';
import { createRunner } from '../../src/server/runner.ts';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

function fixture() {
  const calls: string[] = [];
  const configs: unknown[] = [];
  let clock = 10;
  const state = {
    deleteError: 0, running: true,
    imageId: 'test-image', missing: false, offline: false, lostCreate: false, oom: false, closed: false,
    failure: undefined as 'timeout' | 'output_limit' | undefined,
    creating: Promise.resolve(), exchanging: Promise.resolve(), removing: Promise.resolve(),
  };
  const pool = createSandboxPool(() => ({
    async request<T>(method: string, path: string, _timeout: number, body?: unknown): Promise<T> {
      calls.push(method + ' ' + path);
      if (state.offline && method !== 'DELETE') throw new Error('daemon stopped');
      if (path.includes('/images/')) {
        if (state.missing) throw new DockerHttpError(404);
        return { Id: state.imageId } as T;
      }
      if (path.includes('/create?')) {
        configs.push(body);
        await state.creating;
        if (state.lostCreate) throw new Error('connection closed');
        return { Id: String(configs.length).padStart(64, '0') } as T;
      }
      if (path.endsWith('/wait')) return { StatusCode: state.oom ? 137 : 0 } as T;
      if (path.endsWith('/json')) return { State: { Running: state.running, OOMKilled: state.oom } } as T;
      if (method === 'DELETE') {
        await state.removing;
        if (state.deleteError) throw new DockerHttpError(state.deleteError);
      }
      return undefined as T;
    },
    async attach(path) {
      calls.push('ATTACH ' + path);
      return {
        async exchange() { await state.exchanging; return { stdout: 'ok', stderr: '', failure: state.failure }; },
        destroy() {},
      };
    },
    close() { state.closed = true; },
  }), () => clock);
  const runner = createRunner(pool);
  return { runner, configs, calls, state, advance: (ms: number) => clock += ms };
}

test('health uses a per-image five-second success cache, drops hits on failure and retries immediately', async (t) => {
  const { runner, calls, state, advance } = fixture();
  t.after(runner.close);
  const health = runner.runnerAvailability;
  assert.equal((await health('python')).ready, true);
  advance(4999);
  assert.equal((await health('python')).ready, true);
  assert.equal(calls.length, 1);
  assert.equal((await health('cpp')).ready, true);
  assert.equal(calls.length, 2);
  advance(1);
  state.missing = true;
  assert.match((await health('python')).message, /setup:runner/);
  state.missing = false;
  assert.equal((await health('python')).ready, true);
  state.offline = true;
  assert.equal((await runner.runSolution('python', '', '')).status, 'runner_error');
  assert.match((await health('python')).message, /Start your Docker/);
  state.offline = false;
  assert.equal((await health('python')).ready, true);
});

test('batches reuse a hardened container only after exit, and shutdown drains background removal', async () => {
  const { runner, state, configs, calls } = fixture();
  const deletion = deferred();
  state.removing = deletion.promise;
  const batch = runner.openBatch();
  for (const input of ['first', 'second']) {
    assert.equal((await batch.run('python', '', input)).status, 'completed');
  }
  batch.close();
  assert.equal(configs.length, 1);
  assert.deepEqual(configs[0], {
    Image: 'practice-room-python:0.10', User: '65534:65534',
    OpenStdin: true, StdinOnce: true, AttachStdin: true, AttachStdout: true, AttachStderr: true,
    HostConfig: {
      NetworkMode: 'none', ReadonlyRootfs: true, CapDrop: ['ALL'], SecurityOpt: ['no-new-privileges:true'],
      PidsLimit: 32, NanoCpus: 1_000_000_000, Memory: 268435456, MemorySwap: 268435456,
      LogConfig: { Type: 'none' }, Tmpfs: { '/tmp': 'rw,noexec,nosuid,nodev,size=16m,mode=1777' },
    },
  });
  assert.deepEqual(calls.map(c => c.split('?')[0].split('/').at(-1)),
    ['create', 'attach', 'start', 'wait', 'attach', 'start', 'wait', '1'.padStart(64, '0')]);
  assert.match(calls.at(-1)!, /^DELETE .*\?force=1$/);
  const closing = runner.close();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(state.closed, false);
  deletion.resolve();
  await closing;
  assert.equal(state.closed, true);
});

test('timeouts block the next job until removal, and OOM and output failures retire their containers', async () => {
  const { runner, state, configs } = fixture();
  const batch = runner.openBatch();
  const deletion = deferred();
  state.removing = deletion.promise;
  state.failure = 'timeout';
  let returned = false;
  const timed = batch.run('python', '', '').then(result => { returned = true; return result; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(returned, false);
  deletion.resolve();
  assert.equal((await timed).status, 'timeout');
  state.failure = 'output_limit';
  assert.equal((await batch.run('python', '', '')).status, 'output_limit');
  state.failure = undefined;
  state.oom = true;
  assert.match((await batch.run('python', '', '')).message!, /memory limit/);
  state.oom = false;
  assert.equal((await batch.run('python', '', '')).status, 'completed');
  assert.equal(configs.length, 4);
  batch.close();
  await runner.close();
});

test('cleanup uses the unique name after a lost creation response and invalidates C++ artifacts', async () => {
  const { runner, state, calls, configs } = fixture();
  await runner.compileCpp('source');
  await runner.compileCpp('source');
  state.lostCreate = true;
  assert.equal((await runner.runSolution('javascript', '', '')).status, 'runner_error');
  const name = calls.findLast(call => call.includes('create?name='))!.split('name=')[1];
  assert.ok(calls.some(call => call.startsWith('DELETE ') && call.endsWith('/' + name + '?force=1')));
  state.lostCreate = false;
  await runner.compileCpp('source');
  assert.equal(configs.length, 3);
  await runner.close();
});

test('shutdown awaits create, skips starting the new container and drains its removal', async () => {
  const { runner, state, calls } = fixture();
  const creating = deferred();
  const deleting = deferred();
  state.creating = creating.promise;
  state.removing = deleting.promise;
  const job = runner.runSolution('python', '', '');
  const closing = runner.close();
  creating.resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls.map(call => call.split(' ')[0]), ['POST', 'DELETE']);
  assert.equal(state.closed, false);
  deleting.resolve();
  await closing;
  assert.equal(state.closed, true);
  assert.equal((await job).status, 'runner_error');
  assert.equal((await runner.runSolution('python', '', '')).status, 'runner_error');
  assert.equal(calls.length, 2);
});

test('shutdown drains active and between-case batch sessions before closing Docker', async () => {
  const { runner, state, calls } = fixture();
  const batch = runner.openBatch();
  await batch.run('python', '', '');
  const exchanging = deferred();
  state.exchanging = exchanging.promise;
  const job = runner.runSolution('python', '', '');
  await new Promise(resolve => setImmediate(resolve));
  const closing = runner.close();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(state.closed, false);
  exchanging.resolve();
  await job;
  await closing;
  assert.equal(state.closed, true);
  batch.close();
  assert.equal(calls.filter(call => call.startsWith('DELETE')).length, 2);
});

test('failed removal blocks the batch and later jobs until Docker confirms exit', async (t) => {
  const warnings = t.mock.method(console, 'warn', () => {});
  const { runner, state, calls, configs } = fixture();
  t.after(runner.close);
  const batch = runner.openBatch();
  state.failure = 'timeout';
  state.deleteError = 500;
  const first = await batch.run('python', '', '');
  assert.equal(first.status, 'runner_error');
  assert.match(first.message!, /previous sandbox stopped/);
  assert.equal(warnings.mock.callCount(), 1);
  assert.equal(calls.filter(c => c.startsWith('DELETE')).length, 2);
  state.failure = undefined;
  assert.equal((await batch.run('python', '', '')).status, 'runner_error');
  assert.equal(calls.filter(c => c.startsWith('DELETE')).length, 2);
  batch.close();
  assert.equal((await runner.runnerAvailability('python')).ready, false);
  assert.equal((await runner.runSolution('javascript', '', '')).status, 'runner_error');
  assert.equal(configs.length, 1);
  assert.equal(calls.filter(c => c.endsWith('/start')).length, 1);

  state.running = false;
  assert.equal((await runner.runSolution('javascript', '', '')).status, 'completed');
  assert.equal(configs.length, 2);
});

test('an unavailable inspection keeps the runner blocked until removal returns 404', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const { runner, state, configs } = fixture();
  t.after(runner.close);
  state.failure = 'output_limit';
  state.deleteError = 503;
  const deleting = deferred();
  state.removing = deleting.promise;
  const result = runner.runSolution('python', '', '');
  await new Promise(resolve => setImmediate(resolve));
  state.offline = true;
  deleting.resolve();
  assert.equal((await result).status, 'runner_error');
  assert.equal((await runner.runSolution('python', '', '')).status, 'runner_error');
  assert.equal(configs.length, 1);
  state.offline = false;
  state.failure = undefined;
  state.deleteError = 404;
  assert.equal((await runner.runnerAvailability('python')).ready, true);
  assert.equal((await runner.runSolution('python', '', '')).status, 'completed');
  assert.equal(configs.length, 2);
});

test('shutdown makes a final removal attempt and reports any still-running sandbox', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const { runner, state, calls } = fixture();
  state.failure = 'timeout';
  state.deleteError = 500;
  await runner.runSolution('python', '', '');
  await assert.rejects(runner.close(), /previous sandbox stopped/);
  assert.equal(calls.filter(c => c.startsWith('DELETE')).length, 4);
  assert.equal(state.closed, true);
});

test('C++ builds follow the compiler image ID across health checks and rapid rebuilds', async (t) => {
  const { runner, state, configs, advance } = fixture();
  t.after(runner.close);
  const compile = () => runner.compileCpp('same source');
  assert.equal((await runner.runnerAvailability('cpp')).ready, true);
  await compile();
  await compile();
  assert.equal(configs.length, 1);
  state.imageId = 'rebuilt';
  advance(5001);
  assert.equal((await runner.runnerAvailability('cpp')).ready, true);
  await compile();
  await compile();
  assert.equal(configs.length, 2);
  state.imageId = 'rebuilt-again';
  await compile();
  assert.deepEqual(configs.map(config => (config as { Image: string }).Image), ['test-image', 'rebuilt', 'rebuilt-again']);
  state.missing = true;
  const failed = await compile();
  assert.ok(!failed.ok);
  assert.equal(failed.result.status, 'runner_error');
  assert.equal(configs.length, 3);
  state.missing = false;
  assert.ok((await compile()).ok);
  assert.equal(configs.length, 4);
});
