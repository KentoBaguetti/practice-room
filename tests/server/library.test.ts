import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
  assert.equal((await submit('correct')).json().status, 'accepted');
  assert.equal(await progress(), 'Solved');
});
