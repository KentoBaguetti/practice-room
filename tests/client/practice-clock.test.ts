import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clockSnapshot, durationFromMinutes, formatClock, initialClock, minuteMs, readClock, toggleClock } from '../../src/client/practice-clock.ts';

test('count-up accumulates running time across pauses, resumption, and reload', () => {
  const start = 120_000;
  const running = toggleClock(initialClock, start);
  const paused = toggleClock(running, start + 61_500);
  assert.equal(clockSnapshot(paused, start + 100_000).running, false);
  assert.equal(clockSnapshot(paused, start + 100_000).elapsedMs, 61_500);
  const resumed = toggleClock(paused, start + 100_000);
  const restored = readClock(JSON.stringify(resumed));
  assert.deepEqual(restored, resumed);
  assert.equal(clockSnapshot(restored, start + 101_500).elapsedMs, 63_000);
  assert.equal(formatClock(3661), '1:01:01');
});

test('countdown warnings change at 10, 5, and 1 minute and the display stops at zero', () => {
  const start = minuteMs;
  const durationMs = 12 * minuteMs;
  const clock = toggleClock({ ...initialClock, mode: 'down', durationMs }, start);
  for (const [remaining, warning] of [[11, undefined], [10, 10], [9, 10], [5, 5], [1, 1]] as const) {
    const view = clockSnapshot(clock, start + durationMs - remaining * minuteMs);
    assert.equal(view.warning, warning);
    assert.equal(view.remainingMs, remaining * minuteMs);
    assert.equal(view.running, true);
  }
  const expired = clockSnapshot(clock, start + durationMs + minuteMs);
  assert.equal(expired.remainingMs, 0);
  assert.equal(expired.elapsedMs, durationMs);
  assert.equal(expired.running, false);
  assert.equal(expired.finished, true);
  assert.equal(clockSnapshot(toggleClock(clock, start + durationMs), start + durationMs).remainingMs, durationMs);
});

test('short countdowns skip earlier warnings and invalid browser state falls back to idle', () => {
  const short = { ...initialClock, mode: 'down' as const, durationMs: 3 * minuteMs };
  assert.equal(clockSnapshot(short, 0).warning, undefined);
  assert.equal(clockSnapshot(toggleClock(short, 0), minuteMs).warning, undefined);
  assert.equal(clockSnapshot(toggleClock(short, 0), 2 * minuteMs).warning, 1);
  assert.equal(durationFromMinutes('12'), 12 * minuteMs);
  for (const duration of ['', '0', '1.5', 'Infinity']) assert.equal(durationFromMinutes(duration), undefined);
  for (const invalid of ['no JSON', 'null', '{}', '{"mode":"up","durationMs":60000,"elapsedMs":-1,"startedAt":null}']) {
    assert.deepEqual(readClock(invalid), initialClock);
  }
});
