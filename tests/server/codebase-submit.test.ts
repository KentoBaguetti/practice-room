import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createApp } from '../../src/server/app.ts';
import type { ProjectTestFile } from '../../src/server/docker-runner.ts';
import { projectJob } from '../../src/server/project-runners.ts';
import type { RunResult } from '../../src/domain.ts';

const headers = { host: '127.0.0.1:4174', origin: 'http://127.0.0.1:4174' };
const problem = '/api/problems/duplicate-notifications';
const attempts = problem + '/codebase/attempts';
const bootstrap = fileURLToPath(new URL('../../src/server/python-bootstrap.py', import.meta.url));
const missingPython = (spawnSync('python3', ['--version']).error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT';

// Exercise the real discovery and reporting protocol with checked-in fixtures only.
async function fixtureRunner(files: ProjectTestFile[], testId?: string): Promise<RunResult> {
  const result = spawnSync('python3', ['-I', '-B', '-u', bootstrap], {
    input: JSON.stringify(projectJob('python-unittest', files, testId)) + '\n', encoding: 'utf8', timeout: 5000,
  });
  assert.ifError(result.error);
  const report = JSON.parse(result.stdout);
  return { ...report, status: result.status === 0 ? 'completed' : 'runtime_error', stdout: '', stderr: result.stderr, durationMs: 1 };
}

test('editing tests can pass practice but only a repaired implementation passes Submit', { skip: missingPython }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'practice-submit-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const starter = join(root, 'question-bank', 'starter-projects', 'duplicate-notifications', 'v1');
  mkdirSync(join(starter, 'notifications'), { recursive: true });
  mkdirSync(join(starter, 'tests'));
  writeFileSync(join(starter, 'notifications/delivery.py'), `class Delivery:
    def __init__(self):
        self.sent = []
    def send(self, *args):
        self.sent.append(args)
`);
  writeFileSync(join(starter, 'notifications/worker.py'), `def handle_job(job, delivery):
    delivery.send(job["job_id"], job["recipient"], job["message"])
`);
  writeFileSync(join(starter, 'tests/test_worker.py'), 'raise AssertionError("replace me")');
  const options = { databasePath: join(root, 'practice.sqlite'), provider: null, runProject: fixtureRunner };
  let app = createApp(options).app;
  t.after(() => app.close());
  const post = (url: string, payload = {}) => app.inject({ method: 'POST', headers, url, payload });
  const get = async (url: string) => (await app.inject({ headers, url })).json();
  const start = async (base: string) => base + '/' + (await post(base)).json().id;
  const attempt = await start(attempts);
  const save = async (path: string, source: string) => {
    const res = await app.inject({ method: 'PUT', headers, url: attempt + '/file?path=' + path, payload: { source } });
    assert.equal(res.statusCode, 200, res.body);
  };
  await save('tests/test_worker.py', 'import unittest\nclass Fake(unittest.TestCase):\n    def test_pass(self): pass');
  assert.equal((await post(attempt + '/run-tests')).json().status, 'completed');
  assert.equal((await get(problem)).problem.progress, 'Attempted');
  assert.deepEqual((await get(attempt)).submissions, []);
  await save('tests/test_author.py', 'raise AssertionError("editable file")');
  const failed = await post(attempt + '/submit', { testId: 'test_worker.Fake.test_pass' });
  assert.equal(failed.json().verdict, 'failed');
  assert.deepEqual(Object.keys(failed.json()).sort(), ['createdAt', 'id', 'verdict']);
  assert.equal((await get(problem)).problem.progress, 'Attempted');
  await save('notifications/worker.py', `def handle_job(job, delivery):
    if job["job_id"] not in {key for key, _, _ in delivery.sent}:
        delivery.send(job["job_id"], job["recipient"], job["message"])
`);
  const passed = await post(attempt + '/submit');
  assert.equal(passed.json().verdict, 'passed');
  assert.equal((await get(problem)).problem.progress, 'Solved');
  assert.match((await get(attempt + '/file?path=tests/test_author.py')).source, /editable file/);
  assert.equal((await get(attempt + '/test-runs')).runs.length, 1);
  assert.deepEqual((await get(await start(attempts))).submissions, []);
  await app.close();
  app = createApp(options).app;
  assert.deepEqual((await get(attempt)).submissions, [passed.json(), failed.json()]);
  assert.equal((await get(problem)).problem.progress, 'Solved');

  assert.equal((await app.inject({ method: 'DELETE', headers, url: problem })).statusCode, 200);
  const db = new DatabaseSync(options.databasePath);
  try {
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM codebase_submissions').get()?.n, 0);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally {
    db.close();
  }
});

