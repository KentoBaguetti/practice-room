import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Language, RunResult } from '../../src/domain.ts';
import { createApp } from '../../src/server/app.ts';

const host = '127.0.0.1:4174';
const localHeaders = { host, origin: 'http://' + host };
const id = '/api/problems/pair-sum';
const completed = (stdout: string): RunResult => ({ status: 'completed', stdout, stderr: '', durationMs: 15 });

test('shows examples, accepts correct solutions, and persists drafts and submissions after restart', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'practice-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const databasePath = join(dir, 'practice.sqlite');
  const run = async (_language: Language, _source: string, input: string) => {
    const [numbers, target] = JSON.parse(input) as [number[], number];
    for (const [index, value] of numbers.entries()) {
      const next = numbers.indexOf(target - value, index + 1);
      if (next >= 0) return { ...completed(''), returnValue: [index, next] };
    }
    return { ...completed(''), returnValue: [] };
  };
  const { app } = createApp({ databasePath, run });
  try {
    const detail = await app.inject({ url: id, headers: { host } });
    assert.equal(detail.statusCode, 200);
    assert.equal(detail.json().problem.examples.length, 2);
    assert.equal(detail.json().problem.hidden, undefined);

    const payload = { source: 'print("test")' };
    const saved = await app.inject({ method: 'PUT', url: id + '/draft', headers: localHeaders, payload });
    assert.equal(saved.statusCode, 200);
    const submitted = await app.inject({ method: 'POST', url: id + '/submit', headers: localHeaders, payload });
    assert.equal(submitted.statusCode, 200);
    assert.equal(submitted.json().status, 'accepted');
    assert.equal(submitted.json().passed, 5);
  } finally {
    await app.close();
  }
  const reopened = createApp({ databasePath }).app;
  try {
    const detail = await reopened.inject({ url: id, headers: { host } });
    assert.equal(detail.json().draft, 'print("test")');
    assert.equal(detail.json().submissions[0].status, 'accepted');
    assert.equal(detail.json().problem.progress, 'Solved');
  } finally {
    await reopened.close();
  }
});

test('rejects cross-origin mutations and stops judging on the first mismatch', async (t) => {
  const calls: string[] = [];
  const { app } = createApp({
    databasePath: ':memory:',
    run: async (_language, _source, input) => {
      calls.push(input);
      return { ...completed(''), returnValue: [1, 0] };
    },
  });
  t.after(() => app.close());
  const payload = { source: 'print("0 1 ")' };
  const denied = await app.inject({
    method: 'POST', url: id + '/submit',
    headers: { host, origin: 'https://example.org' }, payload,
  });
  assert.equal(denied.statusCode, 403);
  assert.deepEqual(calls, []);

  const rejected = await app.inject({ method: 'POST', url: id + '/submit', headers: localHeaders, payload });
  assert.equal(rejected.json().status, 'wrong_answer');
  assert.equal(rejected.json().passed, 0);
  assert.equal(calls.length, 1);
});

test('blocks concurrent execution and recovers when the running job completes', async (t) => {
  let release!: () => void;
  let started!: () => void;
  const wait = new Promise<void>((resolve) => { release = resolve; });
  const ready = new Promise<void>((resolve) => { started = resolve; });
  const { app } = createApp({
    databasePath: ':memory:',
    run: async () => { started(); await wait; return completed('hello\n'); },
  });
  t.after(() => app.close());
  const request = {
    method: 'POST' as const, url: id + '/run', headers: localHeaders,
    payload: { source: 'print(input())', input: '[[2,7],9]' },
  };
  const first = app.inject(request);
  try {
    await ready;
    const second = await app.inject(request);
    assert.equal(second.statusCode, 409);
    assert.deepEqual(second.json(), { message: 'A code job is already running.' });
  } finally {
    release();
  }
  assert.equal((await first).json().stdout, 'hello\n');
  assert.equal((await app.inject(request)).statusCode, 200);
});

