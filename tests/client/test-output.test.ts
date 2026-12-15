import assert from 'node:assert/strict';
import { test } from 'node:test';
import { caseFeedback, changedText, formatProjectTestOutput } from '../../src/client/test-output.ts';
import { parseChatBlocks, parseFileReference } from '../../src/client/chat-format.ts';

test('judged examples report the same verdict alone and in a batch, while custom runs stay neutral', () => {
  const completed = { status: 'completed' } as const;
  for (const passed of [false, true]) {
    const single = caseFeedback({ ...completed, passed });
    assert.deepEqual(single, caseFeedback(completed, passed));
    assert.deepEqual(single, passed ? { label: 'Passed', tone: 'good' } : { label: 'Wrong answer', tone: 'bad' });
  }
  assert.deepEqual(caseFeedback(completed), { label: 'Completed', tone: 'quiet' });
});

test('execution errors retain their specific labels when a case does not pass', () => {
  for (const status of ['compile_error', 'runtime_error', 'timeout', 'output_limit', 'runner_error'] as const) {
    const feedback = caseFeedback({ status, passed: false });
    assert.equal(feedback.tone, 'bad');
    assert.notEqual(feedback.label, 'Wrong answer');
    assert.deepEqual(feedback, caseFeedback({ status }, false));
  }
});

test('formats structured test results, failure tracebacks, and stale flag within the 16 KiB cap', () => {
  const output = formatProjectTestOutput({
    status: 'runtime_error',
    stdout: '',
    stderr: 'noisy log\n'.repeat(3000) + 'FAILED (failures=1)\n',
    durationMs: 84,
    tests: [
      { id: 'tests.test_worker.WorkerTests.test_happy_path', status: 'passed' },
      {
        id: 'tests.test_worker.WorkerTests.test_retry_dedup',
        status: 'failed',
        details: 'AssertionError: 2 != 1',
      },
    ],
  }, true);

  assert.ok(new TextEncoder().encode(output).length <= 16 * 1024);
  assert.match(output, /Tests failed \(84 ms\) — from previous run before later edits/);
  assert.match(output, /Summary: 1 passed, 1 failed/);
  assert.match(output, /- FAILED tests\.test_worker\.WorkerTests\.test_retry_dedup/);
  assert.match(output, /AssertionError: 2 != 1/);
  assert.match(output, /Passed: tests\.test_worker\.WorkerTests\.test_happy_path/);
  assert.match(output, /FAILED \(failures=1\)/);
  assert.doesNotMatch(output, /\uFFFD/);
});

test('handles multi-byte UTF-8 safely when truncating long console output', () => {
  const output = formatProjectTestOutput({
    status: 'runtime_error',
    stdout: '',
    stderr: '日本語テスト\n'.repeat(2000) + 'AssertionError: ✗ mismatch\n',
    durationMs: 12,
  });

  assert.ok(new TextEncoder().encode(output).length <= 16 * 1024);
  assert.match(output, /AssertionError: ✗ mismatch/);
  assert.doesNotMatch(output, /\uFFFD/);
});

test('parses clickable file:line references only for known project files', () => {
  const files = ['orders/fulfillment.py', 'tests/test_fulfillment.py'];
  assert.deepEqual(parseFileReference('orders/fulfillment.py:42', files), { path: 'orders/fulfillment.py', line: 42 });
  assert.deepEqual(parseFileReference('orders/fulfillment.py:12-18', files), { path: 'orders/fulfillment.py', line: 12 });
  assert.deepEqual(parseFileReference('orders/fulfillment.py', files), { path: 'orders/fulfillment.py' });
  assert.equal(parseFileReference('unknown/file.py:10', files), null);
  assert.equal(parseFileReference('not a path', files), null);
});

test('parses markdown blocks without looping on Unicode line separators in list-like lines', () => {
  const blocks = parseChatBlocks('- item one\u2028continued\n1. first\u2029second\n```py\nx = 1\n```\nclosing line');
  assert.deepEqual(blocks, [
    { kind: 'list', ordered: false, items: ['item one'] },
    { kind: 'paragraph', text: 'continued' },
    { kind: 'list', ordered: true, items: ['first'] },
    { kind: 'paragraph', text: 'second' },
    { kind: 'code', code: 'x = 1' },
    { kind: 'paragraph', text: 'closing line' },
  ]);
});

test('output highlighting keeps common edges, insertions and complete Unicode characters', () => {
  assert.deepEqual(changedText('[1,2,3]', '[1,4,3]'), { before: '[1,', changed: '2', after: ',3]' });
  assert.deepEqual(changedText('[]', '[0,1]'), { before: '[', changed: '', after: ']' });
  assert.deepEqual(changedText('[0,1]', '[]'), { before: '[', changed: '0,1', after: ']' });
  assert.deepEqual(changedText('a🌑b', 'a🌒b'), { before: 'a', changed: '🌑', after: 'b' });
});
