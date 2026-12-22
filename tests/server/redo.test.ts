import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import type { ProblemSummary, ProblemWorkspace } from '../../src/domain.ts';
import { createApp } from '../../src/server/app.ts';

const headers = { host: '127.0.0.1:4174', origin: 'http://127.0.0.1:4174' };
const pair = '/api/problems/pair-sum';
const project = '/api/problems/duplicate-notifications';

test('redo preserves unfinished drafts, other languages and solved history across restarts', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'practice-redo-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const databasePath = join(directory, 'practice.sqlite');
  await createApp({ databasePath }).app.close();
  const db = new DatabaseSync(databasePath);
  db.exec(`
    DROP TABLE codebase_submissions;
    DROP TABLE redo_queue;
    DROP TABLE previous_drafts;
    PRAGMA user_version = 13;
    INSERT INTO drafts VALUES ('pair-sum', 'python', 'legacy', '2026-12-01T00:00:00Z');
    INSERT INTO submissions (problem_id, language, source, status, total, created_at)
      VALUES ('pair-sum', 'python', 'solution', 'accepted', 5, '2026-12-01T00:00:00Z');
  `);
  db.close();

  let app = createApp({ databasePath }).app;
  t.after(() => app.close());
  const workspace = async (language = 'python') =>
    (await app.inject({ url: pair + '?language=' + language, headers })).json<ProblemWorkspace>();
  const save = (source: string, language = 'python') => app.inject({
    method: 'PUT', url: pair + '/draft?language=' + language, headers, payload: { source },
  });
  const redo = (method: 'PUT' | 'POST', target = 'python') =>
    app.inject({ method, url: pair + '/redo', headers, payload: { target } });
  await save('js draft', 'javascript');
  await save('unfinished');
  assert.equal((await redo('PUT', 'codebase')).statusCode, 400);
  assert.equal((await redo('POST')).statusCode, 409);
  await redo('PUT');
  await app.inject({ method: 'DELETE', url: pair + '/redo', headers });
  assert.equal((await workspace()).problem.redo, undefined);
  assert.equal((await workspace()).draft, 'unfinished');
  await redo('PUT');
  await app.close();

  app = createApp({ databasePath }).app;
  const library = (await app.inject({ url: '/api/problems', headers })).json<ProblemSummary[]>();
  assert.equal(library.find(({ id }) => id === 'pair-sum')?.redo, 'python');
  const before = await workspace();
  assert.equal(before.draft, 'unfinished');
  assert.equal((await redo('POST', 'javascript')).statusCode, 409);
  assert.equal((await redo('POST')).statusCode, 200);
  assert.equal((await redo('POST')).statusCode, 409);
  const fresh = await workspace();
  assert.equal(fresh.draft, null);
  assert.equal(fresh.problem.redo, undefined);
  assert.equal(fresh.problem.progress, 'Solved');
  assert.equal(fresh.legacyDraft, 'legacy');
  assert.deepEqual(fresh.submissions, before.submissions);
  assert.equal((await workspace('javascript')).draft, 'js draft');
  await save('second draft');
  await redo('PUT');
  await redo('POST');
  await app.close();

  app = createApp({ databasePath }).app;
  assert.deepEqual((await workspace()).previousDrafts.map(({ source }) => source), ['second draft', 'unfinished']);
  await redo('PUT');
  assert.equal((await app.inject({ method: 'DELETE', url: pair, headers })).statusCode, 200);
  assert.equal((await redo('PUT')).statusCode, 404);
  await app.close();
  const check = new DatabaseSync(databasePath);
  assert.deepEqual(check.prepare('SELECT * FROM redo_queue').all(), []);
  assert.deepEqual(check.prepare('SELECT * FROM previous_drafts').all(), []);
  check.close();
});

test('project redo creates a fresh attempt only once and preserves prior files', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'practice-project-redo-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const { app } = createApp({ databasePath: join(directory, 'practice.sqlite') });
  t.after(() => app.close());
  const attempts = project + '/codebase/attempts';
  const first = (await app.inject({ method: 'POST', url: attempts, headers })).json().id;
  const worker = (id: string) => attempts + '/' + id + '/file?path=notifications%2Fworker.py';
  const read = async (id: string) => (await app.inject({ url: worker(id), headers })).json().source;
  const starter = await read(first);
  await app.inject({ method: 'PUT', url: worker(first), headers, payload: { source: '# edited' } });
  const redo = (method: 'PUT' | 'POST') => app.inject({
    url: project + '/redo', method, headers, payload: { target: 'codebase' },
  });
  await redo('PUT');
  assert.equal((await app.inject({ url: project, headers })).json().attempts.length, 1);
  const { attemptId } = (await redo('POST')).json();
  assert.notEqual(attemptId, first);
  assert.equal((await redo('POST')).statusCode, 409);
  assert.equal(await read(attemptId), starter);
  assert.equal(await read(first), '# edited');
  const workspace = (await app.inject({ url: project, headers })).json();
  assert.equal(workspace.problem.resume.attemptId, attemptId);
  assert.equal(workspace.problem.redo, undefined);
  assert.equal(workspace.attempts.length, 2);
});

test('an unavailable starter leaves a project queued', async (t) => {
  const { app } = createApp({ databasePath: ':memory:' });
  t.after(() => app.close());
  const request = { headers, url: project + '/redo', payload: { target: 'codebase' } };
  await app.inject({ ...request, method: 'PUT' });
  assert.equal((await app.inject({ ...request, method: 'POST' })).statusCode, 409);
  assert.equal((await app.inject({ headers, url: project })).json().problem.redo, 'codebase');
});