test('migrates existing drafts and submissions to Python and keeps JavaScript records separate', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'practice-migration-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const databasePath = join(dir, 'practice.sqlite');
  const legacy = new DatabaseSync(databasePath);
  legacy.exec(`
    CREATE TABLE drafts (problem_id TEXT PRIMARY KEY, source TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE submissions (
      id INTEGER PRIMARY KEY, problem_id TEXT NOT NULL, source TEXT NOT NULL, status TEXT NOT NULL,
      passed INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL, created_at TEXT NOT NULL, duration_ms INTEGER
    );
    CREATE INDEX submissions_by_problem ON submissions(problem_id, id DESC);
    INSERT INTO drafts VALUES ('pair-sum', 'old Python draft', '2026-11-30T00:00:00Z');
    INSERT INTO submissions VALUES (7, 'pair-sum', 'old Python solution', 'accepted', 5, 5, '2026-11-30T00:00:00Z', 97);
  `);
  legacy.close();

  const query = '?language=javascript';
  const { app } = createApp({ databasePath, run: async () => ({ ...completed(''), returnValue: [99, 99] }) });
  try {
    const workspace = (await app.inject({ url: id, headers: { host } })).json();
    assert.equal(workspace.draft, null);
    assert.equal(workspace.legacyDraft, 'old Python draft');
    assert.equal(workspace.problem.progress, 'Solved');
    assert.deepEqual(workspace.submissions, [{
      id: 7, language: 'python', status: 'accepted', passed: 5, total: 5,
      createdAt: '2026-11-30T00:00:00Z', durationMs: 97,
    }]);

    const js = (await app.inject({ url: id + query, headers: { host } })).json();
    assert.equal(js.draft, null);
    assert.deepEqual(js.submissions, []);
    assert.match(js.problem.starter, /class Solution/);

    const payload = { source: 'console.log("99 99");' };
    const saved = await app.inject({ method: 'PUT', url: id + '/draft' + query, headers: localHeaders, payload });
    assert.equal(saved.statusCode, 200);
    const submitted = await app.inject({ method: 'POST', url: id + '/submit' + query, headers: localHeaders, payload });
    assert.equal(submitted.json().language, 'javascript');
    assert.equal(submitted.json().status, 'wrong_answer');
  } finally {
    await app.close();
  }

  const reopened = createApp({ databasePath }).app;
  try {
    const python = (await reopened.inject({ url: id + '?language=python', headers: { host } })).json();
    const js = (await reopened.inject({ url: id + query, headers: { host } })).json();
    assert.equal(python.draft, null);
    assert.equal(python.legacyDraft, 'old Python draft');
    assert.deepEqual(python.submissions.map((item: { id: number }) => item.id), [7]);
    assert.equal(js.draft, 'console.log("99 99");');
    assert.deepEqual(js.submissions.map((item: { language: string }) => item.language), ['javascript']);
  } finally {
    await reopened.close();
  }

  const disk = new DatabaseSync(databasePath, { readOnly: true });
  try {
    const old = disk.prepare('SELECT source, language FROM submissions WHERE id = 7').get();
    assert.equal(old?.source, 'old Python solution');
    assert.equal(old?.language, 'python');
  } finally {
    disk.close();
  }
});

test('selects the requested runtime and rejects unsupported languages before running', async (t) => {
  const seen: Language[] = [];
  const { app } = createApp({
    databasePath: ':memory:',
    availability: async (language) => ({ ready: true, message: language }),
    run: async (language, _source, input) => {
      seen.push(language);
      return { ...completed(input), returnValue: [0, 1] };
    },
  });
  t.after(() => app.close());
  const health = await app.inject({ url: '/api/health?language=javascript', headers: { host } });
  assert.equal(health.json().message, 'javascript');

  const request = {
    method: 'POST' as const, headers: localHeaders,
    payload: { source: '', input: '[[2,7],9]' },
  };
  const unsupported = await app.inject({ ...request, url: id + '/run?language=typescript' });
  assert.equal(unsupported.statusCode, 400);
  assert.deepEqual(seen, []);

  const js = await app.inject({ ...request, url: id + '/run?language=javascript' });
  assert.equal(js.json().stdout, '[[2,7],9]');
  await app.inject({ ...request, url: id + '/run' });
  assert.deepEqual(seen, ['javascript', 'python']);
});

