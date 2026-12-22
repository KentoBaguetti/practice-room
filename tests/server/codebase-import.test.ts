import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../../src/server/app.ts';

test('previews and imports a versioned codebase exercise with optional AI and tests', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'practice-codebase-import-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const { app } = createApp({ databasePath: join(directory, 'practice.sqlite'), importAgent: null, interviewAgent: null });
  t.after(() => app.close());
  const headers = { host: '127.0.0.1:4174', origin: 'http://127.0.0.1:4174' };
  assert.equal((await app.inject({
    method: 'POST', url: '/api/import/codebase/generate', headers,
    payload: { description: 'Fix duplicate notifications.', includeTests: false },
  })).statusCode, 503);
  const draft = {
    directory: 'duplicate-notifications', revision: 'v1', title: 'Practice retries',
    statement: 'Trace the handler and handle duplicate calls.', difficulty: 'Medium',
    topics: 'Python, Debugging', companies: [], entryFile: 'notifications/worker.py', aiAssisted: true, runTests: true,
  };
  const post = (url: string, payload: Record<string, unknown>) => app.inject({ method: 'POST', url, headers, payload });

  const preview = await post('/api/import/codebase/preview', draft);
  assert.equal(preview.statusCode, 200, preview.body);
  assert.ok(preview.json().files.includes(draft.entryFile));

  const oversized = join(directory, 'question-bank', 'starter-projects', 'oversized', 'v1');
  mkdirSync(oversized, { recursive: true });
  writeFileSync(join(oversized, 'main.py'), 'x'.repeat(64 * 1024 + 1));
  const invalid = await post('/api/import/codebase/preview', { directory: 'oversized', revision: 'v1' });
  assert.equal(invalid.statusCode, 400, invalid.body);
  assert.match(invalid.json().message, /64 KiB/);
  const localDraft = { ...draft, directory: 'oversized', entryFile: 'main.py' };
  writeFileSync(join(oversized, 'main.py'), 'before\u0000after');
  for (const url of ['/api/import/codebase/preview', '/api/import/codebase']) {
    const rejected = await post(url, localDraft);
    assert.equal(rejected.statusCode, 400, rejected.body);
    assert.match(rejected.json().message, /NUL/);
  }
  writeFileSync(join(oversized, 'main.py'), 'pass\n');
  if (process.platform !== 'win32') {
    const reserved = join(oversized, 'con.py');
    writeFileSync(reserved, 'pass\n');
    const rejected = await post('/api/import/codebase/preview', localDraft);
    assert.equal(rejected.statusCode, 400, rejected.body);
    assert.match(rejected.json().message, /portable relative paths/);
    rmSync(reserved);
  }
  const nested = join(oversized, 'tests', 'test_helpers');
  mkdirSync(nested, { recursive: true });
  writeFileSync(join(nested, 'utils.py'), 'pass\n');
  const missingTests = await post('/api/import/codebase', localDraft);
  assert.equal(missingTests.statusCode, 400, missingTests.body);
  assert.match(missingTests.json().message, /Python unittest file/);
  writeFileSync(join(nested, 'test_main.py'), 'pass\n');
  const withTests = await post('/api/import/codebase', localDraft);
  assert.equal(withTests.statusCode, 201, withTests.body);
  for (const invalid of [{ ...draft, directory: '../duplicate-notifications' }, { ...draft, entryFile: 'missing.py' }]) {
    assert.equal((await post('/api/import/codebase', invalid)).statusCode, 400);
  }

  const saved = await post('/api/import/codebase', draft);
  assert.equal(saved.statusCode, 201, saved.body);
  const url = '/api/problems/' + saved.json().id;
  const opened = (await app.inject({ url, headers })).json();
  assert.equal(opened.problem.aiAssisted, true);
  assert.equal(opened.problem.canRunTests, true);
  const started = await post(url + '/codebase/attempts', {});
  assert.equal(started.statusCode, 201, started.body);
  assert.equal(started.json().entryFile, draft.entryFile);
  const attempt = url + '/codebase/attempts/' + started.json().id;
  assert.equal((await app.inject({ url: attempt, headers })).json().submissions, undefined);
  assert.equal((await post(attempt + '/submit', {})).statusCode, 422);

  const manual = await post('/api/import/codebase', { ...draft, aiAssisted: false, runTests: false });
  assert.equal(manual.statusCode, 201, manual.body);
  const other = (await app.inject({ url: '/api/problems/' + manual.json().id, headers })).json();
  assert.equal(other.problem.aiAssisted, undefined);
  assert.equal(other.problem.canRunTests, false);
});

