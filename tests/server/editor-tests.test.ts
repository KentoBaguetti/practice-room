import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../../src/server/app.ts';
import type { ImportAgent } from '../../src/server/import-agent.ts';

const headers = { host: '127.0.0.1:4174', origin: 'http://127.0.0.1:4174' };
const pairSum = '/api/problems/pair-sum';

test('generates a requested count up to 100 total, including hidden tests, and persists approval', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'practice-editor-tests-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const databasePath = join(dir, 'practice.sqlite');
  const limits: number[] = [];
  let next = 101;
  const agent: ImportAgent = {
    provider: 'Codex CLI',
    async complete(_instructions, input) {
      const { limit, draft } = input as { limit: number; draft: { cases: { input: string }[] } };
      limits.push(limit);
      assert.ok(draft.cases.every((entry) => !Object.hasOwn(entry, 'output')));
      return { cases: Array.from({ length: limit }, () => ({ input: JSON.stringify([[next, 2], next++ + 2]), output: '[0,1]' })) };
    },
  };
  let { app } = createApp({ databasePath, importAgent: agent });
  const generate = (count: unknown, base = pairSum) =>
    app.inject({ method: 'POST', url: base + '/generate-tests', headers, payload: { count } });

  try {
    const before = (await app.inject({ url: pairSum, headers })).json().problem;
    assert.equal(before.caseCount, 5);
    assert.equal(before.examples.length, 2);
    for (const invalid of [0, -1, 1.2, '2', 96, 101]) assert.equal((await generate(invalid)).statusCode, 400);
    assert.equal((await generate(1, '/api/problems/duplicate-notifications')).statusCode, 422);
    assert.deepEqual(limits, []);

    const generated = await generate(95);
    assert.equal(generated.statusCode, 200, generated.body);
    assert.deepEqual(limits, [...Array(9).fill(10), 5]);
    assert.equal(generated.json().added, 95);
    assert.equal(generated.json().caseCount, 100);
    assert.equal(generated.json().testCount, 5);
    assert.equal(generated.json().unapprovedGeneratedCount, 95);
    assert.equal(generated.json().examples.length, 97);
    assert.equal(generated.json().hidden, undefined);

    const atLimit = await generate(1);
    assert.equal(atLimit.statusCode, 409);
    assert.match(atLimit.json().message, /100-case limit/);
    assert.equal(limits.length, 10);

    await app.close();
    ({ app } = createApp({ databasePath, importAgent: null }));
    const after = (await app.inject({ url: pairSum, headers })).json().problem;
    assert.equal(after.caseCount, 100);
    assert.equal(after.testCount, 5);
    assert.deepEqual(after.examples, generated.json().examples);
    const approve = await app.inject({ method: 'POST', url: pairSum + '/approve-examples', headers });
    assert.equal(approve.json().testCount, 100);
    assert.equal(approve.json().caseCount, 100);
    assert.equal(approve.json().unapprovedGeneratedCount, 0);
    assert.equal((await generate(1)).statusCode, 409);
  } finally {
    await app.close();
  }
});

test('rejects concurrent generation and does not save when the provider cannot return valid cases', async () => {
  let started!: () => void;
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => { started = resolve; });
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const { app } = createApp({
    databasePath: ':memory:',
    importAgent: {
      provider: 'Codex CLI',
      async complete() {
        started();
        await gate;
        return { cases: [{ input: '[[2, 7, 11, 15], 9]', output: '[0, 1]' }] };
      },
    },
  });
  try {
    const generate = () => app.inject({ method: 'POST', url: pairSum + '/generate-tests', headers, payload: { count: 1 } });
    const first = generate();
    await waiting;
    assert.equal((await generate()).statusCode, 409);
    const remove = () => app.inject({ method: 'DELETE', url: pairSum, headers });
    const blocked = await remove();
    assert.equal(blocked.statusCode, 409);
    assert.match(blocked.json().message, /test generation/);
    release();
    assert.equal((await first).statusCode, 502);
    assert.equal((await app.inject({ url: pairSum, headers })).json().problem.caseCount, 5);
    assert.equal((await remove()).statusCode, 200);
  } finally {
    release();
    await app.close();
  }
});