test('checks function arguments and judges structured return values independently of console output', async (t) => {
  const calls: Array<{ language: Language; entrypoint?: string }> = [];
  const { app } = createApp({
    databasePath: ':memory:',
    run: async (language, source, input, options) => {
      calls.push({ language, entrypoint: options?.signature?.name });
      const [nums, target] = JSON.parse(input) as [number[], number];
      if (source === 'print only') return completed('[0, 1]');
      if (source === 'wrong value') return { ...completed(''), returnValue: [1, 0] };
      const seen = new Map<number, number>();
      for (const [index, value] of nums.entries()) {
        const prior = seen.get(target - value);
        if (prior !== undefined) return { ...completed(''), stderr: 'debug output', returnValue: [prior, index] };
        seen.set(value, index);
      }
      return { ...completed(''), returnValue: [] };
    },
  });
  t.after(() => app.close());

  const url = '/api/problems/two-sum';
  const query = '?language=javascript';
  const workspace = await app.inject({ url: url + query, headers: { host } });
  assert.equal(workspace.json().problem.format, 'function');
  assert.equal(workspace.json().problem.signature.name, 'twoSum');
  assert.equal(workspace.json().problem.hidden, undefined);

  const run = (source: string, input: string) => app.inject({
    method: 'POST', url: url + '/run' + query, headers: localHeaders, payload: { source, input },
  });
  for (const input of ['bad JSON', '[[2, 7]]', '[[2, 7], "9"]', '[[2, "7"], 9]']) {
    const invalid = await run('', input);
    assert.equal(invalid.statusCode, 400);
    assert.match(invalid.json().message, /nums: int\[\], target: int/);
  }
  assert.deepEqual([...calls], []);

  const result = await run('valid code', '[[3, 2, 4], 6]');
  assert.deepEqual(result.json().returnValue, [1, 2]);
  assert.equal(result.json().stderr, 'debug output');
  assert.deepEqual([...calls], [{ language: 'javascript', entrypoint: 'twoSum' }]);

  const submit = (source: string) => app.inject({
    method: 'POST', url: url + '/submit', headers: localHeaders, payload: { source },
  });
  const accepted = await submit('valid code');
  assert.equal(accepted.json().status, 'accepted');
  assert.equal(accepted.json().passed, 5);
  assert.equal(calls.at(-1)?.entrypoint, 'two_sum');
  assert.equal((await submit('wrong value')).json().status, 'wrong_answer');
  assert.equal((await submit('print only')).json().status, 'runtime_error');
});

test('grades only a selected visible example, with the same feedback as Run all', async (t) => {
  let calls = 0;
  const { app } = createApp({
    databasePath: ':memory:',
    run: async (_language, source) => {
      calls++;
      if (source === 'slow') return { ...completed(''), status: 'timeout', message: 'Time limit' };
      return { ...completed(''), returnValue: source === 'correct' ? [0, 1] : [] };
    },
  });
  t.after(() => app.close());
  const url = '/api/problems/two-sum';
  const workspace = async () => (await app.inject({ url, headers: localHeaders })).json();
  const { examples } = (await workspace()).problem;
  const run = (source: string, exampleIndex?: unknown) => app.inject({
    method: 'POST', url: url + '/run', headers: localHeaders, payload: { source, input: examples[0].input, exampleIndex },
  });
  for (const index of [-1, 0.5, '0', null, 1, examples.length]) {
    assert.equal((await run('correct', index)).statusCode, 400);
  }
  assert.equal(calls, 0);
  assert.equal((await run('correct')).json().passed, undefined);
  for (const source of ['wrong', 'correct', 'slow']) {
    const selected = (await run(source, 0)).json();
    const batch = await app.inject({ method: 'POST', url: url + '/run-all', headers: localHeaders, payload: { source } });
    const first = batch.json().cases[0];
    assert.equal(selected.passed, source === 'correct');
    assert.deepEqual(selected, { ...first.result, passed: first.passed });
    if (source === 'slow') assert.equal(selected.message, 'Time limit');
  }
  assert.deepEqual((await workspace()).submissions, []);
});

