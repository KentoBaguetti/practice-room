import assert from 'node:assert/strict';
import { test } from 'node:test';
import { unifiedDiff } from '../../src/server/text-diff.ts';

test('returns undefined when file contents are unchanged', () => {
  assert.equal(unifiedDiff('a.py', 'x = 1\n', 'x = 1\n'), undefined);
});

test('produces compact unified hunks with line numbers and context', () => {
  const before = ['line 1', 'line 2', 'line 3', 'line 4', 'line 5', 'line 6', 'line 7', 'line 8', 'line 9'].join('\n') + '\n';
  const after = ['line 1', 'line 2', 'line 3', 'line 4', 'changed 5', 'line 6', 'line 7', 'line 8', 'line 9'].join('\n') + '\n';
  const diff = unifiedDiff('app.py', before, after, 1);
  assert.ok(diff);
  assert.match(diff, /^--- a\/app\.py\n\+\+\+ b\/app\.py\n@@ -4,3 \+4,3 @@/m);
  assert.match(diff, / line 4\n-line 5\n\+changed 5\n line 6/);
  assert.doesNotMatch(diff, /line 1/);
});

test('formats newly added files against empty original content', () => {
  const diff = unifiedDiff('new.py', '', 'def f():\n    return 1\n');
  assert.ok(diff);
  assert.match(diff, /@@ -0,0 \+1,2 @@/);
  assert.match(diff, /\+def f\(\):\n\+    return 1/);
});
