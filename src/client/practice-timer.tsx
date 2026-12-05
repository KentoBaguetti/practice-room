import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { clockSnapshot, durationFromMinutes, formatClock, initialClock, minuteMs, readClock, toggleClock } from './practice-clock.ts';

export function PracticeTimer({ problemId }: { problemId: string }) {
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
  if (invalidDuration) notice = 'Enter a whole number of minutes.';
  else if (finished) notice = 'Time’s up.';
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

  function toggle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const timestamp = Date.now();
    setNow(timestamp);
    setClock((previous) => toggleClock(previous, timestamp));
  }

  return (
    <section className="practice-timer" aria-label="Practice timer">
      <form className="practice-timer-controls" onSubmit={toggle}>
        <div className="practice-timer-readout">
          <span className="quiet">{countdown ? 'Time left' : 'Elapsed'}</span>
          <strong role="timer" aria-label={countdown ? 'Time remaining' : 'Elapsed time'}>
            {countdown ? invalidDuration ? '–:–' : remainingText : elapsedText}
          </strong>
        </div>
        <select aria-label="Timer mode" value={clock.mode} disabled={started} onChange={(event) => {
          const mode = event.target.value === 'down' ? 'down' : 'up';
          setClock({ ...clock, mode });
        }}>
          <option value="up">Count up</option>
          <option value="down">Countdown</option>
        </select>
        {countdown && !started && <label className="practice-timer-duration">
          <input aria-label="Countdown minutes" type="number" required min={1} step={1} aria-invalid={invalidDuration} value={minutes} onChange={(event) => {
            const value = event.target.value;
            setMinutes(value);
            const next = durationFromMinutes(value);
            if (next !== undefined) setClock({ ...clock, durationMs: next });
          }} />
          <span>min</span>
        </label>}
        <button type="submit" disabled={invalidDuration}>
          {running ? 'Pause' : finished ? 'Restart' : started ? 'Resume' : 'Start'}
        </button>
        {started && <button type="button" className="plain" onClick={() => {
          setMinutes(String(clock.durationMs / minuteMs));
          setClock({ ...clock, elapsedMs: 0, startedAt: null });
        }}>Reset</button>}
      </form>
      <div className="practice-timer-meta">
        {countdown && <span className="quiet" role="timer" aria-label="Elapsed time">Elapsed {elapsedText}</span>}
        <span role="status" className={invalidDuration || finished || warning === 1 ? 'bad' : 'practice-timer-warning'}>{notice}</span>
      </div>
    </section>
  );
}