test('compiles C++ once per batch and reuses the executable for every case', async (t) => {
  const compiled: Array<{ source: string; functionName?: string }> = [];
  const executed: Array<{ language: Language; executable?: string }> = [];
  const { app } = createApp({
    databasePath: ':memory:',
    compile: async (source, signature) => {
      compiled.push({ source, functionName: signature?.name });
      return { ok: true, executable: 'compiled-binary', stderr: '', durationMs: 40 };
    },
    run: async (language, source, input, options) => {
      executed.push({ language, executable: options?.executable });
      const [nums, target] = JSON.parse(input) as [number[], number];
      if (source === 'wrong first case' && target === 9) return { ...completed(''), returnValue: [0, 2] };
      const first = nums.findIndex((value, index) => nums.includes(target - value, index + 1));
      return { ...completed(''), returnValue: [first, nums.indexOf(target - nums[first], first + 1)] };
    },
  });
  t.after(() => app.close());

  const url = '/api/problems/two-sum';
  const query = '?language=cpp';
  const workspace = await app.inject({ url: url + query, headers: { host } });
  assert.match(workspace.json().problem.starter, /std::vector<int> twoSum/);

  const invalid = await app.inject({
    method: 'POST', url: url + '/run' + query, headers: localHeaders,
    payload: { source: '', input: '[[2147483648, 2], 5]' },
  });
  assert.equal(invalid.statusCode, 400);
  assert.match(invalid.json().message, /32 bits/);

  const result = await app.inject({
    method: 'POST', url: url + '/submit' + query, headers: localHeaders,
    payload: { source: 'function source' },
  });
  assert.equal(result.json().status, 'accepted');
  assert.equal(result.json().passed, 5);
  assert.equal(result.json().durationMs, 40 + 5 * 15);
  assert.deepEqual(compiled, [{ source: 'function source', functionName: 'twoSum' }]);
  assert.deepEqual(executed, Array(5).fill({ language: 'cpp', executable: 'compiled-binary' }));
  assert.equal(result.json().executable, undefined);

  compiled.length = 0;
  executed.length = 0;
  const batch = await app.inject({
    method: 'POST', url: url + '/run-all' + query, headers: localHeaders,
    payload: { source: 'wrong first case' },
  });
  assert.equal(batch.statusCode, 200);
  assert.deepEqual(batch.json().cases.map((testCase: { passed: boolean }) => testCase.passed), [false, true]);
  assert.deepEqual(compiled, [{ source: 'wrong first case', functionName: 'twoSum' }]);
  assert.deepEqual(executed, Array(2).fill({ language: 'cpp', executable: 'compiled-binary' }));
  const after = await app.inject({ url: url + query, headers: { host } });
  assert.equal(after.json().submissions.length, 1);
});

