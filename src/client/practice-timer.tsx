import { useEffect, useId, useImperativeHandle, useState } from 'react';
import type { FormEvent, Ref } from 'react';
import { clockSnapshot, durationFromMinutes, formatClock, initialClock, minuteMs, readClock, toggleClock } from './practice-clock.ts';

export type TimerReader = () => string | undefined;

export function PracticeTimer({ problemId, ref }: { problemId: string; ref?: Ref<TimerReader> }) {
  const panelId = useId();
  const storageKey = 'practice-room.timer.' + problemId;
  const [clock, setClock] = useState(() => {
    try { return readClock(window.localStorage.getItem(storageKey)); }
    catch { return initialClock; }
  });
  const [minutes, setMinutes] = useState(() => String(clock.durationMs / minuteMs));
  const [now, setNow] = useState(Date.now);
  const countdown = clock.mode === 'down';
  const { elapsedMs, remainingMs, started, running, finished, warning } = clockSnapshot(clock, now);
  const invalidDuration = countdown && !started && durationFromMinutes(minutes) === undefined;
  const elapsedText = formatClock(Math.floor(elapsedMs / 1000));
  const remainingText = remainingMs === null ? '' : formatClock(Math.ceil(remainingMs / 1000));
  let notice = '';
  if (finished) notice = 'Time’s up.';
  else if (warning) notice = warning + (warning === 1 ? ' minute or less left.' : ' minutes or less left.');

  useEffect(() => {
    if (!running) return;
    const tick = () => setNow(Date.now());
    const interval = window.setInterval(tick, 250);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [running]);

  useEffect(() => {
    const savedClock = finished && clock.startedAt !== null
      ? { ...clock, elapsedMs: clock.durationMs, startedAt: null }
      : clock;
    if (savedClock !== clock) setClock(savedClock);
    try { window.localStorage.setItem(storageKey, JSON.stringify(savedClock)); }
    catch { /* The current page can still keep time with browser storage disabled. */ }
  }, [clock, finished, storageKey]);

  useImperativeHandle(ref, () => () => {
    const snapshot = clockSnapshot(clock, Date.now());
    return snapshot.started ? formatClock(Math.floor(snapshot.elapsedMs / 1000)) : undefined;
  }, [clock]);

  function toggle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const timestamp = Date.now();
    setNow(timestamp);
    setClock((previous) => toggleClock(previous, timestamp));
    if (!running) event.currentTarget.hidePopover();
  }

  const readout = countdown ? (invalidDuration ? '–:–' : remainingText) : elapsedText;
  return (
    <section className="practice-timer" aria-label="Practice timer">
      <button className="practice-timer-trigger" type="button" popoverTarget={panelId} data-started={started}
        data-warning={Boolean(notice)} aria-label="Practice timer" title="Practice timer">
        <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
          <path d="M7.5 2.75h5M10 2.75v2.4m4.55 1.55 1.2-1.2M10 8.5v3.4l2.3 1.35" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="10" cy="11.5" r="6.25" />
        </svg>
        {started && <span aria-hidden="true">{readout}</span>}
      </button>
      <form id={panelId} className="practice-timer-panel" popover="auto" aria-label="Timer controls" onSubmit={toggle}>
        <div className="segmented practice-timer-modes" role="group" aria-label="Timer mode">
          <button type="button" aria-pressed={!countdown} disabled={started} onClick={() => setClock({ ...clock, mode: 'up' })}>
            Stopwatch
          </button>
          <button type="button" aria-pressed={countdown} disabled={started} onClick={() => setClock({ ...clock, mode: 'down' })}>
            Countdown
          </button>
        </div>
        {countdown && !started && <label className="practice-timer-duration">
          Minutes
          <input type="number" required min={1} step={1} aria-invalid={invalidDuration} value={minutes} onChange={(event) => {
            const value = event.target.value;
            setMinutes(value);
            const next = durationFromMinutes(value);
            if (next !== undefined) setClock({ ...clock, durationMs: next });
          }} />
        </label>}
        <div className="practice-timer-readout">
          <span className="quiet">{countdown ? 'Time left' : 'Elapsed'}</span>
          <strong role="timer" aria-label={countdown ? 'Time remaining' : 'Elapsed time'}>{readout}</strong>
          {countdown && <span className="quiet practice-timer-elapsed" role="timer" aria-label="Elapsed time">Elapsed {elapsedText}</span>}
        </div>
        {invalidDuration && <span className="bad" role="status">Enter a whole number of minutes.</span>}
        {notice && <span className="practice-timer-notice-text" aria-hidden="true">{notice}</span>}
        <div className="practice-timer-controls">
          <button className="primary" type="submit" disabled={invalidDuration}>
            {running ? 'Pause' : finished ? 'Restart' : started ? 'Resume' : countdown ? 'Start countdown' : 'Start stopwatch'}
          </button>
          {started && <button type="button" onClick={() => {
            setMinutes(String(clock.durationMs / minuteMs));
            setClock({ ...clock, elapsedMs: 0, startedAt: null });
          }}>Reset</button>}
        </div>
      </form>
      <span role="status" className="practice-timer-alert">{notice}</span>
    </section>
  );
}
