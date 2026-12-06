import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import type { CodebaseAttempt, CodebaseFiles, CodebaseWorkspace, ProjectTestCaseResult, RunResult } from '../domain.ts';
import { api, errorText } from './api.ts';
import { CodebaseReview } from './codebase-review.tsx';
import { InterviewPanel } from './interview.tsx';
import { PaneDivider } from './pane-divider.tsx';

const Editor = lazy(() => import('./editor.tsx').then(({ Editor }) => ({ default: Editor })));

const stackedProblem = '(max-width: 760px)';
const wideHelper = '(min-width: 960px)';
const problemMinimum = 220;
const editorMinimum = 310;
const helperMinimum = 300;
const dividerSize = 10;

type Document = { source: string; saved: string };
const testLabels: Record<RunResult['status'], string> = {
  completed: 'Tests passed',
  runtime_error: 'Tests failed',
  compile_error: 'Build failed',
  timeout: 'Tests timed out',
  output_limit: 'Test output limit reached',
  runner_error: 'Runner unavailable',
};

const caseLabels: Record<ProjectTestCaseResult['status'], string> = {
  passed: 'Passed', failed: 'Failed', error: 'Error', skipped: 'Skipped',
};

function outputForHelper(result: RunResult) {
  const output = new TextEncoder().encode([result.message, result.stdout, result.stderr].filter(Boolean).join('\n'));
  const limit = 16 * 1024;
  return new TextDecoder().decode(output.length > limit ? output.slice(0, limit - 3) : output);
}