test('generates a multi-file preview and saves it through the codebase bundle flow', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'practice-codebase-generation-'));
  const headers = { host: '127.0.0.1:4174', origin: 'http://127.0.0.1:4174' };
  const files = [
    { path: 'orders/service.py', source: 'from orders.pricing import total\n' },
    { path: 'orders/pricing.py', source: 'def total(items):\n    return 0\n' },
  ];
  const question = {
    title: 'Calculate order totals', statement: 'Sum the item prices in an order.',
    difficulty: 'Easy', topics: ['Python'], constraints: [], entryFile: files[0].path,
  };
  const suite = { path: 'tests/test_pricing.py', source: 'import unittest\n' };
  let calls = 0;
  const { app } = createApp({
    databasePath: join(directory, 'practice.sqlite'),
    interviewAgent: null,
    importAgent: {
      provider: 'Codex CLI',
      async complete(instructions, input) {
        calls++;
        assert.match(instructions, /Draft a Python codebase interview exercise/);
        const { description, includeTests, difficulty, aiAssisted } = input as {
          description: string; includeTests: boolean; difficulty?: string; aiAssisted?: boolean;
        };
        assert.equal(description, 'Add totals to an order service.');
        if (difficulty) assert.equal(difficulty, 'Hard');
        if (aiAssisted !== undefined) assert.equal(aiAssisted, true);
        if (calls === 1) return { question, files: [...files, { path: '../outside.py', source: '' }] };
        if (calls === 2) assert.match(instructions, /Validation feedback/);
        return { question, files: includeTests ? [...files, suite] : files };
      },
    },
  });
  t.after(async () => {
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const post = (url: string, payload: Record<string, unknown>) => app.inject({ method: 'POST', url, headers, payload });
  const generate = '/api/import/codebase/generate';
  const description = 'Add totals to an order service.';
  assert.equal((await post(generate, { description: ' ', includeTests: false })).statusCode, 400);
  assert.equal((await post(generate, { description, includeTests: true, difficulty: 'Extreme' })).statusCode, 400);
  assert.equal((await post(generate, { description, includeTests: true, aiAssisted: 'yes' })).statusCode, 400);
  const preview = await post(generate, { description, includeTests: true, difficulty: 'Hard', aiAssisted: true });
  assert.equal(preview.statusCode, 200, preview.body);
  assert.equal(calls, 2);
  const bundle = preview.json();
  assert.deepEqual(bundle.files, [...files, suite]);
  assert.equal(bundle.question.starterProject.testFramework, 'python-unittest');
  assert.equal(bundle.question.starterProject.aiAssisted, true);
  assert.deepEqual(readdirSync(join(directory, 'question-bank')), []);

  const withoutTests = (await post(generate, { description, includeTests: false })).json();
  assert.deepEqual(withoutTests.files, files);
  assert.equal(withoutTests.question.starterProject.testFramework, undefined);

  bundle.question.starterProject.aiAssisted = true;
  const saved = await post('/api/codebase/bundles', bundle);
  assert.equal(saved.statusCode, 201, saved.body);
  const url = '/api/problems/' + saved.json().id;
  const opened = (await app.inject({ url, headers })).json();
  assert.equal(opened.problem.aiAssisted, true);
  assert.equal(opened.problem.canRunTests, true);
  const attempt = await post(url + '/codebase/attempts', {});
  assert.equal(attempt.statusCode, 201, attempt.body);
  assert.equal(attempt.json().entryFile, files[0].path);
  const workspace = await app.inject({ url: url + '/codebase/attempts/' + attempt.json().id, headers });
  assert.deepEqual(workspace.json().files, [...files.map(({ path }) => path).sort(), suite.path]);
});
