import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createApp } from '../../src/server/app.ts';
import { openStore } from '../../src/server/store.ts';

const problem = {
  id: 'imported-sample', title: 'Imported exercise', statement: 'Return the result.', inputFormat: '', outputFormat: '',
  difficulty: 'Easy' as const, topics: [], constraints: [], examples: [{ input: '1', output: '2' }], hidden: [],
  testCases: [],
  starters: { python: 'def solve(): pass' },
};

const project = {
  ...problem, id: 'project-sample', title: 'Fix duplicate notifications', starters: {},
  starterProject: { directory: 'python/duplicate-notifications', revision: 'fixture-v1', entryFile: 'src/worker.py' },
};

test('removes legacy orphaned interview messages and cascades future problem deletions', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'practice-interview-cleanup-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, 'practice.sqlite');
  openStore(path).close();
  const legacy = new DatabaseSync(path, { enableForeignKeyConstraints: false });
  legacy.exec(`
    DROP TABLE codebase_submissions;
    DROP TABLE practice_activity;
    DROP TABLE codebase_test_runs;
    PRAGMA user_version = 10;
    INSERT INTO interviews (id, problem_id) VALUES (1, 'pair-sum'), (2, 'two-sum');
    INSERT INTO interview_messages (interview_id, role, text, shared_code)
      VALUES (1, 'candidate', 'first', 0), (2, 'candidate', 'second', 0), (999, 'candidate', 'orphan', 0);
  `);
  legacy.close();

  const store = openStore(path);
  try {
    assert.equal(store.interviews.view(store.interviews.active('pair-sum')!).messages.length, 1);
    store.deleteProblem('pair-sum', true);
  } finally {
    store.close();
  }
  const db = new DatabaseSync(path);
  try {
    assert.deepEqual(db.prepare('SELECT interview_id FROM interview_messages').all().map(({ interview_id }) => interview_id), [2]);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally {
    db.close();
  }
});

const legacySchema = `
  CREATE TABLE imported_problems (id TEXT PRIMARY KEY, definition TEXT NOT NULL);
  CREATE TABLE problem_companies (problem_id TEXT PRIMARY KEY, companies TEXT NOT NULL);
`;

test('migrates old question banks to JSON and keeps linked practice data private', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'practice-bank-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const privatePath = join(directory, 'practice.sqlite');
  const oldBank = join(directory, 'questions.sqlite');
  const questions = join(directory, 'question-bank');
  const path = join(questions, problem.id + '.json');
  const state = openStore(privatePath);
  state.addProblem(problem, ['Company One']); // Same ID also appears in the migrated shared bank.
  state.saveDraft(problem.id, 'python', 'PRIVATE DRAFT');
  const submission = state.begin(problem.id, 'python', 'PRIVATE SUBMISSION', 1);
  state.finish(submission.id, 'accepted', 1, 1);
  const interview = state.interviews.create(problem.id, null);
  const sessionId = '10e18855-11d4-4f64-9349-fc28eb00456b';
  state.interviews.finish(interview, sessionId, 'PRIVATE CHAT', 'Next question', false);
  state.close();

  const bank = new DatabaseSync(oldBank);
  bank.exec(legacySchema + 'PRAGMA application_id = 1347572034; PRAGMA user_version = 1;');
  bank.prepare('INSERT INTO imported_problems VALUES (?, ?)').run(
    problem.id, JSON.stringify({ ...problem, testCases: problem.examples }),
  );
  bank.prepare('INSERT INTO problem_companies VALUES (?, ?)').run(problem.id, '["Company One"]');
  bank.prepare('INSERT INTO problem_companies VALUES (?, ?)').run('min-stack', '["Company Two"]');
  bank.close();
  const backup = readFileSync(oldBank);

  const embedded = new DatabaseSync(privatePath);
  embedded.exec(legacySchema + `
    DROP TABLE codebase_submissions;
    DROP TABLE practice_activity;
    DROP TABLE codebase_test_runs;
    DROP TABLE codebase_attempts;
    DROP INDEX interviews_by_scope;
    ALTER TABLE interviews DROP COLUMN attempt_id;
    CREATE INDEX interviews_by_problem ON interviews(problem_id, id DESC);
    PRAGMA user_version = 5;
    PRAGMA journal_mode = WAL;
  `);
  embedded.prepare('INSERT INTO imported_problems VALUES (?, ?)').run(project.id, JSON.stringify(project));
  embedded.close();

  const { app } = createApp({ databasePath: privatePath, importAgent: null, interviewAgent: null });
  try {
    const headers = { host: '127.0.0.1:4174' };
    const result = (await app.inject({ url: '/api/problems/' + problem.id, headers })).json();
    assert.deepEqual(result.problem.companies, ['Company One']);
    assert.equal(result.problem.testCount, 1);
    assert.equal(result.draft, 'PRIVATE DRAFT');
    assert.equal(result.submissions[0].status, 'accepted');
    const chat = (await app.inject({ url: '/api/problems/' + problem.id + '/interview', headers })).json();
    assert.equal(chat.interview.messages[0].text, 'PRIVATE CHAT');
    assert.deepEqual(readdirSync(questions).sort(), ['imported-sample.json', 'min-stack.json', 'project-sample.json']);
    assert.deepEqual(readFileSync(oldBank), backup);
    assert.doesNotMatch(readFileSync(path, 'utf8'), /PRIVATE|10e18855/);

    const snapshot = join(directory, 'other-device', 'question-bank');
    const script = fileURLToPath(new URL('../../scripts/export-questions.ts', import.meta.url));
    const exportSnapshot = () => spawnSync(process.execPath, [script, snapshot], {
      env: { ...process.env, PRACTICE_ROOM_DATA_DIR: directory }, encoding: 'utf8',
    });
    const exported = exportSnapshot();
    assert.equal(exported.status, 0, exported.stderr);
    assert.notEqual(exportSnapshot().status, 0);
    assert.deepEqual(readFileSync(join(snapshot, problem.id + '.json')), readFileSync(path));

    const restored = openStore(join(directory, 'other-device', 'practice.sqlite'));
    try {
      assert.equal(restored.getProblem(problem.id)?.title, problem.title);
      assert.deepEqual(restored.getProblem(project.id)?.starterProject, project.starterProject);
      assert.deepEqual(restored.companies('min-stack'), ['Company Two']);
      assert.equal(restored.getDraft(problem.id, 'python'), null);
      assert.deepEqual(restored.submissions(problem.id, 'python'), []);
      assert.equal(restored.interviews.active(problem.id), null);
    } finally {
      restored.close();
    }
  } finally {
    await app.close();
  }

  const migrated = openStore(privatePath);
  migrated.deleteProblem(problem.id, false);
  migrated.close();
  assert.equal(existsSync(path), false);
  const reopened = openStore(privatePath);
  assert.equal(reopened.getProblem(problem.id), undefined); // The old backup is not replayed.
  reopened.close();

  const db = new DatabaseSync(privatePath, { readOnly: true });
  try {
    assert.equal(db.prepare("SELECT name FROM sqlite_schema WHERE name = 'imported_problems'").get(), undefined);
  } finally {
    db.close();
  }
});

