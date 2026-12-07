import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import { CELEBRATION_MS } from './celebration.ts';

export interface CelebrationCue {
  /** Changes on every cleared run so repeat passes replay the animation. */
  key: number;
  passed: number;
  total: number;
}

const DOTS = 10;

/** A brief, non-interactive success flourish. The result panel keeps the accessible status text. */
export function CelebrationBurst({ cue }: { cue: CelebrationCue | null }) {
  const [visible, setVisible] = useState<CelebrationCue | null>(null);

  useEffect(() => {
    if (!cue) return;
    setVisible(cue);
    const timer = window.setTimeout(() => setVisible(null), CELEBRATION_MS);
    return () => window.clearTimeout(timer);
  }, [cue]);

  if (!visible) return null;
  return (
    <div key={visible.key} className="celebration" aria-hidden="true"
      style={{ '--celebration-ms': CELEBRATION_MS + 'ms' } as CSSProperties}>
      <div className="celebration-sweep" />
      <div className="celebration-card">
        <span className="celebration-mark">
          {Array.from({ length: DOTS }, (_, index) => (
            <i key={index} style={{ '--angle': (index * 360) / DOTS + 'deg' } as CSSProperties} />
          ))}
          <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10.5" /><path d="M7.2 12.4l3.2 3.1 6.4-6.8" /></svg>
        </span>
        <span className="celebration-text">
          <strong>All tests passed</strong>
          <small>{visible.passed}/{visible.total} cases</small>
        </span>
      </div>
    </div>
  );
}
