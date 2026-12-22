import { useState, type Ref } from 'react';
import type { ProblemSummary, RedoTarget } from '../domain.ts';
import { api, errorText } from './api.ts';
import { PracticeTimer, type TimerReader } from './practice-timer.tsx';

interface Practice {
  problem: ProblemSummary;
  target: RedoTarget;
}

function RedoToggle({ problem, target }: Practice) {
  const [queued, setQueued] = useState(Boolean(problem.redo));
  const [saving, setSaving] = useState(false);
  const [issue, setIssue] = useState('');

  async function toggle() {
    setSaving(true);
    setIssue('');
    try {
      const result = await api<{ queued: boolean }>('/problems/' + encodeURIComponent(problem.id) + '/redo',
        queued ? { method: 'DELETE' } : { method: 'PUT', body: JSON.stringify({ target }) });
      setQueued(result.queued);
    } catch (error) {
      setIssue(errorText(error));
    } finally {
      setSaving(false);
    }
  }

  return <>
    {issue && <span role="alert" className="bad">{issue}</span>}
    <button className="redo-toggle" aria-pressed={queued} disabled={saving} onClick={() => void toggle()}
      title={queued ? 'Remove from Redo later' : 'Add to Redo later in the library'}>
      {queued && <span aria-hidden="true">✓ </span>}Redo later
    </button>
  </>;
}

export function Header({ onLibrary, onSettings, activePage, wide, practice, timerRef }: {
  onLibrary?: () => void;
  onSettings?: () => void;
  activePage?: 'library' | 'settings';
  wide?: boolean;
  practice?: Practice;
  timerRef?: Ref<TimerReader>;
}) {
  return (
    <header className={wide ? 'app-bar app-bar-wide' : 'app-bar'}>
      <span className="brand">Practice Room</span>
      {(onLibrary || onSettings) && <nav className="app-nav" aria-label="Practice room">
        {onLibrary && <button className="plain" aria-current={activePage === 'library' ? 'page' : undefined}
          onClick={onLibrary}>Library</button>}
        {onSettings && <button className="plain" aria-current={activePage === 'settings' ? 'page' : undefined}
          onClick={onSettings}>Settings</button>}
      </nav>}
      {practice && <div className="app-bar-tools">
        <RedoToggle {...practice} />
        <PracticeTimer problemId={practice.problem.id} ref={timerRef} />
      </div>}
    </header>
  );
}
