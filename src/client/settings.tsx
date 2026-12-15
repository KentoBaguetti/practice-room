import { useEffect, useState } from 'react';
import type { LibrarySettings } from '../domain.ts';
import { saveTheme } from './theme.ts';
import { api, errorText } from './api.ts';

const sizeFormatter = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });

function formatBytes(bytes: number) {
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let unit = 0;
  while (bytes >= 1024 && unit < units.length - 1) {
    bytes /= 1024;
    unit++;
  }
  return sizeFormatter.format(bytes) + ' ' + units[unit];
}

export function SettingsScreen() {
  const [settings, setSettings] = useState<LibrarySettings>();
  const [issue, setIssue] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    api<LibrarySettings>('/settings').then(
      (result) => { if (active) setSettings(result); },
      (error) => { if (active) setIssue(errorText(error)); },
    );
    return () => { active = false; };
  }, [attempt]);

  const problems = settings?.problems;
  const storage = settings?.storage;
  return (
    <main className="settings page-width">
      <div className="page-heading"><h1>Settings</h1></div>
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
      {issue ? (
        <p className="notice" role="alert">{issue}
          <button onClick={() => { setIssue(''); setAttempt(attempt + 1); }}>Try again</button>
        </p>
      ) : !settings || !problems ? <p role="status">Loading settings…</p> : (
        <div className="settings-grid">
          <section className="settings-card" aria-labelledby="library-count-heading">
            <h2 id="library-count-heading">Problem library</h2>
            <dl>
              <div className="settings-total"><dt>Total problems</dt><dd>{problems.builtIn + problems.imported}</dd></div>
              <div><dt>Built-in</dt><dd>{problems.builtIn}</dd></div>
              <div><dt>Imported</dt><dd>{problems.imported}</dd></div>
            </dl>
          </section>
          <section className="settings-card" aria-labelledby="storage-heading">
            <h2 id="storage-heading">Local app storage</h2>
            {storage ? <>
              <dl>
                <div className="settings-total"><dt>Data used</dt><dd>{formatBytes(
                  storage.databaseBytes + storage.questionBytes + storage.interviewBytes + storage.codebaseAttemptBytes,
                )}</dd></div>
                <div><dt>Question bank</dt><dd>{formatBytes(storage.questionBytes)}</dd></div>
                <div><dt>Private practice database</dt><dd>{formatBytes(storage.databaseBytes)}</dd></div>
                <div><dt>Interview working files</dt><dd>{formatBytes(storage.interviewBytes)}</dd></div>
                <div><dt>Codebase attempt files</dt><dd>{formatBytes(storage.codebaseAttemptBytes)}</dd></div>
              </dl>
              <p className="quiet">File sizes in the Practice Room data folder.</p>
            </> : <p className="quiet">Storage usage is unavailable.</p>}
          </section>
        </div>
      )}
    </main>
  );
}
