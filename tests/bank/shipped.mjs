// Run on a clean checkout with node --test tests/bank/shipped.mjs.
// Personal libraries can contain unfinished imports, so this is separate from npm test.
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { languages } from '../../src/domain.ts';
import { createApp } from '../../src/server/app.ts';

test('shipped exercises open with runnable examples or project tests and independent Submit checks', async (t) => {
  const data = mkdtempSync(join(tmpdir(), 'practice-shipped-'));
  t.after(() => rmSync(data, { recursive: true, force: true }));
  cpSync(new URL('../../data/question-bank/', import.meta.url), join(data, 'question-bank'), { recursive: true });
  const { app } = createApp({ databasePath: join(data, 'practice.sqlite'), provider: null });

  async function request(url, method = 'GET') {
    const headers = { host: '127.0.0.1:4174', origin: 'http://127.0.0.1:4174' };
    const response = await app.inject({ method, url, headers });
    assert.equal(response.statusCode, method === 'POST' ? 201 : 200, url + ' ' + response.body);
    return response.json();
  }

  try {
    const library = await request('/api/problems');
    assert.ok(library.length >= 29, 'Expected the complete question bank');
    for (const { id, format } of library) {
      const url = '/api/problems/' + id;
      if (format === 'codebase') {
        assert.equal((await request(url)).problem.canRunTests, true, id);
        const attempts = url + '/codebase/attempts';
        const attempt = await request(attempts, 'POST');
        const { files, submissions } = await request(attempts + '/' + attempt.id);
        assert.deepEqual(submissions, [], id);
        assert.ok(files.includes(attempt.entryFile), id);
        assert.ok(files.some((path) => /^tests\/test_.*\.py$/.test(path)), id);
        continue;
      }
      for (const language of Object.keys(languages)) {
        const detail = await request(url + '?language=' + language);
        const { starter, examples, testCount } = detail.problem;
        assert.equal(detail.language ?? language, language, id);
        assert.ok(starter.trim() && examples.length && testCount, id + ' / ' + language);
        assert.equal('hidden' in detail.problem || 'testCases' in detail.problem, false, id);
      }
    }

    const { problem } = await request('/api/problems/two-sum');
    for (const { input, output } of problem.examples) {
      const [nums, target] = JSON.parse(input);
      const [i, j] = JSON.parse(output);
      assert.ok(i < j, input);
      assert.equal(nums[i] + nums[j], target, input);
    }
  } finally {
    await app.close();
  }
});
