import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';

export function ImportDetails({ issue, children }: { issue: string; children: ReactNode }) {
  const details = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (details.current && /topic|compan(y|ies)|constraint/i.test(issue)) details.current.open = true;
  }, [issue]);
  return (
    <details className="import-details" ref={details} onInvalidCapture={(event) => { event.currentTarget.open = true; }}>
      <summary>Constraints, topics and companies</summary>
      <div>{children}</div>
    </details>
  );
}