function FileTree({ files, path = '', selected, open }: {
  files: string[]; path?: string; selected: string | null; open: (file: string) => void;
}) {
  const folders = new Map<string, string[]>();
  const leafFiles: string[] = [];
  for (const file of files) {
    const relative = file.slice(path.length);
    const slash = relative.indexOf('/');
    if (slash < 0) {
      leafFiles.push(file);
    } else {
      const folder = relative.slice(0, slash);
      const children = folders.get(folder) ?? [];
      children.push(file);
      folders.set(folder, children);
    }
  }

  return <ul className="project-tree">
    {[...folders].map(([folder, children]) => (
      <li key={folder}>
        <details open>
          <summary className="project-tree-row">
            <span className="project-tree-chevron" aria-hidden="true" />
            <span className="project-tree-folder" aria-hidden="true" />
            <span>{folder}</span>
          </summary>
          <FileTree files={children} path={path + folder + '/'} selected={selected} open={open} />
        </details>
      </li>
    ))}
    {leafFiles.map((file) => (
      <li key={file}>
        <button className="plain project-tree-row" aria-label={'Open ' + file} aria-current={selected === file || undefined}
          onClick={() => open(file)}>
          <span className="project-tree-file" aria-hidden="true" />
          <span>{file.slice(path.length)}</span>
        </button>
      </li>
    ))}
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
  const [closedFiles, setClosedFiles] = useState<string[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [action, setAction] = useState<'save' | 'run' | 'review' | null>(null);
  const [showReview, setShowReview] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [savedRevision, setSavedRevision] = useState(0);
  const [testResult, setTestResult] = useState<RunResult | null>(null);
  const [showTests, setShowTests] = useState(false);
  const [testView, setTestView] = useState<'suite' | 'output'>('suite');
  const [showHelper, setShowHelper] = useState(false);
  const [showProblem, setShowProblem] = useState(() => !window.matchMedia(stackedProblem).matches);
  const [sideBySide, setSideBySide] = useState(() => window.matchMedia(wideHelper).matches);
  const [problemSize, setProblemSize] = useState<number>();
  const [helperWidth, setHelperWidth] = useState<number>();
  const [helperHeight, setHelperHeight] = useState<number>();
  const [testsHeight, setTestsHeight] = useState<number>();
  const problemToggle = useRef<HTMLButtonElement>(null);
  const helperToggle = useRef<HTMLButtonElement>(null);
  const [issue, setIssue] = useState('');
  const dirty = [...docs.values()].some(({ source, saved }) => source !== saved);
  const active = selected ? docs.get(selected) : undefined;
  const testFiles = files.filter((path) => path.startsWith('tests/') && path.endsWith('.py'));
  const helperOpen = problem.aiAssisted === true && showHelper;
  const helperOnRight = problem.aiAssisted === true && sideBySide;
  const editorGroupHeight = showTests ? 310 : 200;
  const workbenchMinimum = editorMinimum + (helperOpen && helperOnRight ? helperMinimum + dividerSize : 0);
  const layoutStyle = {
    '--codebase-problem-min': problemMinimum + 'px',
    '--codebase-workbench-min': workbenchMinimum + 'px',
    '--codebase-editor-min': editorMinimum + 'px',
    '--codebase-editor-group-min': editorGroupHeight + 'px',
    '--codebase-helper-min': helperMinimum + 'px',
    '--codebase-divider': dividerSize + 'px',
    '--codebase-problem-size': problemSize === undefined ? undefined : problemSize + '%',
    '--codebase-helper-width': helperWidth === undefined ? undefined : helperWidth + '%',
    '--codebase-helper-height': helperHeight === undefined ? undefined : helperHeight + '%',
    '--codebase-tests-height': testsHeight === undefined ? undefined : testsHeight + '%',
  } as CSSProperties;

  const attemptUrl = attempt && endpoint + '/' + attempt.id;
  const fileQuery = (path: string) => '/file?path=' + encodeURIComponent(path);

  useEffect(() => {
    const viewport = window.matchMedia(wideHelper);
    const update = () => setSideBySide(viewport.matches);
    viewport.addEventListener('change', update);
    return () => viewport.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    if (!attemptUrl) return;
    const url = attemptUrl;
    let current = true;
    setLoading(true);
    setIssue('');
    setFiles([]);
    setDocs(new Map());
    setClosedFiles([]);
    setTestResult(null);
    setSelected(null);
    setShowReview(false);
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

  async function exportExercise() {
    setExporting(true);
    setIssue('');
    try {
      const bundle = await api<unknown>('/problems/' + encodeURIComponent(problem.id) + '/codebase/bundle');
      const url = URL.createObjectURL(new Blob([JSON.stringify(bundle, null, 2) + '\n'], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = problem.id + '.codebase.json';
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      setIssue(errorText(error));
    } finally {
      setExporting(false);
    }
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
    setShowReview(false);
    if (docs.has(path)) {
      setSelected(path);
      return;
    }
    setLoading(true);
    setIssue('');
    try {
      const { source } = await api<{ source: string }>(attemptUrl + fileQuery(path));
      setDocs((current) => new Map(current).set(path, { source, saved: source }));
      setClosedFiles((current) => current.filter((closed) => closed !== path));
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
    setClosedFiles((current) => [...current, path]);
    if (selected === path) setSelected(open[index + 1] ?? open[index - 1] ?? null);
  }

  async function saveOrRun(next: 'save' | 'run' | 'review', testId?: string) {
    if (!attemptUrl || loading || action) return;
    setAction(next);
    setIssue('');
    if (next === 'run') {
      setShowTests(true);
      setTestView('output');
      setTestResult(null);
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
        setTestResult(await api<RunResult>(attemptUrl + '/run-tests', {
          method: 'POST', ...(testId && { body: JSON.stringify({ testId }) }),
        }));
      }
      if (next === 'review') setShowReview(true);
    } catch (error) {
      setIssue(errorText(error));
    } finally {
      if (dirty) setSavedRevision((count) => count + 1);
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
          <div className="codebase-actions codebase-heading-details">
            {attempt && <button ref={problemToggle} className="codebase-pane-toggle" aria-expanded={showProblem} aria-controls="codebase-problem"
              onClick={() => setShowProblem(!showProblem)}>Problem &amp; files</button>}
            <p className="quiet">{problem.difficulty} · Codebase {problem.aiAssisted && <span className="tag">AI Assisted</span>}</p>
          </div>
        </div>
        <div className="codebase-actions">
          <button disabled={exporting} onClick={() => void exportExercise()}>{exporting ? 'Exporting…' : 'Export exercise'}</button>
          {attempt && problem.aiAssisted && <button ref={helperToggle} className="codebase-pane-toggle" aria-expanded={helperOpen}
            aria-controls="codebase-helper" onClick={() => setShowHelper(!showHelper)}>AI Helper</button>}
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
      <div className="codebase-layout" style={layoutStyle} data-problem-open={Boolean(attempt && showProblem)}
        data-helper-side={helperOpen && helperOnRight}>
        <aside id="codebase-problem" className="prompt codebase-problem" aria-labelledby="codebase-problem-heading" hidden={Boolean(attempt && !showProblem)}>
          <div className="codebase-problem-brief">
            <div className="codebase-pane-heading">
              <h2 id="codebase-problem-heading">Problem</h2>
              {attempt && <button className="plain" aria-label="Close problem pane" title="Close problem pane" onClick={() => {
                setShowProblem(false);
                problemToggle.current?.focus();
              }}>×</button>}
            </div>
            <p>{problem.statement}</p>
          </div>
          {files.length > 0 && <nav className="project-files" aria-labelledby="project-files-heading">
            <h3 id="project-files-heading">Project files</h3>
            <FileTree files={files} selected={selected} open={openFile} />
          </nav>}
        </aside>
        {attempt && <PaneDivider orientation="vertical" label="problem and files pane" controls="codebase-problem"
          minimum={problemMinimum} otherMinimum={workbenchMinimum} onResize={setProblemSize} collapsed={!showProblem}
          onToggle={() => setShowProblem((open) => !open)} />}
        {attempt && <div className="codebase-workbench" data-helper-open={problem.aiAssisted ? helperOpen : undefined} data-helper-side={helperOnRight}>
          <div className="codebase-editor-group" data-tests-open={problem.canRunTests ? showTests : undefined}>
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
                    {loading ? 'Opening…' : action === 'save' || action === 'review' ? 'Saving…' : action === 'run' ? 'Running tests…' : dirty ? 'Unsaved changes' : active ? 'Saved' : ''}
                  </span>
                  {closedFiles.length > 0 && <button disabled={loading || action !== null} title={'Reopen ' + closedFiles.at(-1)}
                    onClick={() => openFile(closedFiles[closedFiles.length - 1])}>Reopen file</button>}
                  <button disabled={!dirty || loading || action !== null} onClick={() => saveOrRun('save')}>Save files</button>
                  <button disabled={loading || action !== null} onClick={() => {
                    if (showReview) setShowReview(false);
                    else if (dirty) void saveOrRun('review');
                    else setShowReview(true);
                  }}>{showReview ? 'Back to editor' : dirty ? 'Save & review changes' : 'Review changes'}</button>
                  {problem.canRunTests && <button className="primary" disabled={loading || action !== null || !files.length}
                    onClick={() => saveOrRun('run')}>Run tests</button>}
                </div>
              </div>
              {showReview && attemptUrl ? <CodebaseReview key={attempt.id} attemptUrl={attemptUrl} revision={attempt.revision} />
                : active && selected && <Suspense fallback={<div className="editor-loading">Loading editor…</div>}>
                <Editor key={attempt.id + '/' + selected} label={selected} initialValue={active.source} readOnly={loading || action === 'run' || action === 'review'}
                  language={selected.endsWith('.py') ? 'python' : 'plaintext'} onChange={(source) => editFile(selected, source)} />
              </Suspense>}
              {!showReview && !loading && !selected && files.length > 0 && <p className="editor-loading">Open a file from the project tree.</p>}
            </div>
            {problem.canRunTests && <PaneDivider orientation="horizontal" label="project tests pane" controls="codebase-tests" paneSide="after"
              minimum={120} otherMinimum={180} onResize={setTestsHeight} collapsed={!showTests}
              onToggle={() => setShowTests((open) => !open)} />}
            {problem.canRunTests && <section id="codebase-tests" className="results codebase-test-result" aria-label="Project tests">
              <div className="codebase-test-toolbar">
                <div className="segmented" role="group" aria-label="Test views">
                  <button aria-pressed={showTests && testView === 'suite'} aria-controls="codebase-test-content"
                    onClick={() => { setTestView('suite'); setShowTests(true); }}>Suite</button>
                  <button aria-pressed={showTests && testView === 'output'} aria-controls="codebase-test-content"
                    onClick={() => { setTestView('output'); setShowTests(true); }}>Results</button>
                </div>
                <button className="plain" aria-controls="codebase-test-content" aria-expanded={showTests}
                  onClick={() => setShowTests(!showTests)}>{showTests ? 'Collapse tests' : 'Expand tests'}</button>
              </div>
              <div id="codebase-test-content" className="codebase-test-content" hidden={!showTests}>
                {testView === 'suite' ? <>
                  <p className="quiet">Run tests checks the project’s Python test suite.</p>
                  {testFiles.length > 0 && <ul className="codebase-test-files" aria-label="Test files">
                    {testFiles.map((path) => <li key={path}>
                      <button className="plain" disabled={loading || action !== null} onClick={() => openFile(path)}>{path}</button>
                    </li>)}
                  </ul>}
                </> : testResult ? <>
                  <div className="result-bar">
                    <strong role="status" className={testResult.status === 'completed' ? 'good' : 'bad'}>{testLabels[testResult.status]}</strong>
                    <span className="quiet">{testResult.durationMs} ms</span>
                  </div>
                  {testResult.message && <p>{testResult.message}</p>}
                  {testResult.tests && testResult.tests.length > 0 && <ul className="codebase-case-results">
                    {testResult.tests.map((item) => <li key={item.id}>
                      <div className="codebase-case-heading">
                        <span className={item.status === 'passed' ? 'good' : item.status === 'skipped' ? 'quiet' : 'bad'}>{caseLabels[item.status]}</span>
                        <code>{item.id}</code>
                        {item.rerunnable !== false && <button className="plain" disabled={loading || action !== null}
                          aria-label={'Rerun ' + item.id} onClick={() => void saveOrRun('run', item.id)}>Rerun</button>}
                      </div>
                      {item.details && <details><summary>Details</summary><pre>{item.details}</pre></details>}
                    </li>)}
                  </ul>}
                  {(testResult.stdout || testResult.stderr) && (testResult.tests?.length
                    ? <details><summary>Console output</summary><pre>{[testResult.stdout, testResult.stderr].filter(Boolean).join('\n')}</pre></details>
                    : <pre>{[testResult.stdout, testResult.stderr].filter(Boolean).join('\n')}</pre>)}
                </> : action === 'run' ? <p className="quiet" role="status">Running project tests…</p>
                  : <p className="quiet">Run tests to see the results here.</p>}
              </div>
            </section>}
          </div>
          {problem.aiAssisted && <PaneDivider orientation={helperOnRight ? 'vertical' : 'horizontal'}
            label="AI Helper pane" controls="codebase-helper" paneSide="after"
            minimum={helperOnRight ? helperMinimum : 260} otherMinimum={helperOnRight ? editorMinimum : editorGroupHeight}
            onResize={helperOnRight ? setHelperWidth : setHelperHeight} collapsed={!helperOpen}
            onToggle={() => setShowHelper((open) => !open)} />}
          {problem.aiAssisted && attemptUrl && <aside id="codebase-helper" className="results codebase-helper"
            hidden={!helperOpen} aria-labelledby="codebase-helper-heading">
            <div className="codebase-pane-heading">
              <h2 id="codebase-helper-heading">AI Helper</h2>
              <button className="plain" aria-label="Close AI Helper" title="Close AI Helper" onClick={() => {
                setShowHelper(false);
                helperToggle.current?.focus();
              }}>×</button>
            </div>
            <InterviewPanel key={attempt.id} endpoint={attemptUrl + '/helper'} shown={helperOpen} project={{
              activeFile: selected ?? undefined,
              savedRevision, saving: action !== null, unsavedChanges: dirty,
              testOutput: testResult ? outputForHelper(testResult) : undefined,
            }} />
          </aside>}
        </div>}
      </div>
    </main>
  </>;
}
