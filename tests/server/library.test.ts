import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createApp } from '../../src/server/app.ts';
import type { ProblemSummary } from '../../src/domain.ts';

const host = '127.0.0.1:4174';
const headers = { host, origin: 'http://' + host };
const pairSum = '/api/problems/pair-sum';

test('imports Hard problems and persists edited company sets for seeded and imported problems', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'practice-library-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const databasePath = join(dir, 'practice.sqlite');
  let importedId: string;
  const first = createApp({ databasePath, importAgent: null }).app;
  try {
    const created = await first.inject({
      method: 'POST', url: '/api/import/problems', headers, payload: {
        title: 'A Hard Problem', difficulty: 'Hard', statement: 'Practice a harder problem.',
        inputFormat: '', outputFormat: '', topics: [], constraints: [], format: 'function', signature: { name: 'solve', parameters: [], returnType: 'int' }, cases: [],
        companies: [' Example Corp ', 'example corp', '', 'Example, Inc.'],
      },
    });
    assert.equal(created.statusCode, 201, created.body);
    importedId = created.json().id;

    const update = (id: string, companies: unknown) => first.inject({
      method: 'PATCH', url: id + '/companies', headers, payload: { companies },
    });
    const initial = (await first.inject({ url: '/api/problems/' + importedId, headers })).json().problem;
    assert.equal(initial.difficulty, 'Hard');
    assert.deepEqual(initial.companies, ['Example Corp', 'Example, Inc.']);
    assert.equal((await update(pairSum, 'invalid')).statusCode, 400);
    assert.equal((await update(pairSum, [20])).statusCode, 400);
    assert.equal((await update('/api/problems/missing', ['A'])).statusCode, 404);
    assert.deepEqual((await update(pairSum, ['  Seed Company ', 'seed company'])).json(), { companies: ['Seed Company'] });
    assert.deepEqual((await update('/api/problems/' + importedId, [' Updated Company '])).json(), { companies: ['Updated Company'] });
  } finally {
    await first.close();
  }
  const reopened = createApp({ databasePath }).app;
  t.after(() => reopened.close());
  const library = (await reopened.inject({ url: '/api/problems', headers })).json<ProblemSummary[]>();
  assert.deepEqual(library.find(({ id }) => id === 'pair-sum')?.companies, ['Seed Company']);
  assert.deepEqual(library.find(({ id }) => id === importedId)?.companies, ['Updated Company']);
  const cleared = await reopened.inject({ method: 'PATCH', url: pairSum + '/companies', headers, payload: { companies: [] } });
  assert.deepEqual(cleared.json(), { companies: [] });
  const stored = (await reopened.inject({ url: pairSum, headers })).json().problem;
  assert.deepEqual(stored.companies, []);
});

test('distinguishes unattempted problems, saved drafts, failed submissions, and solved problems', async (t) => {
  const { app } = createApp({
    databasePath: ':memory:',
    run: async (_language, source, input) => ({
      status: 'completed', stderr: '', durationMs: 1,
      stdout: '',
      returnValue: source === 'correct' ? (() => {
        const [numbers, target] = JSON.parse(input) as [number[], number];
        for (const [index, value] of numbers.entries()) {
          const match = numbers.indexOf(target - value, index + 1);
          if (match >= 0) return [index, match];
        }
        return [];
      })() : [],
    }),
  });
  t.after(() => app.close());
  const progress = async () => (await app.inject({ url: pairSum, headers })).json().problem.progress;
  assert.equal(await progress(), 'Unattempted');
  await app.inject({ method: 'PUT', url: pairSum + '/draft', headers, payload: { source: 'working' } });
  assert.equal(await progress(), 'In progress');
  const submit = (source: string) => app.inject({ method: 'POST', url: pairSum + '/submit', headers, payload: { source } });
  assert.equal((await submit('wrong')).json().status, 'wrong_answer');
  assert.equal(await progress(), 'Attempted');
  assert.equal((await app.inject({ url: pairSum, headers })).json().problem.resume.language, 'python');
  assert.equal((await submit('correct')).json().status, 'accepted');
  assert.equal(await progress(), 'Solved');
  assert.equal((await app.inject({ url: pairSum, headers })).json().problem.resume, undefined);
});

