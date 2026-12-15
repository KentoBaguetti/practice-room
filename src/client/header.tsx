import { PracticeTimer } from './practice-timer.tsx';

export function Header({ onLibrary, onSettings, activePage, wide, timerProblemId }: {
  onLibrary?: () => void;
  onSettings?: () => void;
  activePage?: 'library' | 'settings';
  wide?: boolean;
  timerProblemId?: string;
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
      {timerProblemId && <div className="app-bar-tools"><PracticeTimer problemId={timerProblemId} /></div>}
    </header>
  );
}
