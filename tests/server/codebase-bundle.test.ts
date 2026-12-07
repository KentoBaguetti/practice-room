import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createApp } from '../../src/server/app.ts';
import { openStore } from '../../src/server/store.ts';

type Bundle = {
  format: string;
  version: number;
  question: {
    id: string;
    title: string;
    topics: string[];
    companies: string[];
    starterProject: { directory: string; revision: string; aiAssisted: boolean };
  };
  files: { path: string; source: string }[];
};

const headers = { host: '127.0.0.1:4174', origin: 'http://127.0.0.1:4174' };
const sourceProblem = '/api/problems/duplicate-notifications';
const bundlePath = sourceProblem + '/codebase/bundle';
const uploadPath = '/api/codebase/bundles';

test('round-trips a codebase starter revision and keeps private attempts outside the bundle', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'practice-bundles-'));
  const { app } = createApp({ databasePath: join(directory, 'practice.sqlite'), importAgent: null, interviewAgent: null });
  t.after(async () => {
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const starter = join(directory, 'question-bank', 'starter-projects', 'duplicate-notifications', 'v1');
  const shippedStarter = fileURLToPath(new URL(
    '../../data/question-bank/starter-projects/duplicate-notifications/v1/',
    import.meta.url,
  ));
  cpSync(shippedStarter, starter, { recursive: true });
  writeFileSync(join(starter, '.env'), 'PRIVATE_HIDDEN=1');
  symlinkSync(join(starter, '.env'), join(starter, 'linked.txt'));

  const companies = await app.inject({
    method: 'PATCH', url: sourceProblem + '/companies', headers, payload: { companies: ['Example Co'] },
  });
  assert.equal(companies.statusCode, 200, companies.body);
  const attempt = await app.inject({ method: 'POST', url: sourceProblem + '/codebase/attempts', headers });
  assert.equal(attempt.statusCode, 201, attempt.body);
  const filePath = '/file?path=notifications%2Fworker.py';
  const saved = await app.inject({
    method: 'PUT', url: sourceProblem + '/codebase/attempts/' + attempt.json().id + filePath,
    headers, payload: { source: '# private candidate work' },
  });
  assert.equal(saved.statusCode, 200, saved.body);

  const exported = await app.inject({ url: bundlePath, headers });
  assert.equal(exported.statusCode, 200, exported.body);
  assert.equal(exported.headers['content-disposition'], 'attachment; filename="duplicate-notifications.codebase.json"');
  assert.doesNotMatch(exported.body, /private candidate work|PRIVATE_HIDDEN|linked\.txt/);
  const bundle = exported.json<Bundle>();
  assert.equal(bundle.format, 'practice-room-codebase');
  assert.equal(bundle.version, 1);
  assert.equal(bundle.question.id, 'duplicate-notifications');
  assert.deepEqual(bundle.question.companies, ['Example Co']);
  assert.equal(bundle.question.starterProject.aiAssisted, true);
  assert.equal(bundle.files.length, 4);

  const copy = structuredClone(bundle);
  copy.question.id = 'shared-notifications';
  copy.question.topics = ['Array', ' arrays ', 'BFS'];
  const imported = await app.inject({ method: 'POST', url: uploadPath, headers, payload: copy });
  assert.equal(imported.statusCode, 201, imported.body);
  assert.equal(imported.json().id, 'shared-notifications');
  const copiedProblem = '/api/problems/' + imported.json().id;
  const copiedAttempt = await app.inject({ method: 'POST', url: copiedProblem + '/codebase/attempts', headers });
  assert.equal(copiedAttempt.statusCode, 201, copiedAttempt.body);
  assert.equal(copiedAttempt.json().revision, 'v1');
  const starterFile = await app.inject({ url: copiedProblem + '/codebase/attempts/' + copiedAttempt.json().id + filePath, headers });
  assert.equal(starterFile.json().source, bundle.files.find(({ path }) => path === 'notifications/worker.py')?.source);

  const editedCopy = structuredClone(copy);
  editedCopy.files = editedCopy.files.map(({ path, source }) => ({
    path, source: path === 'notifications/worker.py' ? '# different starter' : source,
  }));
  const duplicate = await app.inject({ method: 'POST', url: uploadPath, headers, payload: editedCopy });
  assert.equal(duplicate.statusCode, 201, duplicate.body);
  assert.notEqual(duplicate.json().id, imported.json().id);
  const [first, second] = await Promise.all([copiedProblem, '/api/problems/' + duplicate.json().id].map(async (url) =>
    (await app.inject({ url: url + '/codebase/bundle', headers })).json<Bundle>(),
  ));
  assert.notEqual(first.question.starterProject.directory, second.question.starterProject.directory);
  assert.deepEqual(first.question.topics, ['Arrays', 'Breadth-first search']);
  assert.deepEqual(first.files, bundle.files);
  assert.deepEqual(second.files, editedCopy.files);
});

