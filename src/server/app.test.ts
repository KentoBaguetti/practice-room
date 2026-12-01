import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RunResult } from '../domain.ts';
import { createApp } from './app.ts';

const host = '127.0.0.1:4174';
const localHeaders = { host, origin: 'http://' + host };
const id = '/api/problems/pair-sum';
const completed = (stdout: string): RunResult => ({ status: 'completed', stdout, stderr: '', durationMs: 15 });

test('shows examples, accepts correct solutions, and persists drafts and submissions after restart', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'practice-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const databasePath = join(dir, 'practice.sqlite');
  const run = async (_source: string, input: string) => {
    const [header, row] = input.trim().split('\n');
    const [, target] = header.split(' ').map(Number);
    const numbers = row.split(' ').map(Number);
    for (const [index, value] of numbers.entries()) {
      const next = numbers.indexOf(target - value, index + 1);
      if (next >= 0) return completed(index + ' ' + next + '\r\n');
    }
    return completed('');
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
    run: async (_source, input) => {
      calls.push(input);
      return completed('0 1 \n');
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
    payload: { source: 'print(input())', input: 'hello\n' },
  };
  const first = app.inject(request);
  try {
    await ready;
    const second = await app.inject(request);
    assert.equal(second.statusCode, 409);
  } finally {
    release();
  }
  assert.equal((await first).json().stdout, 'hello\n');
  assert.equal((await app.inject(request)).statusCode, 200);
});
