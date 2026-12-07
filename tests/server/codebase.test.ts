import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { CodebaseAttempt, CodebaseWorkspace, ProblemSummary } from '../../src/domain.ts';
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
    const saved = await app.inject({ method: 'PUT', url: firstUrl + worker, headers, payload: { source: '# edited' } });
    assert.equal(saved.statusCode, 200, saved.body);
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
  } finally {
    await reopened.close();
  }
});
