import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createApp } from '../../src/server/app.ts';
import { openStore } from '../../src/server/store.ts';

test('moves legacy questions to a shareable database and keeps drafts, submissions and interviews private', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'practice-bank-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const local = join(directory, 'practice.sqlite');
  const questions = join(directory, 'questions.sqlite');
  const id = 'imported-sample';
  const seed = {
    id, title: 'Imported exercise', statement: 'Return the result.', inputFormat: '', outputFormat: '',
    difficulty: 'Easy' as const, topics: [], constraints: [],
    examples: [{ input: '1', output: '2' }], hidden: [],
    starters: { python: 'def solve(): pass' },
  };
  const state = openStore(local);
  state.addProblem(seed, ['Company One']);
  const project = {
    ...seed,
    id: 'project-sample',
    title: 'Fix duplicate notifications',
    starters: {},
    starterProject: {
      directory: 'python/duplicate-notifications',
      revision: 'fixture-v1',
      entryFile: 'src/worker.py',
    },
  };
  for (const [overrides, error] of [
    [{ directory: '../other-project' }, /Starter project directory/],
    [{ directory: '/absolute' }, /Starter project directory/],
    [{ revision: '' }, /Starter project revision/],
    [{ entryFile: '../other-project/worker.py' }, /Starter project entry file/],
  ] as const) {
    assert.throws(() => state.addProblem({
      ...project,
      starterProject: { ...project.starterProject, ...overrides },
    }), error);
  }
  state.addProblem(project);
  state.saveDraft(id, 'python', 'PRIVATE DRAFT');
  const submission = state.begin(id, 'python', 'PRIVATE SUBMISSION', 1);
  state.finish(submission.id, 'accepted', 1, 1);
  const interview = state.interviews.create(id, null);
  const sessionId = '10e18855-11d4-4f64-9349-fc28eb00456b';
  state.interviews.finish(interview, sessionId, 'PRIVATE CHAT', 'Next question', false);
  state.close();

  // Recreate the prior on-disk layout, including write-ahead logging.
  const legacy = new DatabaseSync(local);
  legacy.prepare('ATTACH DATABASE ? AS question_bank').run(questions);
  legacy.exec(`
    CREATE TABLE main.imported_problems (id TEXT PRIMARY KEY, definition TEXT NOT NULL);
    INSERT INTO main.imported_problems SELECT * FROM question_bank.imported_problems;
    CREATE TABLE main.problem_companies (problem_id TEXT PRIMARY KEY, companies TEXT NOT NULL);
    INSERT INTO main.problem_companies SELECT * FROM question_bank.problem_companies;
    DROP TABLE main.codebase_attempts;
    DROP INDEX main.interviews_by_scope;
    ALTER TABLE main.interviews DROP COLUMN attempt_id;
    CREATE INDEX main.interviews_by_problem ON interviews(problem_id, id DESC);
    PRAGMA main.user_version = 5;
    DETACH DATABASE question_bank;
    PRAGMA main.journal_mode = WAL;
  `);
  legacy.close();
  rmSync(questions);

  const app = createApp({ databasePath: local, importAgent: null, interviewAgent: null }).app;
  try {
    const headers = { host: '127.0.0.1:4174' };
    const result = (await app.inject({ url: '/api/problems/' + id, headers })).json();
    assert.deepEqual(result.problem.companies, ['Company One']);
    assert.equal(result.draft, 'PRIVATE DRAFT');
    assert.equal(result.submissions[0].status, 'accepted');
    const chat = (await app.inject({ url: '/api/problems/' + id + '/interview', headers })).json();
    assert.equal(chat.interview.messages[0].text, 'PRIVATE CHAT');

    const snapshot = join(directory, 'snapshot.sqlite');
    const script = fileURLToPath(new URL('../../scripts/export-questions.ts', import.meta.url));
    const exportSnapshot = () => spawnSync(process.execPath, [script, snapshot], {
      env: { ...process.env, PRACTICE_ROOM_DATA_DIR: directory }, encoding: 'utf8',
    });
    const exported = exportSnapshot();
    assert.equal(exported.status, 0, exported.stderr);
    assert.notEqual(exportSnapshot().status, 0);

    const exportedBank = new DatabaseSync(snapshot, { readOnly: true });
    try {
      const tables = exportedBank.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name").all();
      assert.deepEqual(tables.map(({ name }) => name), ['imported_problems', 'problem_companies']);
      assert.equal(exportedBank.prepare('SELECT count(*) AS count FROM imported_problems').get()?.count, 2);
    } finally {
      exportedBank.close();
    }
    const otherDevice = join(directory, 'other-device');
    mkdirSync(otherDevice);
    copyFileSync(snapshot, join(otherDevice, 'questions.sqlite'));
    const freshPractice = join(otherDevice, 'practice.sqlite');
    assert.equal(existsSync(freshPractice), false);
    const restored = openStore(freshPractice);
    try {
      assert.equal(existsSync(freshPractice), true);
      assert.equal(restored.getProblem(id)?.title, seed.title);
      assert.equal(restored.getProblem(id)?.starterProject, undefined);
      assert.deepEqual(restored.getProblem(project.id)?.starterProject, project.starterProject);
      assert.deepEqual(restored.companies(id), ['Company One']);
      assert.equal(restored.getDraft(id, 'python'), null);
      assert.deepEqual(restored.submissions(id, 'python'), []);
      assert.equal(restored.interviews.active(id), null);
    } finally {
      restored.close();
    }
  } finally {
    await app.close();
  }

  const privateDb = new DatabaseSync(local, { readOnly: true });
  try {
    assert.equal(privateDb.prepare("SELECT name FROM sqlite_schema WHERE name = 'imported_problems'").get(), undefined);
    assert.equal(privateDb.prepare('SELECT codex_session_id FROM interviews').get()?.codex_session_id, sessionId);
  } finally {
    privateDb.close();
  }
});
