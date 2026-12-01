import { lazy, Suspense, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { CodebaseAttempt, CodebaseFiles, CodebaseWorkspace, RunResult } from '../domain.ts';
import { api, errorText } from './api.ts';
import { InterviewPanel } from './interview.tsx';

const Editor = lazy(() => import('./editor.tsx').then(({ Editor }) => ({ default: Editor })));

type Document = { source: string; saved: string };
const testLabels: Record<RunResult['status'], string> = {
  completed: 'Tests passed',
  runtime_error: 'Tests failed',
  compile_error: 'Build failed',
  timeout: 'Tests timed out',
  output_limit: 'Test output limit reached',
  runner_error: 'Runner unavailable',
};

function outputForHelper(result: RunResult) {
  const output = new TextEncoder().encode([result.message, result.stdout, result.stderr].filter(Boolean).join('\n'));
  const limit = 16 * 1024;
  return new TextDecoder().decode(output.length > limit ? output.slice(0, limit - 3) : output);
}

function FileTree({ files, path = '', selected, open }: {
  files: string[]; path?: string; selected: string | null; open: (file: string) => void;
}) {
  const entries = new Set(files.map((file) => file.slice(path.length).split('/')[0]));
  return <ul>
    {[...entries].map((entry) => {
      const file = path + entry;
      const children = files.filter((item) => item.startsWith(file + '/'));
      return <li key={file}>{children.length ? (
        <details open>
          <summary>{entry}</summary>
          <FileTree files={children} path={file + '/'} selected={selected} open={open} />
        </details>
      ) : (
        <button className="plain" aria-label={'Open ' + file} aria-current={selected === file || undefined}
          onClick={() => open(file)}>{entry}</button>
      )}</li>;
    })}
  </ul>;
}

export function CodebaseScreen({ data, header }: {
  data: CodebaseWorkspace; header: (canLeave: () => boolean) => ReactNode;
}) {
  const { problem } = data;
  const endpoint = '/problems/' + encodeURIComponent(problem.id) + '/codebase/attempts';
  const [attempts, setAttempts] = useState(data.attempts);
  const [attempt, setAttempt] = useState<CodebaseAttempt | null>(data.attempts[0] ?? null);
  const [files, setFiles] = useState<string[]>([]);
  const [docs, setDocs] = useState<Map<string, Document>>(new Map());
  const [selected, setSelected] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [action, setAction] = useState<'save' | 'run' | null>(null);
  const [testResult, setTestResult] = useState<RunResult | null>(null);
  const [showHelper, setShowHelper] = useState(false);
  const [issue, setIssue] = useState('');
  const dirty = [...docs.values()].some(({ source, saved }) => source !== saved);
  const active = selected ? docs.get(selected) : undefined;

  const attemptUrl = attempt && endpoint + '/' + attempt.id;
  const fileQuery = (path: string) => '/file?path=' + encodeURIComponent(path);

  useEffect(() => {
    if (!attemptUrl) return;
    const url = attemptUrl;
    let current = true;
    setLoading(true);
    setIssue('');
    setFiles([]);
    setDocs(new Map());
    setTestResult(null);
    setSelected(null);
    async function load() {
      try {
        const { files } = await api<CodebaseFiles>(url);
        if (!current) return;
        setFiles(files);
        const entry = attempt?.entryFile;
        const first = entry && files.includes(entry) ? entry : files[0];
        if (first) {
          const { source } = await api<{ source: string }>(url + fileQuery(first));
          if (!current) return;
          setDocs(new Map([[first, { source, saved: source }]]));
          setSelected(first);
        }
      } catch (error) {
        if (current) setIssue(errorText(error));
      } finally {
        if (current) setLoading(false);
      }
    }
    void load();
    return () => { current = false; };
  }, [attempt, attemptUrl]);

  useEffect(() => {
    if (!dirty) return;
    function protect(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = '';
    }
    window.addEventListener('beforeunload', protect);
    return () => window.removeEventListener('beforeunload', protect);
  }, [dirty]);

  function canLeave() {
    if (action) return false;
    return !dirty || window.confirm('Leave this attempt with unsaved changes?');
  }

  async function newAttempt() {
    if (loading || !canLeave()) return;
    setLoading(true);
    setIssue('');
    try {
      const created = await api<CodebaseAttempt>(endpoint, { method: 'POST' });
      setAttempts([created, ...attempts]);
      setAttempt(created);
    } catch (error) {
      setIssue(errorText(error));
      setLoading(false);
    }
  }

  async function openFile(path: string) {
    if (!attemptUrl || loading || action) return;
    if (docs.has(path)) {
      setSelected(path);
      return;
    }
    setLoading(true);
    setIssue('');
    try {
      const { source } = await api<{ source: string }>(attemptUrl + fileQuery(path));
      setDocs((current) => new Map(current).set(path, { source, saved: source }));
      setSelected(path);
    } catch (error) {
      setIssue(errorText(error));
    } finally {
      setLoading(false);
    }
  }

  function closeFile(path: string) {
    const document = docs.get(path);
    if (!document || loading || action) return;
    if (document.source !== document.saved && !window.confirm('Close this file and discard its unsaved changes?')) return;

    const open = [...docs.keys()];
    const index = open.indexOf(path);
    const remaining = new Map(docs);
    remaining.delete(path);
    setDocs(remaining);
    if (selected === path) setSelected(open[index + 1] ?? open[index - 1] ?? null);
  }

  async function saveOrRun(next: 'save' | 'run') {
    if (!attemptUrl || loading || action) return;
    setAction(next);
    setIssue('');
    if (next === 'run') {
      setTestResult(null);
      setShowHelper(false);
    }
    try {
      for (const [path, document] of docs) {
        if (document.source === document.saved) continue;
        await api(attemptUrl + fileQuery(path), { method: 'PUT', body: JSON.stringify({ source: document.source }) });
        setDocs((current) => {
          const latest = current.get(path);
          return latest ? new Map(current).set(path, { ...latest, saved: document.source }) : current;
        });
      }
      if (next === 'run') {
        setTestResult(await api<RunResult>(attemptUrl + '/run-tests', { method: 'POST' }));
      }
    } catch (error) {
      setIssue(errorText(error));
    } finally {
      setAction(null);
    }
  }

  function editFile(path: string, source: string) {
    setTestResult(null);
    setDocs((current) => {
      const document = current.get(path);
      return document ? new Map(current).set(path, { ...document, source }) : current;
    });
  }

  return <>
    {header(canLeave)}
    <main className="workspace-page">
      <div className="workspace-heading">
        <div>
          <h1>{problem.title}</h1>
          <p className="quiet">{problem.difficulty} · Codebase {problem.aiAssisted && <span className="tag">AI Assisted</span>}</p>
        </div>
        <div className="codebase-actions">
          {attempt && <label>Attempt <select value={attempt.id} disabled={loading || action !== null} onChange={(event) => {
            const next = attempts.find(({ id }) => id === event.target.value);
            if (next && canLeave()) setAttempt(next);
          }}>
            {attempts.map(({ id, revision }, index) => <option value={id} key={id}>
              {attempts.length - index} · {revision}
            </option>)}
          </select></label>}
          <button className={attempt ? undefined : 'primary'} disabled={loading || action !== null} onClick={newAttempt}>
            {attempt ? 'New attempt' : 'Start attempt'}
          </button>
        </div>
      </div>
      {issue && <p className="notice" role="alert">{issue}</p>}
      <div className="codebase-layout">
        <aside className="prompt">
          <h2>Problem</h2>
          <p>{problem.statement}</p>
          {files.length > 0 && <nav className="project-files" aria-label="Project files">
            <h3>Project files</h3>
            <FileTree files={files} selected={selected} open={openFile} />
          </nav>}
        </aside>
        {attempt && <div className="codebase-workbench">
          <div className="editor-shell codebase-editor">
            <div className="editor-bar">
              <nav className="codebase-tabs" aria-label="Open files">
                {[...docs.entries()].map(([path, { source, saved }]) => (
                  <div className="codebase-tab" key={path} data-active={selected === path}>
                    <button aria-current={selected === path || undefined} title={path} onClick={() => openFile(path)}>
                      {path.split('/').at(-1)}{source !== saved && ' *'}
                    </button>
                    <button aria-label={'Close ' + path} disabled={loading || action !== null} onClick={() => closeFile(path)}>×</button>
                  </div>
                ))}
              </nav>
              <div className="codebase-actions">
                <span className="save-state" role="status">
                  {loading ? 'Opening…' : action === 'save' ? 'Saving…' : action === 'run' ? 'Running tests…' : dirty ? 'Unsaved changes' : active ? 'Saved' : ''}
                </span>
                <button disabled={!dirty || loading || action !== null} onClick={() => saveOrRun('save')}>Save files</button>
                {problem.canRunTests && <button className="primary" disabled={loading || action !== null || !files.length}
                  onClick={() => saveOrRun('run')}>Run tests</button>}
                {problem.aiAssisted && <button className="codebase-helper-button" aria-expanded={showHelper} aria-controls="codebase-helper"
                  onClick={() => setShowHelper(!showHelper)}>AI Helper</button>}
              </div>
            </div>
            {active && selected && <Suspense fallback={<div className="editor-loading">Loading editor…</div>}>
              <Editor key={attempt.id + '/' + selected} label={selected} initialValue={active.source} readOnly={loading || action === 'run'}
                language={selected.endsWith('.py') ? 'python' : 'plaintext'} onChange={(source) => editFile(selected, source)} />
            </Suspense>}
            {!loading && !selected && files.length > 0 && <p className="editor-loading">Open a file from the project tree.</p>}
          </div>
          {testResult && !showHelper && <section className="results codebase-test-result" aria-label="Project test results">
            <div className="result-bar">
              <strong role="status" className={testResult.status === 'completed' ? 'good' : 'bad'}>{testLabels[testResult.status]}</strong>
              <span className="quiet">{testResult.durationMs} ms</span>
            </div>
            {testResult.message && <p>{testResult.message}</p>}
            {(testResult.stdout || testResult.stderr) && <pre>{[testResult.stdout, testResult.stderr].filter(Boolean).join('\n')}</pre>}
          </section>}
          {problem.aiAssisted && attemptUrl && <div id="codebase-helper" className="results codebase-helper" hidden={!showHelper}>
            <InterviewPanel key={attempt.id} endpoint={attemptUrl + '/helper'} shown={showHelper} project={{
              activeFile: selected ?? undefined,
              testOutput: testResult ? outputForHelper(testResult) : undefined,
            }} />
          </div>}
        </div>}
      </div>
    </main>
  </>;
}
