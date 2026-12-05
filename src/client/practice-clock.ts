export const minuteMs = 60_000;
export const countdownWarnings = [1, 5, 10] as const;

export interface PracticeClock {
  mode: 'up' | 'down';
  durationMs: number;
  elapsedMs: number;
  startedAt: number | null;
}

export function durationFromMinutes(input: string) {
  const minutes = Number(input);
  const duration = minutes * minuteMs;
  return Number.isSafeInteger(minutes) && Number.isSafeInteger(duration) && minutes >= 1 ? duration : undefined;
}

export const initialClock: PracticeClock = { mode: 'up', durationMs: 30 * minuteMs, elapsedMs: 0, startedAt: null };

export function readClock(raw: string | null): PracticeClock {
  if (raw === null) return initialClock;
  try {
    const value = JSON.parse(raw) as Partial<PracticeClock> | null;
    if (value && (value.mode === 'up' || value.mode === 'down') &&
      typeof value.durationMs === 'number' && Number.isSafeInteger(value.durationMs) && value.durationMs >= minuteMs && value.durationMs % minuteMs === 0 &&
      typeof value.elapsedMs === 'number' && Number.isSafeInteger(value.elapsedMs) && value.elapsedMs >= 0 &&
      (value.startedAt === null || (typeof value.startedAt === 'number' && Number.isSafeInteger(value.startedAt) && value.startedAt >= 0))) {
      return { mode: value.mode, durationMs: value.durationMs, elapsedMs: value.elapsedMs, startedAt: value.startedAt };
    }
  } catch {
    // Ignore invalid saved browser state.
  }
  return initialClock;
}

export function clockSnapshot(clock: PracticeClock, now: number) {
  const elapsed = clock.elapsedMs + (clock.startedAt === null ? 0 : Math.max(0, now - clock.startedAt));
  const countdown = clock.mode === 'down';
  const elapsedMs = countdown ? Math.min(clock.durationMs, elapsed) : elapsed;
  const remainingMs = countdown ? clock.durationMs - elapsedMs : null;
  const finished = remainingMs === 0;
  const started = clock.startedAt !== null || clock.elapsedMs > 0;
  const warning = started && remainingMs !== null && !finished
    ? countdownWarnings.find((minutes) => remainingMs <= minutes * minuteMs && clock.durationMs >= minutes * minuteMs)
    : undefined;
  return { elapsedMs, remainingMs, started, finished, running: clock.startedAt !== null && !finished, warning };
}

export function toggleClock(clock: PracticeClock, now: number): PracticeClock {
  const { running, finished, elapsedMs } = clockSnapshot(clock, now);
  if (running) return { ...clock, elapsedMs, startedAt: null };
  return { ...clock, elapsedMs: finished ? 0 : elapsedMs, startedAt: now };
}

export function formatClock(seconds: number) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const parts = [minutes, seconds % 60].map((unit) => String(unit).padStart(2, '0'));
  return (hours ? hours + ':' : '') + parts.join(':');
}
