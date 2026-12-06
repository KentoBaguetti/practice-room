import { lazy, Suspense, useEffect, useState } from 'react';
import type { CodebaseChange, CodebaseDiff } from '../domain.ts';
import { api, errorText } from './api.ts';

const DiffEditor = lazy(() => import('./editor.tsx').then(({ DiffEditor }) => ({ default: DiffEditor })));

export function CodebaseReview({ attemptUrl, revision }: { attemptUrl: string; revision: string }) {
  const [changes, setChanges] = useState<CodebaseChange[]>();
  const [selected, setSelected] = useState('');
  const [diff, setDiff] = useState<CodebaseDiff>();
  const [issue, setIssue] = useState('');

  useEffect(() => {
    let current = true;
    api<{ changes: CodebaseChange[] }>(attemptUrl + '/changes').then(({ changes }) => {
      if (!current) return;
      setChanges(changes);
      setSelected(changes[0]?.path ?? '');
    }, (error) => { if (current) setIssue(errorText(error)); });
    return () => { current = false; };
  }, [attemptUrl]);

  useEffect(() => {
    if (!selected) return;
    let current = true;
    api<CodebaseDiff>(attemptUrl + '/changes/file?path=' + encodeURIComponent(selected)).then(
      (result) => { if (current) setDiff(result); },
      (error) => { if (current) setIssue(errorText(error)); },
    );
    return () => { current = false; };
  }, [attemptUrl, selected]);

  return <section className="codebase-review" aria-label="Saved changes">
    <div className="codebase-review-toolbar">
      {Boolean(changes?.length) && <label>Changed files
        <select value={selected} onChange={(event) => {
          setDiff(undefined);
          setIssue('');
          setSelected(event.currentTarget.value);
        }}>
          {changes?.map(({ path, status }) => <option key={path} value={path}>{path} ({status})</option>)}
        </select>
      </label>}
      <span className="quiet">Compared with starter {revision}</span>
    </div>
    {issue ? <p className="editor-loading bad" role="alert">{issue}</p>
      : changes?.length === 0 ? <p className="editor-loading" role="status">No saved changes yet.</p>
        : diff ? <Suspense fallback={<p className="editor-loading" role="status">Loading diff…</p>}>
          <DiffEditor {...diff} path={selected} />
        </Suspense>
          : <p className="editor-loading" role="status">Loading changes…</p>}
  </section>;
}
