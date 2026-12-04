import assert from 'node:assert/strict';
import { test } from 'node:test';
import { paneDragIntent } from '../../src/client/pane-drag.ts';

test('small movements count as a click until a resize starts', () => {
  assert.equal(paneDragIntent(4, false, false), 'click');
  assert.equal(paneDragIntent(-4, false, true), 'click');
  assert.equal(paneDragIntent(5, false, false), 'resize');
  assert.equal(paneDragIntent(0, true, false), 'resize');
});

test('only dragging toward the editor can expand a collapsed pane', () => {
  assert.equal(paneDragIntent(-20, false, true), 'blocked');
  assert.equal(paneDragIntent(1, true, true), 'blocked');
  assert.equal(paneDragIntent(20, true, true), 'resize');
  assert.equal(paneDragIntent(-20, false, false), 'resize');
});
