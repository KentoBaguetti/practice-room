import { PracticeTimer } from './practice-timer.tsx';
import { saveTheme } from './theme.ts';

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
      <div className="app-bar-tools">
        <label className="theme-control">Theme
          <select defaultValue={document.documentElement.dataset.theme ?? 'system'} onChange={(event) => {
            const theme = event.target.value;
            if (theme === 'system' || theme === 'light' || theme === 'dark') saveTheme(theme);
          }}>
            <option value="system">System</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </label>
        {timerProblemId && <PracticeTimer problemId={timerProblemId} />}
      </div>
    </header>
  );
}
