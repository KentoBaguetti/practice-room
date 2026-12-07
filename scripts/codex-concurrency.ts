function releaseOnce(release: () => void) {
  let released = false;
  return () => {
    if (released) return;
    released = true;
    release();
  };
}

export function createCodexConcurrency() {
  const sessions = new Set<string>();
  let interviews = 0;
  let completing = false;

  return function acquire(interview: boolean, sessionId?: string): (() => void) | undefined {
    if (!interview) {
      if (completing) return;
      completing = true;
      return releaseOnce(() => { completing = false; });
    }
    if (interviews >= 2 || (sessionId && sessions.has(sessionId))) return;
    interviews++;
    if (sessionId) sessions.add(sessionId);
    return releaseOnce(() => {
      interviews--;
      if (sessionId) sessions.delete(sessionId);
    });
  };
}
