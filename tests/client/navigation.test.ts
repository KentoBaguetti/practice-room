import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseRoute, routeHash } from '../../src/client/navigation.ts';

test('a direct language link or resume target takes precedence over the preferred language', () => {
  assert.equal(parseRoute('#two-sum', 'cpp').language, 'cpp');
  assert.equal(parseRoute('#two-sum/javascript', 'cpp').language, 'javascript');
  assert.equal(parseRoute(routeHash('two-sum', 'python'), 'cpp').language, 'python');
  assert.equal(parseRoute('#two-sum/constructor', 'cpp').language, 'cpp');
  assert.equal(parseRoute('#bad id', 'cpp').id, null);
});

test('project links preserve a specific attempt and ordinary navigation clears it', () => {
  const hash = routeHash('notifications', 'javascript', 'abc-123');
  assert.equal(hash, '#notifications/attempt/abc-123');
  assert.equal(parseRoute(hash, 'python').attemptId, 'abc-123');
  assert.equal(parseRoute('#notifications/attempt/', 'python').attemptId, undefined);
  assert.equal(routeHash('settings', 'cpp'), '#settings');
  assert.equal(routeHash('import', 'javascript'), '#import');
  assert.equal(routeHash(null, 'cpp'), '');
});
