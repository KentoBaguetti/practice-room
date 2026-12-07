import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { ProjectTestCaseResult } from '../../src/domain.ts';
import { createApp } from '../../src/server/app.ts';

const bootstrap = fileURLToPath(new URL('../../src/server/python-bootstrap.py', import.meta.url));
const missingPython = (spawnSync('python3', ['--version']).error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT';
const project = {
  phase: 'project', language: 'python',
  files: [{ path: 'tests/test_sample.py', source: `import unittest

class Sample(unittest.TestCase):
    def test_pass(self):
        print('candidate log')
        self.assertTrue(True)

    def test_fail(self):
        self.assertEqual(1, 2)

    @unittest.skip('deliberately skipped')
    def test_skip(self):
        pass

    def test_subtest(self):
        with self.subTest(value=3):
            self.assertEqual(3, 4)

class Broken(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        raise ValueError('invalid fixture')

    def test_unreachable(self):
        pass
` }],
};

function executeProject(testId?: string) {
  const result = spawnSync('python3', ['-I', '-B', '-u', bootstrap], {
    input: JSON.stringify({ ...project, testId }) + '\n', encoding: 'utf8', timeout: 5000,
  });
  assert.ifError(result.error);
  const report: { tests: ProjectTestCaseResult[]; message?: string } = JSON.parse(result.stdout);
  return { report, exitCode: result.status, logs: result.stderr };
}

test('Python reports test results and reruns IDs from the discovered suite', { skip: missingPython }, () => {
  const full = executeProject();
  assert.equal(full.exitCode, 1);
  assert.match(full.logs, /candidate log/);
  const cases = new Map(full.report.tests.map((result) => [result.id, result]));
  assert.equal(cases.get('test_sample.Sample.test_pass')?.status, 'passed');
  assert.equal(cases.get('test_sample.Sample.test_fail')?.status, 'failed');
  assert.match(cases.get('test_sample.Sample.test_fail')?.details ?? '', /AssertionError: 1 != 2/);
  assert.match(cases.get('test_sample.Sample.test_subtest')?.details ?? '', /AssertionError: 3 != 4/);
  assert.equal(cases.get('test_sample.Sample.test_skip')?.status, 'skipped');
  const fixture = full.report.tests.find((result) => result.rerunnable === false);
  assert.equal(fixture?.status, 'error');
  assert.match(fixture?.details ?? '', /invalid fixture/);

  const one = executeProject('test_sample.Sample.test_pass');
  assert.equal(one.exitCode, 0);
  assert.deepEqual(one.report.tests, [{ id: 'test_sample.Sample.test_pass', status: 'passed' }]);
  const missing = executeProject('test_sample.Sample.test_absent');
  assert.equal(missing.exitCode, 1);
  assert.deepEqual(missing.report.tests, []);
  assert.match(missing.report.message ?? '', /no longer in the suite/);
});

test('the codebase route validates and passes through an individual test ID', async (t) => {
  const data = mkdtempSync(join(tmpdir(), 'practice-project-tests-'));
  const passedIds: Array<string | undefined> = [];
  const { app } = createApp({
    databasePath: join(data, 'practice.sqlite'), importAgent: null, interviewAgent: null,
    async runProject(_files, id) {
      passedIds.push(id);
      return { status: 'completed', stdout: '', stderr: '', durationMs: 1, tests: [] };
    },
  });
  t.after(async () => {
    await app.close();
    rmSync(data, { recursive: true, force: true });
  });

  const endpoint = '/api/problems/duplicate-notifications/codebase/attempts';
  const headers = { host: '127.0.0.1:4174', origin: 'http://127.0.0.1:4174' };
  const attempt = await app.inject({ method: 'POST', url: endpoint, headers });
  assert.equal(attempt.statusCode, 201, attempt.body);
  const url = endpoint + '/' + attempt.json().id + '/run-tests';

  const invalid = await app.inject({ method: 'POST', url, headers, payload: { testId: ['bad'] } });
  assert.equal(invalid.statusCode, 400, invalid.body);
  const all = await app.inject({ method: 'POST', url, headers });
  assert.equal(all.statusCode, 200, all.body);
  const testId = 'test_sample.Sample.test_pass';
  const selected = await app.inject({ method: 'POST', url, headers, payload: { testId } });
  assert.equal(selected.statusCode, 200, selected.body);
  assert.deepEqual(selected.json().tests, []);
  assert.deepEqual(passedIds, [undefined, testId]);
});

test('Python discovery accepts a configured relative directory and rejects paths outside the project', { skip: missingPython }, () => {
  function run(directory: string) {
    return spawnSync('python3', ['-I', '-B', '-u', bootstrap], {
      input: JSON.stringify({ ...project, discovery: { directory, pattern: 'test_*.py' } }) + '\n',
      encoding: 'utf8', timeout: 5000,
    });
  }

  const valid = run('tests');
  assert.ok(JSON.parse(valid.stdout).tests.length > 0);
  for (const directory of ['/tmp', '../tests', 'tests/../tests', '', 'tests\\other']) {
    const rejected = run(directory);
    assert.notEqual(rejected.status, 0);
    assert.match(rejected.stderr, /Expected a project-relative test directory/);
  }
});