test('question files validate IDs and project references, and migration protects divergent JSON', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'practice-question-files-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const privatePath = join(directory, 'practice.sqlite');
  const state = openStore(privatePath);
  for (const [overrides, error] of [
    [{ directory: '../other-project' }, /Starter project directory/],
    [{ revision: '' }, /Starter project revision/],
    [{ revision: '../other' }, /Starter project revision/],
    [{ entryFile: '../other-project/worker.py' }, /Starter project entry file/],
  ] as const) {
    assert.throws(() => state.addProblem({ ...project, starterProject: { ...project.starterProject, ...overrides } }), error);
  }
  assert.throws(() => state.addProblem({ ...problem, id: '../outside' }), /Invalid question file/);
  state.addProblem(problem);
  assert.throws(() => state.addProblem(problem), /EEXIST/);
  state.setCompanies(problem.id, ['Existing']);
  const path = join(directory, 'question-bank', problem.id + '.json');
  const saved = readFileSync(path, 'utf8');
  const json = JSON.parse(saved);
  writeFileSync(path, JSON.stringify({ ...json, id: 'other-id' }));
  assert.throws(() => state.getProblem(problem.id), /Invalid question file/);
  writeFileSync(path, saved);
  state.close();

  const legacy = new DatabaseSync(join(directory, 'questions.sqlite'));
  legacy.exec(legacySchema + 'PRAGMA application_id = 1347572034; PRAGMA user_version = 1;');
  legacy.prepare('INSERT INTO imported_problems VALUES (?, ?)').run(project.id, JSON.stringify(project));
  legacy.prepare('INSERT INTO imported_problems VALUES (?, ?)').run(problem.id, JSON.stringify({ ...problem, title: 'Different' }));
  legacy.close();
  const db = new DatabaseSync(privatePath);
  db.exec('PRAGMA user_version = 8');
  db.close();
  assert.throws(() => openStore(privatePath), /legacy question bank and JSON differ/);
  assert.deepEqual(readdirSync(join(directory, 'question-bank')), [problem.id + '.json']);
  assert.equal(readFileSync(path, 'utf8'), saved);
});

test('relocates legacy JSON without changing IDs, contents, or existing practice data', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'practice-question-relocation-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const privatePath = join(directory, 'practice.sqlite');
  const legacyDirectory = join(directory, 'questions');
  const bankDirectory = join(directory, 'question-bank');
  const companyFile = join(legacyDirectory, 'min-stack.json');
  const legacyFile = join(legacyDirectory, problem.id + '.json');
  const destination = join(bankDirectory, problem.id + '.json');
  const original = JSON.stringify({ version: 1, id: problem.id, companies: [], problem }) + '\n';
  mkdirSync(legacyDirectory);

  const initial = openStore(privatePath);
  initial.setCompanies('min-stack', ['Existing']);
  initial.saveDraft(problem.id, 'python', 'saved code');
  initial.close();
  writeFileSync(companyFile, JSON.stringify({ version: 1, id: 'min-stack', companies: ['Divergent'] }));
  writeFileSync(legacyFile, original);

  assert.throws(() => openStore(privatePath), /Question files differ for min-stack/);
  assert.equal(existsSync(destination), false);
  assert.equal(readFileSync(legacyFile, 'utf8'), original);
  writeFileSync(companyFile, JSON.stringify({ version: 1, id: 'min-stack', companies: ['Existing'] }));

  const relocated = openStore(privatePath);
  try {
    assert.deepEqual(relocated.getProblem(problem.id), problem);
    assert.equal(relocated.getDraft(problem.id, 'python'), 'saved code');
    assert.deepEqual(relocated.companies('min-stack'), ['Existing']);
    assert.equal(readFileSync(destination, 'utf8'), original);
    assert.deepEqual(readdirSync(legacyDirectory), []);
    relocated.deleteProblem(problem.id, false);
  } finally {
    relocated.close();
  }

  const reopened = openStore(privatePath);
  try {
    assert.equal(reopened.getProblem(problem.id), undefined);
  } finally {
    reopened.close();
  }
});