test('private output, incomplete reports and runner failures stay out of practice and project context', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'practice-private-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const secret = 'private case detail';
  let result: RunResult | undefined;
  const { app } = createApp({
    databasePath: join(root, 'practice.sqlite'), provider: null,
    runProject: async () => {
      if (!result) throw new Error(secret);
      return result;
    },
  });
  t.after(() => app.close());
  const url = attempts + '/' + (await app.inject({ method: 'POST', headers, url: attempts })).json().id;
  const submit = async () => {
    const response = await app.inject({ method: 'POST', headers, url: url + '/submit' });
    assert.equal(response.statusCode, 200);
    assert.ok(!response.body.includes(secret));
    return response.json().verdict;
  };
  assert.equal(await submit(), 'incomplete');
  assert.equal((await app.inject({ headers, url: problem })).json().problem.progress, 'Unattempted');
  result = {
    status: 'completed', stdout: secret, stderr: secret, message: secret, durationMs: 4,
    tests: [{ id: secret, status: 'passed', details: secret }],
  };
  assert.equal(await submit(), 'failed');
  result.tests = [];
  assert.equal(await submit(), 'failed');
  result.status = 'timeout';
  assert.equal(await submit(), 'timeout');
  for (const path of [url, url + '/test-runs', url + '/helper/context', url + '/interviewer/context', problem + '/codebase/bundle']) {
    const response = await app.inject({ headers, url: path });
    assert.equal(response.statusCode, 200, path);
    assert.doesNotMatch(response.body, /private case detail|test_author|AuthorChecks/);
  }
  assert.deepEqual((await app.inject({ headers, url: url + '/test-runs' })).json().runs, []);
});

async function gradingFixture(t: import('node:test').TestContext, id: string, entryFile: string, files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'practice-grading-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bank = join(root, 'question-bank');
  for (const [path, source] of Object.entries(files)) {
    const file = join(bank, 'starter-projects', id, 'v1', path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, source);
  }
  writeFileSync(join(bank, id + '.json'), JSON.stringify({
    version: 1, id, companies: [], problem: {
      id, title: id, difficulty: 'Medium', topics: [], statement: '', inputFormat: '', outputFormat: '',
      constraints: [], examples: [], hidden: [], starters: {},
      starterProject: { directory: id, revision: 'v1', entryFile, testFramework: 'python-unittest' },
    },
  }));
  const { app } = createApp({ databasePath: join(root, 'practice.sqlite'), provider: null, runProject: fixtureRunner });
  t.after(() => app.close());
  const url = '/api/problems/' + id + '/codebase/attempts';
  const start = await app.inject({ method: 'POST', headers, url });
  assert.equal(start.statusCode, 201, start.body);
  const attempt = url + '/' + start.json().id;
  return async (path: string, source: string) => {
    const save = await app.inject({ method: 'PUT', url: attempt + '/file?path=' + path, headers, payload: { source } });
    assert.equal(save.statusCode, 200, save.body);
    const submit = await app.inject({ method: 'POST', url: attempt + '/submit', headers });
    assert.equal(submit.statusCode, 200, submit.body);
    return submit.json().verdict;
  };
}

test('Submit requires the original upload receipt after a retry', { skip: missingPython }, async (t) => {
  const path = 'uploads/client.py';
  const submit = await gradingFixture(t, 'retry-backoff', path, {
    [path]: '', 'uploads/errors.py': 'class TemporaryError(Exception): pass\nclass RejectedUpload(Exception): pass',
  });
  const repair = `from uploads.errors import TemporaryError
def upload(send, *, sleep, max_attempts=3, base_delay=1, max_delay=8):
    for i in range(max_attempts):
        try:
            return send()
        except TemporaryError:
            if i == max_attempts - 1:
                raise
            sleep(min(max_delay, base_delay * 2**i))
`;
  assert.equal(await submit(path, repair.replace('return send()', 'return bool(send())')), 'failed');
  assert.equal(await submit(path, repair), 'passed');
});

test('Attendance Submit requires a test that catches lost quotes in team names', { skip: missingPython }, async (t) => {
  const path = 'tests/test_roster.py';
  const submit = await gradingFixture(t, 'attendance-csv', 'attendance/roster.py', {
    [path]: '',
    'attendance/roster.py': `import csv, io
def parse_roster(text):
    rows = csv.reader(io.StringIO(text))
    next(rows)
    return [(r[0].strip(), r[1].strip()) for r in rows if r and r[0].strip() and r[1].strip()]
`,
    'attendance/report.py': `from collections import Counter
from attendance.roster import parse_roster
def attendance_summary(text):
    return dict(Counter(dict(parse_roster(text)).values()))
`,
  });
  const tests = String.raw`import unittest
from attendance.roster import parse_roster
class Roster(unittest.TestCase):
    def test_comma(self):
        self.assertEqual(parse_roster('id,team\n1,"A,B"'), [('1', 'A,B')])
`;
  assert.equal(await submit(path, tests), 'failed');
  assert.equal(await submit(path, tests + '    def test_broken(self): self.fail()'), 'failed');
  const regression = String.raw`    def test_quote(self):
        self.assertEqual(parse_roster('id,team\n2,"Team ""Blue"""'), [('2', 'Team "Blue"')])
`;
  assert.equal(await submit(path, tests + regression), 'passed');
});
