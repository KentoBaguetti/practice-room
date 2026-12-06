import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

test('starts a persisted Codex interview and resumes it by ID in a fresh process', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'practice-codex-interview-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const fixture = join(directory, 'codex');
  const sessionId = '14d6ad79-5a77-41a0-bc8a-5131544a222e';
  writeFileSync(fixture, `#!${process.execPath}
const assert = require('node:assert/strict');
const { readFileSync, writeFileSync } = require('node:fs');
const args = process.argv.slice(2);
const id = ${JSON.stringify(sessionId)};
const message = readFileSync(0, 'utf8');
const resume = args.indexOf('resume');
assert.equal(args[0], 'exec');
assert.ok(args.includes('--json'));
assert.ok(!args.includes('--ephemeral'));
assert.equal(args.at(-1), '-');
if (resume < 0) {
  assert.match(message, /Technical interviewer/);
  assert.match(message, /first message/);
  writeFileSync('thread', id);
} else {
  assert.equal(args[resume + 1], id);
  assert.equal(readFileSync('thread', 'utf8'), id);
  if (message.startsWith('## Workspace Snapshot')) {
    assert.match(message, /Active file: worker\\.py/);
    assert.match(message, /## Diffs vs Starter/);
    assert.match(message, /- # original/);
    assert.match(message, /\\+ # current/);
    assert.match(message, /1\\| # current/);
    assert.match(message, /Unchanged files already shared earlier: delivery\\.py/);
    assert.match(message, /## Candidate Message\\nfollow-up only/);
  } else {
    assert.equal(args[args.indexOf('--model') + 1], 'gpt-6.1-terra');
    assert.equal(message, '# Updated read-only helper rules\\n\\nInterview material (JSON):\\n{"message":"What should I inspect?"}');
  }
}
console.log(JSON.stringify({ type: 'thread.started', thread_id: id }));
writeFileSync(args[args.indexOf('--output-last-message') + 1], resume < 0 ? 'First reply' : 'Follow-up reply');
`, { mode: 0o700 });

  const run = (input: object) => {
    const script = `
      import { runInterview } from ${JSON.stringify(new URL('../../scripts/codex-interview.mjs', import.meta.url).href)};
      const result = await runInterview(${JSON.stringify(input)}, {
        directory: ${JSON.stringify(directory)},
        env: process.env,
        options: (_workspace, _state, model) => model ? ['--model', model] : [],
      });
      console.log(JSON.stringify(result));
    `;
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      env: { ...process.env, PATH: directory + ':' + process.env.PATH }, encoding: 'utf8', timeout: 5000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  };

  assert.deepEqual(run({ instructions: '# Technical interviewer', message: 'first message' }), {
    sessionId, text: 'First reply',
  });
  assert.deepEqual(run({
    sessionId, message: 'follow-up only',
    projectContext: {
      activeFile: 'worker.py',
      files: [{ path: 'worker.py', source: '# current', diff: '--- a/worker.py\n+++ b/worker.py\n@@ -1,1 +1,1 @@\n- # original\n+ # current' }],
      unchangedFiles: ['delivery.py'],
      omittedFiles: 0,
    },
  }), { sessionId, text: 'Follow-up reply' });
  assert.deepEqual(run({
    sessionId, model: 'gpt-6.1-terra', instructions: '# Updated read-only helper rules', message: 'What should I inspect?',
  }), { sessionId, text: 'Follow-up reply' });
});