test('rejects invalid bundle metadata and files before publishing anything', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'practice-invalid-bundles-'));
  const { app } = createApp({ databasePath: join(directory, 'practice.sqlite'), importAgent: null, interviewAgent: null });
  t.after(async () => {
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const original = (await app.inject({ url: bundlePath, headers })).json<Bundle>();
  for (const change of [
    (bundle: Bundle) => { bundle.version = 2; },
    (bundle: Bundle) => { bundle.question.starterProject.revision = '../other'; },
    (bundle: Bundle) => { bundle.files[0].path = '../outside.txt'; },
    (bundle: Bundle) => { bundle.files[0].path = '.hidden'; },
    (bundle: Bundle) => { bundle.files[0].source = 'before\u0000after'; },
    (bundle: Bundle) => {
      bundle.files.find(({ path }) => path === 'tests/test_worker.py')!.path = 'tests/test_helpers/utils.py';
    },
    (bundle: Bundle) => { bundle.files.push({ path: 'README.MD', source: '' }); },
    (bundle: Bundle) => { bundle.files.push({ path: 'Notifications/extra.py', source: '' }); },
    (bundle: Bundle) => { bundle.files[0].source = 'x'.repeat(64 * 1024 + 1); },
    (bundle: Bundle) => { bundle.files = bundle.files.filter(({ path }) => path !== 'notifications/worker.py'); },
  ]) {
    const candidate = structuredClone(original);
    change(candidate);
    const failed = await app.inject({ method: 'POST', url: uploadPath, headers, payload: candidate });
    assert.equal(failed.statusCode, 400, failed.body);
  }
  assert.deepEqual(readdirSync(join(directory, 'question-bank')), []);
  assert.equal(existsSync(join(directory, 'outside.txt')), false);
});

test('deleting a codebase removes its attempts and only removes the bundle after its last reference', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'practice-delete-bundle-'));
  const databasePath = join(directory, 'practice.sqlite');
  const { app } = createApp({ databasePath, importAgent: null, interviewAgent: null });
  t.after(async () => {
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const bundle = (await app.inject({ url: bundlePath, headers })).json<Bundle>();
  bundle.question.id = 'shared-notifications';
  const imported = await app.inject({ method: 'POST', url: uploadPath, headers, payload: bundle });
  assert.equal(imported.statusCode, 201, imported.body);
  const id = imported.json().id as string;
  const copiedProblem = '/api/problems/' + id;
  const attempt = await app.inject({ method: 'POST', url: copiedProblem + '/codebase/attempts', headers });
  assert.equal(attempt.statusCode, 201, attempt.body);
  const attemptPath = join(directory, 'codebase-attempts', attempt.json().id);
  const store = openStore(databasePath);
  t.after(() => store.close());
  const problem = store.getProblem(id)!;
  const starterPath = join(directory, 'question-bank', 'starter-projects', problem.starterProject!.directory);
  assert.ok(existsSync(attemptPath));
  assert.ok(existsSync(starterPath));
  store.addProblem({ ...problem, id: 'other-copy' });

  assert.equal((await app.inject({ method: 'DELETE', url: copiedProblem, headers })).statusCode, 200);
  assert.deepEqual(store.codebaseAttempts(id), []);
  assert.equal(existsSync(attemptPath), false);
  assert.ok(existsSync(starterPath));
  assert.equal((await app.inject({ url: '/api/problems/other-copy/codebase/bundle', headers })).statusCode, 200);

  const removeLast = () => app.inject({ method: 'DELETE', url: '/api/problems/other-copy', headers });
  const db = new DatabaseSync(databasePath);
  try {
    db.exec(`
      CREATE TRIGGER reject_bundle_deletion BEFORE DELETE ON codebase_attempts
      BEGIN SELECT RAISE(ROLLBACK, 'fixture deletion failure'); END;
    `);
    const lastAttempt = await app.inject({ method: 'POST', url: '/api/problems/other-copy/codebase/attempts', headers });
    assert.equal(lastAttempt.statusCode, 201, lastAttempt.body);
    const lastAttemptPath = join(directory, 'codebase-attempts', lastAttempt.json().id);
    const failed = await removeLast();
    assert.equal(failed.statusCode, 500);
    assert.match(failed.json().message, /fixture deletion failure/);
    assert.ok(existsSync(starterPath));
    assert.ok(existsSync(lastAttemptPath));
    assert.equal(store.codebaseAttempts('other-copy').length, 1);

    db.exec('DROP TRIGGER reject_bundle_deletion');
    assert.equal((await removeLast()).statusCode, 200);
    assert.equal(existsSync(lastAttemptPath), false);
  } finally {
    db.close();
  }
  assert.equal(existsSync(starterPath), false);
  const reimported = await app.inject({ method: 'POST', url: uploadPath, headers, payload: bundle });
  assert.equal(reimported.statusCode, 201, reimported.body);
  assert.equal(reimported.json().id, id);
});
