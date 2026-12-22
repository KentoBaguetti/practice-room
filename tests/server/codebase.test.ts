import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import type { CodebaseAttempt, CodebaseWorkspace, ProblemSummary, RunStatus } from '../../src/domain.ts';
import type { ProjectTestFile } from '../../src/server/docker-runner.ts';
import { createApp } from '../../src/server/app.ts';

test('opens, saves, isolates, and resumes codebase attempts', async (t) => {
  const data = mkdtempSync(join(tmpdir(), 'practice-codebase-'));
  t.after(() => rmSync(data, { recursive: true, force: true }));
  const runs: ProjectTestFile[][] = [];
  const options = {
    databasePath: join(data, 'practice.sqlite'), importAgent: null, interviewAgent: null,
    async runProject(files: ProjectTestFile[]) {
      runs.push(files);
      return { status: 'completed' as const, stdout: '', stderr: 'OK', durationMs: 1 };
    },
  };
  const app = createApp(options).app;
  const headers = { host: '127.0.0.1:4174', origin: 'http://127.0.0.1:4174' };
  const problemUrl = '/api/problems/duplicate-notifications';
  const attemptsUrl = problemUrl + '/codebase/attempts';
  const worker = '/file?path=notifications%2Fworker.py';
  let first: CodebaseAttempt;
  let second: CodebaseAttempt;

  try {
    const library = (await app.inject({ url: '/api/problems', headers })).json<ProblemSummary[]>();
    const problem = library.find(({ id }) => id === 'duplicate-notifications');
    assert.equal(problem?.format, 'codebase');
    assert.equal(problem?.aiAssisted, true);
    assert.equal(library.find(({ id }) => id === 'pair-sum')?.aiAssisted, undefined);

    const initial = (await app.inject({ url: problemUrl, headers })).json<CodebaseWorkspace>();
    assert.deepEqual(initial.attempts, []);
    assert.equal(initial.problem.canRunTests, true);

    const created = await app.inject({ method: 'POST', url: attemptsUrl, headers });
    assert.equal(created.statusCode, 201, created.body);
    first = created.json<CodebaseAttempt>();
    assert.equal(first.entryFile, 'notifications/worker.py');
    const firstUrl = attemptsUrl + '/' + first.id;
    const { files } = (await app.inject({ url: firstUrl, headers })).json();
    assert.deepEqual(files, ['README.md', 'notifications/delivery.py', 'notifications/worker.py', 'tests/test_worker.py']);

    const original = (await app.inject({ url: firstUrl + worker, headers })).json().source;
    assert.match(original, /delivery.send/);
    const libraryProblem = async () => (await app.inject({ url: '/api/problems', headers })).json<ProblemSummary[]>()
      .find(({ id }) => id === 'duplicate-notifications')!;
    await app.inject({ method: 'PUT', url: firstUrl + worker, headers, payload: { source: original } });
    assert.equal((await libraryProblem()).progress, 'Unattempted');
    assert.equal((await libraryProblem()).resume, undefined);
    const saved = await app.inject({ method: 'PUT', url: firstUrl + worker, headers, payload: { source: '# edited' } });
    assert.equal(saved.statusCode, 200, saved.body);
    const edited = await libraryProblem();
    assert.equal(edited.progress, 'In progress');
    assert.equal(edited.resume?.attemptId, first.id);
    assert.equal((await app.inject({ url: firstUrl + worker, headers })).json().source, '# edited');
    assert.deepEqual((await app.inject({ url: firstUrl + '/changes', headers })).json().changes,
      [{ path: 'notifications/worker.py', status: 'modified' }]);
    assert.deepEqual((await app.inject({
      url: firstUrl + '/changes/file?path=notifications%2Fworker.py', headers,
    })).json(), { original, modified: '# edited' });
    assert.equal((await app.inject({
      url: firstUrl + '/changes/file?path=..%2Fpractice.sqlite', headers,
    })).statusCode, 404);

    const other = await app.inject({ method: 'POST', url: attemptsUrl, headers });
    assert.equal(other.statusCode, 201);
    second = other.json<CodebaseAttempt>();
    assert.notEqual(second.id, first.id);
    const secondUrl = attemptsUrl + '/' + second.id;
    assert.equal((await app.inject({ url: secondUrl + worker, headers })).json().source, original);
    assert.deepEqual((await app.inject({ url: secondUrl + '/changes', headers })).json().changes, []);
    assert.deepEqual((await libraryProblem()).resume, edited.resume);

    symlinkSync(options.databasePath, join(data, 'codebase-attempts', first.id, 'linked.sqlite'));
    for (const path of ['../practice.sqlite', 'linked.sqlite']) {
      const url = firstUrl + '/file?path=' + encodeURIComponent(path);
      assert.equal((await app.inject({ url, headers })).statusCode, 404);
      assert.equal((await app.inject({ method: 'PUT', url, headers, payload: { source: 'blocked' } })).statusCode, 404);
    }
    const wrongProblem = '/api/problems/pair-sum/codebase/attempts/' + first.id;
    assert.equal((await app.inject({ url: wrongProblem + worker, headers })).statusCode, 404);
    assert.equal((await app.inject({ method: 'POST', url: wrongProblem + '/run-tests', headers })).statusCode, 404);
    const result = await app.inject({ method: 'POST', url: firstUrl + '/run-tests', headers });
    assert.equal(result.statusCode, 200, result.body);
    assert.equal(result.json().status, 'completed');
    assert.deepEqual((await libraryProblem()).resume, edited.resume);
    assert.equal(runs.length, 1);
    assert.deepEqual(runs[0].map(({ path }) => path), files);
    assert.equal(runs[0].find(({ path }) => path === 'notifications/worker.py')?.source, '# edited');
    assert.equal((await app.inject({ url: problemUrl + '/interview', headers })).statusCode, 404);
  } finally {
    await app.close();
  }

  const reopened = createApp(options).app;
  try {
    const workspace = (await reopened.inject({ url: problemUrl, headers })).json<CodebaseWorkspace>();
    assert.deepEqual(workspace.attempts, [second, first]);
    assert.equal(workspace.problem.progress, 'In progress');
    assert.equal(workspace.problem.resume?.attemptId, first.id);
    assert.equal(workspace.problem.resume?.attemptNumber, 1);
    const file = await reopened.inject({ url: attemptsUrl + '/' + first.id + worker, headers });
    assert.equal(file.json().source, '# edited');

    const localStarter = join(data, 'question-bank', 'starter-projects', 'duplicate-notifications', 'v1', 'notifications');
    mkdirSync(localStarter, { recursive: true });
    writeFileSync(join(localStarter, 'worker.py'), '# from the configured question bank');
    const local = await reopened.inject({ method: 'POST', url: attemptsUrl, headers });
    assert.equal(local.statusCode, 201, local.body);
    const localFile = await reopened.inject({ url: attemptsUrl + '/' + local.json<CodebaseAttempt>().id + worker, headers });
    assert.equal(localFile.json().source, '# from the configured question bank');
    const existingFile = await reopened.inject({ url: attemptsUrl + '/' + first.id + worker, headers });
    assert.equal(existingFile.json().source, '# edited');

    // A missing directory cannot be resumed. Keep the remaining attempts intact.
    rmSync(join(data, 'codebase-attempts', first.id), { recursive: true });
    const missing = (await reopened.inject({ url: problemUrl, headers })).json<CodebaseWorkspace>();
    assert.equal(missing.problem.resume, undefined);
    assert.ok(missing.attempts.some(({ id }) => id === second.id));
  } finally {
    await reopened.close();
  }
});

