import assert from 'node:assert/strict';
import { test } from 'node:test';
import { projectTestsCleared, submissionCleared } from '../../src/client/celebration.ts';

test('submissions celebrate only when every approved case passes', () => {
  assert.equal(submissionCleared({ status: 'accepted', passed: 8, total: 8 }), true);
  assert.equal(submissionCleared({ status: 'wrong_answer', passed: 7, total: 8 }), false);
  assert.equal(submissionCleared({ status: 'accepted', passed: 0, total: 0 }), false);
  assert.equal(submissionCleared({ status: 'runtime_error', passed: 8, total: 8 }), false);
});

test('project test runs celebrate only when every collected test passes', () => {
  const passed = { id: 'a', status: 'passed' } as const;
  assert.equal(projectTestsCleared({ status: 'completed', tests: [passed, { ...passed, id: 'b' }] }), true);
  assert.equal(projectTestsCleared({ status: 'completed', tests: [passed, { id: 'b', status: 'skipped' }] }), false);
  assert.equal(projectTestsCleared({ status: 'runtime_error', tests: [passed] }), false);
  assert.equal(projectTestsCleared({ status: 'completed', tests: [] }), false);
  assert.equal(projectTestsCleared({ status: 'completed' }), false);
});