test('shows C++ compiler diagnostics and skips all cases when compilation fails', async (t) => {
  const { app } = createApp({
    databasePath: ':memory:',
    compile: async () => ({
      ok: false,
      result: { ...completed(''), status: 'compile_error', message: 'C++ compilation failed.', stderr: 'error: expected ;' },
    }),
    run: async () => { assert.fail('Do not run a case after compilation fails'); },
  });
  t.after(() => app.close());

  const response = await app.inject({
    method: 'POST', url: id + '/submit?language=cpp', headers: localHeaders,
    payload: { source: 'int main()' },
  });
  assert.equal(response.json().status, 'compile_error');
  assert.equal(response.json().passed, 0);
  assert.match(response.json().diagnostics, /error: expected ;/);
  const batch = await app.inject({
    method: 'POST', url: id + '/run-all?language=cpp', headers: localHeaders,
    payload: { source: 'int main()' },
  });
  assert.equal(batch.statusCode, 200);
  assert.deepEqual(batch.json().cases, []);
  assert.equal(batch.json().compileError.status, 'compile_error');
  const history = await app.inject({ url: id + '?language=cpp', headers: { host } });
  assert.equal(history.json().submissions[0].status, 'compile_error');
});

test('accepts the configured local port and rejects requests from other origins', async (t) => {
  const { app } = createApp({ databasePath: ':memory:', port: 4184 });
  t.after(() => app.close());

  const request = { method: 'PUT' as const, url: id + '/draft', payload: { source: '# saved' } };
  const allowed = await app.inject({ ...request, headers: { host: 'localhost:4184', origin: 'http://localhost:4184' } });
  assert.equal(allowed.statusCode, 200);

  const denied = await app.inject({ ...request, headers: { host: 'localhost:4184', origin: 'https://example.org' } });
  assert.equal(denied.statusCode, 403);
  const previousPort = await app.inject({ url: id, headers: { host: '127.0.0.1:4174' } });
  assert.equal(previousPort.statusCode, 403);
});

test('returns a case outcome for an unexpected runner failure and releases the job slot', async (t) => {
  let executed = 0;
  const { app } = createApp({
    databasePath: ':memory:',
    importAgent: null,
    run: async () => {
      executed++;
      if (executed === 2) throw new Error('Worker failed unexpectedly.');
      return { ...completed(''), returnValue: [0, 1] };
    },
  });
  t.after(() => app.close());
  const submission = await app.inject({
    method: 'POST', url: id + '/submit', headers: localHeaders, payload: { source: 'print("0 1")' },
  });
  assert.equal(submission.statusCode, 200, submission.body);
  assert.equal(submission.json().status, 'runner_error');
  assert.equal(submission.json().passed, 1);
  assert.equal(submission.json().durationMs, 15);
  assert.equal(executed, 2);
  const batch = await app.inject({
    method: 'POST', url: id + '/run-all', headers: localHeaders, payload: { source: 'print("0 1")' },
  });
  assert.equal(batch.statusCode, 200, batch.body);
  assert.deepEqual(batch.json().cases.map((entry: { passed: boolean }) => entry.passed), [true, true]);
  assert.equal(executed, 4);
});

test('submission feedback includes a failed public example and keeps hidden execution data private', async (t) => {
  const { app } = createApp({
    databasePath: ':memory:',
    run: async (_language, source, input) => ({
      ...completed(input), stderr: 'debug ' + input,
      returnValue: source === 'first' ? [] : input.includes('11') ? [0, 1] : [1, 2],
    }),
  });
  t.after(() => app.close());
  const url = '/api/problems/two-sum';
  const submit = async (source: string) => (await app.inject({
    method: 'POST', url: url + '/submit', headers: localHeaders, payload: { source },
  })).json();
  const visible = await submit('first');
  assert.equal(visible.status, 'wrong_answer');
  assert.equal(visible.failedExample.example.output, '[0, 1]');
  assert.deepEqual(visible.failedExample.result.returnValue, []);
  const hidden = await submit('later');
  assert.equal(hidden.status, 'wrong_answer');
  assert.equal(hidden.passed, 2);
  assert.equal(hidden.failedExample, undefined);
  assert.doesNotMatch(JSON.stringify(hidden), /debug|\[3, 3\]/);
  const history = (await app.inject({ url, headers: localHeaders })).json().submissions;
  assert.equal(history.length, 2);
  assert.ok(history.every((submission: object) => !('failedExample' in submission)));
});