test('edits an attempt file tree and persists project test history across restarts', async () => {
  const data = mkdtempSync(join(tmpdir(), 'practice-codebase-history-'));
  let forcedStatus: RunStatus | undefined;
  const options = {
    databasePath: join(data, 'practice.sqlite'), importAgent: null, interviewAgent: null,
    async runProject(files: ProjectTestFile[]) {
      const passed = files.some(({ path }) => path === 'new/helpers.py');
      return {
        status: forcedStatus ?? (passed ? 'completed' : 'runtime_error'),
        stdout: '', stderr: '', durationMs: 1,
        tests: forcedStatus ? [] : [{ id: 'test_example', status: passed ? 'passed' as const : 'failed' as const }],
      };
    },
  };
  let app = createApp(options).app;
  const headers = { host: '127.0.0.1:4174', origin: 'http://127.0.0.1:4174' };
  const problem = '/api/problems/duplicate-notifications';
  try {
    const started = await app.inject({ method: 'POST', url: problem + '/codebase/attempts', headers });
    assert.equal(started.statusCode, 201, started.body);
    const id = started.json().id as string;
    const url = problem + '/codebase/attempts/' + id;
    const progress = async () => (await app.inject({ url: problem, headers })).json().problem.progress;
    const file = (path: string) => url + '/file?path=' + encodeURIComponent(path);
    const save = (path: string, source: string) => app.inject({ method: 'PUT', url: file(path), headers, payload: { source } });
    const run = (testId?: string) => app.inject({
      method: 'POST', url: url + '/run-tests', headers, payload: testId ? { testId } : {},
    });
    assert.equal(await progress(), 'Unattempted');
    forcedStatus = 'runner_error';
    assert.equal((await run()).json().status, 'runner_error');
    assert.equal(await progress(), 'Unattempted');
    forcedStatus = 'timeout';
    assert.equal((await run()).json().status, 'timeout');
    assert.equal(await progress(), 'Attempted');
    assert.equal((await app.inject({ url: problem, headers })).json().problem.resume.attemptId, id);
    forcedStatus = 'output_limit';
    assert.equal((await run()).json().status, 'output_limit');
    forcedStatus = undefined;
    assert.equal((await run()).json().status, 'runtime_error');
    assert.equal(await progress(), 'Attempted');
    const outside = join(data, 'outside');
    mkdirSync(outside);
    symlinkSync(outside, join(data, 'codebase-attempts', id, 'linked'));
    assert.equal((await save('linked/blocked.py', 'pass')).statusCode, 404);
    assert.equal((await save('new/large.py', 'x'.repeat(65537))).statusCode, 400);
    for (let i = 0; i < 15; i++) {
      assert.equal((await save('bulk/' + i + '.txt', 'x'.repeat(65536))).statusCode, 200);
    }
    assert.equal((await save('bulk/overflow.txt', 'x'.repeat(65536))).statusCode, 413);
    assert.equal((await app.inject({ url: file('bulk/overflow.txt'), headers })).statusCode, 404);
    for (let i = 0; i < 15; i++) {
      assert.equal((await app.inject({ method: 'DELETE', url: file('bulk/' + i + '.txt'), headers })).statusCode, 200);
    }
    const createFile = (source: string) => app.inject({
      method: 'PUT', url: file('new/helpers.py'), headers: { ...headers, 'if-none-match': '*' }, payload: { source },
    });
    assert.equal((await createFile('pass\n')).statusCode, 200);
    assert.equal((await createFile('')).statusCode, 412);
    assert.equal((await app.inject({ url: file('new/helpers.py'), headers })).json().source, 'pass\n');
    assert.deepEqual((await app.inject({ url: url + '/changes', headers })).json().changes,
      [{ path: 'new/helpers.py', status: 'added' }]);
    assert.equal((await save('NEW/other.py', 'pass')).statusCode, 409);
    assert.equal((await save('new/HELPERS.py', 'pass')).statusCode, 409);
    assert.equal((await save('new/café.py', 'pass')).statusCode, 200);
    assert.equal((await save('new/café.py', 'pass')).statusCode, 409);
    assert.equal((await app.inject({ method: 'DELETE', url: file('new/café.py'), headers })).statusCode, 200);
    const legacy = join(data, 'codebase-attempts', id, 'legacy.txt');
    writeFileSync(legacy, Buffer.alloc(1024 * 1024 + 1));
    assert.equal((await save('new/helpers.py', 'pass')).statusCode, 200);
    assert.equal((await save('legacy.txt', 'fixed')).statusCode, 200);
    assert.equal((await app.inject({ method: 'DELETE', url: file('legacy.txt'), headers })).statusCode, 200);
    assert.equal((await run('test_example')).json().status, 'completed');
    assert.equal(await progress(), 'Attempted');
    assert.equal((await run()).json().status, 'completed');
    assert.equal(await progress(), 'Attempted');
    assert.equal((await app.inject({ url: problem, headers })).json().problem.resume?.attemptId, id);

    assert.equal((await app.inject({ method: 'DELETE', url: file('new/helpers.py'), headers })).statusCode, 200);
    assert.equal((await app.inject({ url: file('new/helpers.py'), headers })).statusCode, 404);
    assert.equal((await save('NEW', 'replacement')).statusCode, 200);
    assert.equal((await app.inject({ method: 'DELETE', url: file('NEW'), headers })).statusCode, 200);
    assert.equal((await app.inject({ method: 'DELETE', url: file('notifications/worker.py'), headers })).statusCode, 200);
    assert.deepEqual((await app.inject({ url: url + '/changes', headers })).json().changes,
      [{ path: 'notifications/worker.py', status: 'deleted' }]);

    await app.close();
    app = createApp(options).app;
    assert.equal(await progress(), 'Attempted');
    const history = (await app.inject({ url: url + '/test-runs', headers })).json().runs;
    assert.deepEqual(history.map(({ testId, verdict }: { testId: string | null; verdict: string }) => [testId, verdict]),
      [[null, 'passed'], ['test_example', 'passed'], [null, 'failed'], [null, 'failed'], [null, 'failed'], [null, 'incomplete']]);
    assert.equal(history[0].result.tests[0].status, 'passed');
    assert.equal((await app.inject({ method: 'DELETE', url: problem, headers })).statusCode, 200);
    assert.equal((await app.inject({ url: url + '/test-runs', headers })).statusCode, 404);
    const db = new DatabaseSync(options.databasePath);
    try {
      assert.equal(db.prepare('SELECT COUNT(*) AS count FROM codebase_test_runs').get()?.count, 0);
      assert.equal(db.prepare('SELECT COUNT(*) AS count FROM practice_activity').get()?.count, 0);
    } finally {
      db.close();
    }
  } finally {
    await app.close();
    rmSync(data, { recursive: true, force: true });
  }
});
