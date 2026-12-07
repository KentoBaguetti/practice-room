import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { LibrarySettings, ProblemSummary } from '../../src/domain.ts';
import { createApp } from '../../src/server/app.ts';

const host = '127.0.0.1:4174';
const headers = { host, origin: 'http://' + host };

test('settings counts visible problems and measures database, interview, and codebase files', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'practice-settings-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const databasePath = join(directory, 'practice.sqlite');
  const interviews = join(directory, 'codex-interviews');
  mkdirSync(join(interviews, 'workspace'), { recursive: true });
  writeFileSync(join(interviews, 'one.log'), 'abcd');
  writeFileSync(join(interviews, 'workspace', 'state'), '1234567890');
  const other = join(directory, 'unrelated');
  writeFileSync(other, 'not interview data');
  symlinkSync(other, join(interviews, 'linked-file'));
  const attempts = join(directory, 'codebase-attempts', 'attempt');
  mkdirSync(attempts, { recursive: true });
  writeFileSync(join(attempts, 'solution.py'), 'pass\n');
  symlinkSync(other, join(attempts, 'linked-file'));

  const { app } = createApp({ databasePath });
  try {
    const settings = async () => (await app.inject({ url: '/api/settings', headers })).json<LibrarySettings>();
    const library = async () => (await app.inject({ url: '/api/problems', headers })).json<ProblemSummary[]>();
    const initial = await settings();
    assert.equal(initial.problems.builtIn, (await library()).length);
    assert.equal(initial.problems.imported, 0);
    const databaseFiles = ['', '-wal', '-shm'].map((suffix) => databasePath + suffix).filter(existsSync);
    assert.deepEqual(initial.storage, {
      databaseBytes: databaseFiles.reduce((bytes, file) => bytes + statSync(file).size, 0),
      questionBytes: 0,
      interviewBytes: 14,
      codebaseAttemptBytes: 5,
    });

    const deleted = await app.inject({ method: 'DELETE', url: '/api/problems/pair-sum', headers });
    assert.equal(deleted.statusCode, 200);
    const imported = await app.inject({
      method: 'POST', url: '/api/import/problems', headers,
      payload: {
        title: 'Imported', statement: 'Solve it.', difficulty: 'Easy', format: 'function', signature: { name: 'solve', parameters: [], returnType: 'int' },
        inputFormat: '', outputFormat: '', topics: [], constraints: [], cases: [],
      },
    });
    assert.equal(imported.statusCode, 201, imported.body);
    const afterImport = await settings();
    assert.equal(afterImport.storage?.questionBytes, statSync(join(directory, 'question-bank', imported.json().id + '.json')).size);
    const counts = afterImport.problems;
    assert.deepEqual(counts, { builtIn: initial.problems.builtIn - 1, imported: 1 });
    assert.equal(counts.builtIn + counts.imported, (await library()).length);
  } finally {
    await app.close();
  }
});