test('resumes the latest meaningful language and preserves other drafts across restarts', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'practice-activity-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const databasePath = join(dir, 'practice.sqlite');
  let app = createApp({
    databasePath,
    run: async (_language, source) => ({
      status: source === 'offline' ? 'runner_error' : 'completed', returnValue: [], stdout: '', stderr: '', durationMs: 1,
    }),
  }).app;
  t.after(() => app.close());
  const summary = async () => (await app.inject({ url: '/api/problems', headers })).json<ProblemSummary[]>()
    .find(({ id }) => id === 'pair-sum')!;
  const submit = (action: string, language: string, source: string) => app.inject({
    method: 'POST', url: pairSum + '/' + action + '?language=' + language, headers,
    payload: { source, input: '[[2,7],9]' },
  });
  assert.equal((await submit('run', 'python', 'offline')).json().status, 'runner_error');
  assert.equal((await summary()).progress, 'Unattempted');
  assert.equal((await submit('run', 'python', 'first')).json().status, 'completed');
  assert.equal((await summary()).progress, 'In progress');
  assert.equal((await summary()).resume?.language, 'python');
  const draft = pairSum + '/draft?language=javascript';
  await app.inject({ method: 'PUT', url: draft, headers, payload: { source: 'some work' } });
  const saved = (await summary()).resume;
  assert.equal(saved?.language, 'javascript');
  assert.ok(saved && new Date(saved.updatedAt).toISOString() === saved.updatedAt);
  await app.inject({ url: pairSum, headers });
  await submit('run-all', 'python', 'offline');
  await submit('submit', 'python', 'offline');
  assert.deepEqual((await summary()).resume, saved);

  await app.close();
  app = createApp({
    databasePath, run: async () => ({ status: 'timeout', stdout: '', stderr: '', durationMs: 1 }),
  }).app;
  assert.deepEqual((await summary()).resume, saved);
  await submit('run-all', 'python', 'slow');
  assert.equal((await summary()).resume?.language, 'python');
  await app.inject({ method: 'PUT', url: draft, headers, payload: { source: 'some work' } });
  assert.equal((await summary()).resume?.language, 'python');
  await submit('submit', 'javascript', 'slow');
  assert.equal((await summary()).resume?.language, 'javascript');
  assert.equal((await app.inject({ url: pairSum + '?language=javascript', headers })).json().draft, 'some work');
});

test('migrates v12 activity from drafts and failed submissions without reviving interrupted runs', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'practice-activity-migration-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const databasePath = join(dir, 'practice.sqlite');
  await createApp({ databasePath }).app.close();
  const db = new DatabaseSync(databasePath);
  db.exec(`
    DROP TABLE codebase_submissions;
    DROP TABLE practice_activity;
    PRAGMA user_version = 12;
    INSERT INTO drafts VALUES
      ('pair-sum', 'function:javascript', 'my function', '2026-12-03T00:00:00.000Z'),
      ('two-sum', 'python', 'my draft', '2026-12-01T00:00:00.000Z');
    INSERT INTO submissions (problem_id, language, source, status, total, created_at) VALUES
      ('pair-sum', 'python', 'prior', 'wrong_answer', 5, '2026-12-02T00:00:00.000Z'),
      ('pair-sum', 'python', 'ignored', 'interrupted', 5, '2026-12-04T00:00:00.000Z'),
      ('two-sum', 'cpp', 'failed', 'compile_error', 5, '2026-12-02T00:00:00.000Z');
  `);
  db.close();
  const { app } = createApp({ databasePath });
  t.after(() => app.close());
  const library = (await app.inject({ url: '/api/problems', headers })).json<ProblemSummary[]>();
  assert.deepEqual(library.find(({ id }) => id === 'pair-sum')?.resume,
    { language: 'javascript', updatedAt: '2026-12-03T00:00:00.000Z' });
  assert.equal(library.find(({ id }) => id === 'two-sum')?.resume?.language, 'cpp');
  assert.equal((await app.inject({ url: pairSum + '?language=javascript', headers })).json().draft, 'my function');
});
