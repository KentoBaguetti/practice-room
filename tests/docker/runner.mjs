// Opt-in integration suite. Build the runner images with npm run setup:runner first.
import assert from 'node:assert/strict';
import { channel } from 'node:diagnostics_channel';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { json } from 'node:stream/consumers';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createApp } from '../../src/server/app.ts';
import { createDockerEngine } from '../../src/server/docker-engine.ts';
import { dockerSocketPath } from '../../src/server/docker-socket.ts';
import { createJudge } from '../../src/server/judge.ts';
import { createRunner } from '../../src/server/runner.ts';

function setup(t) {
  const runner = createRunner();
  t.after(() => runner.close());
  return { ...runner, judge: createJudge(runner.runSolution, runner.compileCpp, runner.openBatch) };
}

test('Python cases start fresh after errors, output limits, timeouts and memory limits', async (t) => {
  const { judge } = setup(t);
  const source = `import os, time
assert not os.path.exists('/tmp/prior')
assert not os.path.exists('/var/run/docker.sock')
assert os.getuid() == 65534
open('/tmp/prior', 'w').close()
value = input()
if value == 'error': raise ValueError('test')
if value == 'flood': print('x' * 80000)
if value == 'slow': time.sleep(10)
if value == 'memory': bytearray(330 * 1024 * 1024)
print(value)`;
  const examples = ['a', 'b', 'error', 'c', 'flood', 'd', 'slow', 'e', 'memory', 'f'].map(input => ({ input, output: input }));
  const result = await judge.evaluateCases({ language: 'python', source, examples, stopOnFailure: false });
  assert.deepEqual(result.cases.map(c => c.verdict), [
    'accepted', 'accepted', 'runtime_error', 'accepted', 'output_limit', 'accepted', 'timeout', 'accepted',
    'runtime_error', 'accepted',
  ]);
  assert.equal(result.cases[4].result.stdout.length, 65536);
  assert.match(result.cases[8].result.message, /memory limit/);
});

test('JavaScript separates raw console writes from typed results and retains stdio bytes', async (t) => {
  const { runSolution, judge } = setup(t);
  const input = 'Ω\n\n';
  const stdio = await runSolution('javascript', 'process.stdout.write(require("fs").readFileSync(0))', input);
  assert.equal(stdio.stdout, input);
  const result = await judge.evaluateCases({
    language: 'javascript', source: 'function twice(x) { console.log(x); return x*2; }',
    signature: { name: 'twice', parameters: [{ name: 'x', type: 'int' }], returnType: 'int' },
    examples: [{ input: '[3]', output: '6' }, { input: '[5]', output: '9' }, { input: '[10]', output: '20' }],
    stopOnFailure: true,
  });
  assert.deepEqual(result.cases.map(c => c.verdict), ['accepted', 'wrong_answer']);
  assert.equal(result.cases[0].result.stderr, '3\n');
});

test('C++ caches successful builds and continues to report compiler diagnostics', async (t) => {
  const { judge, compileCpp } = setup(t);
  const source = '#include <iostream>\nint main(){int n;std::cin>>n;std::cout<<n+1;}';
  const result = await judge.evaluateCases({
    language: 'cpp', source, examples: [{ input: '7', output: '8' }, { input: '9', output: '10' }], stopOnFailure: true,
  });
  assert.deepEqual(result.cases.map(c => c.verdict), ['accepted', 'accepted']);
  assert.equal((await compileCpp(source)).durationMs, 0);
  const failed = await compileCpp('int main( {');
  assert.equal(failed.result.status, 'compile_error');
  assert.ok(failed.result.stderr.length > 0);
});

test('project discovery, reporting and targeted reruns work over the socket', async (t) => {
  const { runProject } = setup(t);
  const files = [{ path: 'tests/test_math.py', source: `import unittest
class Math(unittest.TestCase):
    def test_first(self): self.assertEqual(1, 1)
    def test_second(self): self.fail('test')` }];
  const result = await runProject(files);
  assert.equal(result.status, 'runtime_error');
  assert.deepEqual(result.tests.map(item => item.status), ['passed', 'failed']);
  const rerun = await runProject(files, result.tests[0].id);
  assert.equal(rerun.status, 'completed');
  assert.equal(rerun.tests.length, 1);
});

async function shutdownDuringRun(t, action, payload, { disconnect = false } = {}) {
  const docker = createDockerEngine(dockerSocketPath());
  t.after(() => docker.close());
  const list = () => docker.request('GET', '/v1.44/containers/json?all=1', 2500);
  // A single batch can restart the same container ID for multiple cases.
  const starts = [];
  const requests = channel('http.client.request.start');
  const recordStart = ({ request }) => {
    const match = request.path.match(/\/containers\/([a-f0-9]{64})\/start$/);
    if (match) starts.push(match[1]);
  };
  requests.subscribe(recordStart);
  t.after(() => requests.unsubscribe(recordStart));

  const root = mkdtempSync(join(tmpdir(), 'practice-shutdown-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const databasePath = join(root, 'practice.sqlite');
  const { app } = createApp({ databasePath, provider: null });
  const address = await app.listen({ host: '127.0.0.1', port: 0 });
  const req = request(address + '/api/problems/two-sum/' + action + '?language=python', {
    method: 'POST',
    headers: { host: '127.0.0.1:4174', origin: 'http://127.0.0.1:4174', 'content-type': 'application/json' },
  });
  if (disconnect) req.on('error', () => {});
  const response = disconnect ? undefined : once(req, 'response').then(async ([res]) => {
    assert.equal(res.statusCode, 200);
    return json(res);
  });
  async function shutdown() {
    try {
      req.end(JSON.stringify(payload));
      for (let i = 0; i < 100; i++) {
        await delay(20);
        if (starts.length && (await list()).some(c => c.Id === starts[0] && c.State === 'running')) break;
      }
      await delay(100); // Allow the interpreter to enter the sleeping solution.
      assert.equal(starts.length, 1);
      assert.ok((await list()).some(c => c.Id === starts[0] && c.State === 'running'));
    } finally {
      if (disconnect) req.destroy();
      await app.close();
    }
  }
  const [result] = await Promise.all([response, shutdown()]);
  assert.equal(starts.length, 1, 'no later case should start during shutdown');
  assert.equal((await list()).some(c => c.Id === starts[0]), false);
  return { result, databasePath };
}

test('closing the app after an HTTP disconnect removes the running sandbox', async (t) => {
  await shutdownDuringRun(t, 'run', { source: 'import time\ntime.sleep(4)', input: '[[1,2],3]' }, { disconnect: true });
});

test('shutdown interrupts a connected submission before the second case and saves the result', async (t) => {
  const source = `import time
def two_sum(nums, target):
    time.sleep(2.1)
    for i, x in enumerate(nums):
        for j in range(i + 1, len(nums)):
            if x + nums[j] == target:
                return [i, j]`;
  const { result, databasePath } = await shutdownDuringRun(t, 'submit', { source });
  assert.equal(result.status, 'runner_error');
  assert.equal(result.passed, 0);
  assert.ok(result.total > 1);
  const db = new DatabaseSync(databasePath, { readOnly: true });
  try {
    assert.equal(db.prepare('SELECT status FROM submissions WHERE id = ?').get(result.id).status, result.status);
  } finally {
    db.close();
  }
});
