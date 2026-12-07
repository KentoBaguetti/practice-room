import { lazy, Suspense, useEffect, useState } from 'react';
import type { CodebaseDiff } from '../domain.ts';
import { api, errorText } from './api.ts';

const DiffEditor = lazy(() => import('./editor.tsx').then(({ DiffEditor }) => ({ default: DiffEditor })));

export function CodebaseReview({ attemptUrl, revision, path }: { attemptUrl: string; revision: string; path: string }) {
  const [diff, setDiff] = useState<CodebaseDiff>();
  const [issue, setIssue] = useState('');

  useEffect(() => {
    let current = true;
    api<CodebaseDiff>(attemptUrl + '/changes/file?path=' + encodeURIComponent(path)).then(
      (result) => { if (current) setDiff(result); },
      (error) => { if (current) setIssue(errorText(error)); },
    );
    return () => { current = false; };
  }, [attemptUrl, path]);

  return <section className="codebase-review" aria-label="Saved changes">
    <div className="codebase-review-toolbar">
      <span className="quiet">Compared with starter {revision}</span>
    </div>
    {issue ? <p className="editor-loading bad" role="alert">{issue}</p>
      : diff && diff.original === diff.modified ? <p className="editor-loading" role="status">No saved changes yet.</p>
        : diff ? <Suspense fallback={<p className="editor-loading" role="status">Loading diff…</p>}>
          <DiffEditor {...diff} path={path} />
        </Suspense>
          : <p className="editor-loading" role="status">Loading diff…</p>}
  </section>;
}
