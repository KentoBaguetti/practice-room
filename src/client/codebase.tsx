import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import type { CodebaseAttempt, CodebaseChange, CodebaseFiles, CodebaseSubmission, CodebaseTestRun, CodebaseWorkspace, ProjectTestCaseResult, RunResult } from '../domain.ts';
import { useBeforeNavigate } from './navigation.ts';
import { useRunner } from './use-runner.ts';
import { api, errorText } from './api.ts';
import { CelebrationBurst } from './celebration-burst.tsx';
import type { CelebrationCue } from './celebration-burst.tsx';
import { projectTestsCleared } from './celebration.ts';
import { CodebaseSubmissions } from './codebase-submissions.tsx';
import { CodebaseReview } from './codebase-review.tsx';
import { InterviewPanel } from './interview.tsx';
import { ProjectFiles } from './project-files.tsx';
import { ProblemStatement } from './problem-statement.tsx';
import { ChevronDown, RunIcon } from './workspace-icons.tsx';
import { PaneDivider } from './pane-divider.tsx';
import { formatProjectTestOutput } from './test-output.ts';

const Editor = lazy(() => import('./editor.tsx').then(({ Editor }) => ({ default: Editor })));

const stackedProblem = '(max-width: 760px)';
const wideHelper = '(min-width: 960px)';
const problemMinimum = 220;
const editorMinimum = 310;
const helperMinimum = 300;
const dividerSize = 10;

type Action = 'save' | 'run' | 'submit' | 'review';
const actionLabels = { create: 'Creating…', delete: 'Deleting…', save: 'Saving…', review: 'Saving…', run: 'Running tests…', submit: 'Submitting…' };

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

function tabLabel(path: string, openPaths: string[]): string {
  const base = path.split('/').at(-1) ?? path;
  const duplicates = openPaths.filter((candidate) => (candidate.split('/').at(-1) ?? candidate) === base);
  if (duplicates.length <= 1) return base;
  const parts = path.split('/');
  return parts.length >= 2 ? parts.slice(-2).join('/') : path;
}

export function CodebaseScreen({ data, header, attemptId, selectAttempt }: {
  attemptId?: string;
  selectAttempt: (id: string) => void;
  data: CodebaseWorkspace; header: (canLeave: () => boolean) => ReactNode;
}) {
  const { problem } = data;
  const { runner, checking, checkRunner } = useRunner('python', problem.canRunTests);
  const endpoint = '/problems/' + encodeURIComponent(problem.id) + '/codebase/attempts';
  const [attempts, setAttempts] = useState(data.attempts);
  const attempt = attempts.find(({ id }) => id === attemptId) ?? attempts[0];
  const [files, setFiles] = useState<string[]>([]);
  const [docs, setDocs] = useState<Map<string, Document>>(new Map());
  const [closedFiles, setClosedFiles] = useState<string[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [action, setAction] = useState<Action | 'create' | 'delete' | null>(null);
  const [showReview, setShowReview] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [savedRevision, setSavedRevision] = useState(0);
  const [helperActivity, setHelperActivity] = useState(0);
  const [liveResult, setLiveResult] = useState<RunResult | null>(null);
  const [rerun, setRerun] = useState(false);
  const [lastRun, setLastRun] = useState<CodebaseTestRun>();
  const [celebration, setCelebration] = useState<CelebrationCue | null>(null);
  const [testResultStale, setTestResultStale] = useState(false);
  const [submissions, setSubmissions] = useState<CodebaseSubmission[]>();
  const [showSubmissions, setShowSubmissions] = useState(false);
  const [showTests, setShowTests] = useState(false);
  const [liveCases, setLiveCases] = useState<ProjectTestCaseResult[]>([]);
  const [changedPaths, setChangedPaths] = useState(new Map<string, CodebaseChange['status']>());
  const attemptMenu = useRef<HTMLDetailsElement>(null);
  const autoStarted = useRef(false);
  const [createdId, setCreatedId] = useState<string>();
  const [showSidePane, setShowSidePane] = useState(false);
  const [sideTab, setSideTab] = useState<'helper' | 'interviewer'>(() => (problem.aiAssisted ? 'helper' : 'interviewer'));
  const [revealLine, setRevealLine] = useState<{ path: string; line: number; token: number } | null>(null);
  const [showProblem, setShowProblem] = useState(() => !window.matchMedia(stackedProblem).matches);
  const [sideBySide, setSideBySide] = useState(() => window.matchMedia(wideHelper).matches);
  const [problemSize, setProblemSize] = useState<number>();
  const [helperWidth, setHelperWidth] = useState<number>();
  const [helperHeight, setHelperHeight] = useState<number>();
  const [testsHeight, setTestsHeight] = useState<number>();
  const problemToggle = useRef<HTMLButtonElement>(null);
  const helperToggle = useRef<HTMLButtonElement>(null);
  const [issue, setIssue] = useState('');
  const dirtyPaths = new Set([...docs.entries()].filter(([, { source, saved }]) => source !== saved).map(([path]) => path));
  const dirty = dirtyPaths.size > 0;
  const openPaths = [...docs.keys()];
  const active = selected ? docs.get(selected) : undefined;
  const testFiles = files.filter((path) => path.startsWith('tests/') && path.endsWith('.py'));
  // A saved run may predate changes on disk. Keep it separate from live reruns and assistant context.
  const history = !liveResult && action !== 'run' ? lastRun : undefined;
  const testResult = action === 'run' ? undefined : liveResult ?? history?.result;
  const testCases = history ? history.result.tests ?? [] : liveCases;
  const passedTests = testCases.filter((item) => item.status === 'passed').length;
  const totalTests = testCases.length;
  const activeSideTab: 'helper' | 'interviewer' = problem.aiAssisted ? sideTab : 'interviewer';
  const sidePaneOpen = showSidePane;
  const sidePaneOnRight = sideBySide;
  const editorGroupHeight = showTests ? 310 : 200;
  const workbenchMinimum = editorMinimum + (sidePaneOpen && sidePaneOnRight ? helperMinimum + dividerSize : 0);
  const formattedTestOutput = liveResult ? formatProjectTestOutput(liveResult, testResultStale) : undefined;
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
    function dismissAttemptMenu(event: PointerEvent) {
      const menu = attemptMenu.current;
      if (menu?.open && event.target instanceof Node && !menu.contains(event.target)) menu.open = false;
    }
    document.addEventListener('pointerdown', dismissAttemptMenu);
    return () => document.removeEventListener('pointerdown', dismissAttemptMenu);
  }, []);

  useEffect(() => {
    if (attempts.length || autoStarted.current) return;
    autoStarted.current = true;
    void newAttempt();
  }, [attempts.length]);

  // Keep links and reloads on the displayed attempt, including a newly
  // created starter. A late creation response after leaving cannot redirect.
  useEffect(() => {
    if (createdId) {
      setCreatedId(undefined);
      selectAttempt(createdId);
    } else if (attempt && attempt.id !== attemptId) selectAttempt(attempt.id);
  }, [createdId, attempt, attemptId, selectAttempt]);

  useEffect(() => {
    setChangedPaths(new Map());
  }, [attemptUrl]);

  useEffect(() => {
    let current = true;
    if (attemptUrl) {
      api<{ changes: CodebaseChange[] }>(attemptUrl + '/changes').then(({ changes }) => {
        if (current) setChangedPaths(new Map(changes.map(({ path, status }) => [path, status])));
      }, () => { /* The diff view reports unavailable starter revisions when opened. */ });
    }
    return () => { current = false; };
  }, [attemptUrl, savedRevision]);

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
    setSubmissions(undefined);
    setShowSubmissions(false);
    setDocs(new Map());
    setClosedFiles([]);
    setLiveResult(null);
    setLiveCases([]);
    setLastRun(undefined);
    setRerun(false);
    setTestResultStale(false);
    if (problem.canRunTests) {
      api<{ runs: CodebaseTestRun[] }>(url + '/test-runs').then(({ runs }) => {
        if (current) setLastRun(runs[0]);
      }, () => { /* History is optional. The editor and new runs remain available. */ });
    }
    setRevealLine(null);
    setSelected(null);
    setShowReview(false);
    async function load() {
      try {
        const { files, submissions } = await api<CodebaseFiles>(url);
        if (!current) return;
        setFiles(files);
        setSubmissions(submissions);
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
  }, [attempt, attemptUrl, problem.canRunTests]);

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

  useBeforeNavigate(canLeave);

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
      setAttempts((current) => [created, ...current]);
      setCreatedId(created.id);
    } catch (error) {
      setIssue(errorText(error));
      setLoading(false);
    }
  }

  async function openFile(path: string, line?: number) {
    if (!attemptUrl || loading || action) return;
    setShowReview(false);
    if (docs.has(path)) {
      setSelected(path);
      if (line) setRevealLine((current) => ({ path, line, token: (current?.token ?? 0) + 1 }));
      return;
    }
    setLoading(true);
    setIssue('');
    try {
      const { source } = await api<{ source: string }>(attemptUrl + fileQuery(path));
      setDocs((current) => new Map(current).set(path, { source, saved: source }));
      setClosedFiles((current) => current.filter((closed) => closed !== path));
      setSelected(path);
      if (line) setRevealLine((current) => ({ path, line, token: (current?.token ?? 0) + 1 }));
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

    removeTab(path);
    setClosedFiles((current) => [...current, path]);
  }

  function removeTab(path: string) {
    const open = [...docs.keys()];
    const index = open.indexOf(path);
    const remaining = new Map(docs);
    remaining.delete(path);
    setDocs(remaining);
    if (selected === path) setSelected(open[index + 1] ?? open[index - 1] ?? null);
  }

  async function updateFile(operation: 'create' | 'delete', path: string) {
    if (!attemptUrl || loading || action) return;
    setAction(operation);
    setIssue('');
    try {
      const url = attemptUrl + fileQuery(path);
      if (operation === 'create') {
        if (files.includes(path)) throw new Error('A file with this path already exists.');
        await api(url, { method: 'PUT', headers: { 'If-None-Match': '*' }, body: JSON.stringify({ source: '' }) });
        setFiles((current) => [...current, path].sort());
        setDocs((current) => new Map(current).set(path, { source: '', saved: '' }));
        setSelected(path);
        setRevealLine((current) => ({ path, line: 1, token: (current?.token ?? 0) + 1 }));
        setShowReview(false);
      } else {
        if (changedPaths.get(path) !== 'added') throw new Error('Only files added to this attempt can be deleted.');
        await api(url, { method: 'DELETE' });
        setFiles((current) => current.filter((file) => file !== path));
        removeTab(path);
        if (selected === path) setShowReview(false);
      }
      setClosedFiles((current) => current.filter((file) => file !== path));
      setTestResultStale(true);
      setSavedRevision((count) => count + 1);
    } finally {
      setAction(null);
    }
  }

  function openResults(view: 'tests' | 'submissions') {
    setShowTests(true);
    setShowSubmissions(view === 'submissions');
  }

  async function saveOrRun(next: Action, testId?: string) {
    const execute = next === 'run' || next === 'submit';
    if (!attemptUrl || loading || action || (execute && !runner?.ready)) return;
    setAction(next);
    setIssue('');
    if (execute) openResults(next === 'submit' ? 'submissions' : 'tests');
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
        const result = await api<RunResult>(attemptUrl + '/run-tests', {
          method: 'POST', ...(testId && { body: JSON.stringify({ testId }) }),
        });
        if (result.status === 'runner_error') void checkRunner();
        setTestResultStale(false);
        setRerun(Boolean(testId));
        setLiveResult(result);
        if (!testId) {
          setLiveCases(result.tests ?? []);
          if (projectTestsCleared(result)) {
            const total = result.tests?.length ?? 0;
            setCelebration({ key: Date.now(), passed: total, total });
          }
        } else {
          const cases = result.tests ?? [];
          const previous = dirty || testResultStale || !cases.length ? [] : liveCases;
          setLiveCases([...new Map([...previous, ...cases].map((item) => [item.id, item])).values()]);
        }
      }
      if (next === 'submit') {
        const submission = await api<CodebaseSubmission>(attemptUrl + '/submit', { method: 'POST' });
        setSubmissions((current) => [submission, ...(current ?? [])].slice(0, 25));
        if (submission.verdict === 'incomplete') void checkRunner();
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
    setTestResultStale(true);
    setDocs((current) => {
      const document = current.get(path);
      return document ? new Map(current).set(path, { ...document, source }) : current;
    });
  }

  return <>
    {header(canLeave)}
    <CelebrationBurst cue={celebration} />
    <main className="workspace-page">
      <div className="workspace-heading codebase-heading">
        <div className="codebase-title-block">
          <h1>{problem.title}</h1>
          <p className="codebase-meta quiet">
            <span className="difficulty-badge" data-level={problem.difficulty.toLowerCase()}>{problem.difficulty}</span>
            <span aria-hidden="true">·</span>
            <span>Codebase</span>
            {problem.aiAssisted && <span className="tag">AI Assisted</span>}
          </p>
        </div>
        <div className="codebase-heading-controls">
          {attempt && <div className="segmented codebase-pane-toggles" role="group" aria-label="Workspace panes">
            <button ref={problemToggle} type="button" className="codebase-pane-toggle" aria-expanded={showProblem}
              aria-pressed={showProblem} aria-controls="codebase-problem"
              onClick={() => setShowProblem(!showProblem)}>Problem</button>
            <button ref={helperToggle} type="button" className="codebase-pane-toggle"
              aria-expanded={sidePaneOpen} aria-pressed={sidePaneOpen}
              aria-controls="codebase-helper" onClick={() => setShowSidePane((open) => !open)}>
              {problem.aiAssisted ? 'Assist / Interview' : 'Interviewer'}
            </button>
          </div>}
          {attempt ? <details className="codebase-attempt-menu" ref={attemptMenu}
            onBlur={(event) => {
              // Pointer clicks may blur the summary without focusing the clicked item.
              if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Escape' || !event.currentTarget.open) return;
              event.currentTarget.open = false;
              event.currentTarget.querySelector('summary')?.focus();
            }}>
            <summary>Attempt {attempts.length - attempts.findIndex(({ id }) => id === attempt.id)} <ChevronDown /></summary>
            <div className="codebase-attempt-options">
              {attempts.map((item, index) => <button key={item.id} type="button" className="plain"
                aria-current={item.id === attempt.id || undefined} disabled={loading || action !== null || item.id === attempt.id}
                onClick={() => {
                  if (canLeave()) {
                    selectAttempt(item.id);
                    if (attemptMenu.current) attemptMenu.current.open = false;
                  }
                }}>Attempt {attempts.length - index} <span className="quiet">· {item.revision}</span></button>)}
              <button type="button" className="plain" disabled={loading || action !== null} onClick={() => {
                void newAttempt();
                if (attemptMenu.current) attemptMenu.current.open = false;
              }}>New attempt</button>
              <button type="button" className="plain" disabled={exporting} onClick={() => {
                if (attemptMenu.current) attemptMenu.current.open = false;
                void exportExercise();
              }}>{exporting ? 'Exporting…' : 'Export exercise'}</button>
            </div>
          </details> : loading || !issue
            ? <span className="quiet" role="status">Opening workspace…</span>
            : <button type="button" onClick={() => void newAttempt()}>Retry opening workspace</button>}
        </div>
      </div>
      {issue && <p className="notice" role="alert">{issue}
        <button type="button" className="plain" aria-label="Dismiss error" onClick={() => setIssue('')}>×</button>
      </p>}
      {runner && !runner.ready && <div className="notice" role="status">
        <span>{runner.message}</span>
        <button type="button" disabled={checking} onClick={() => void checkRunner()}>Check runner</button>
      </div>}
      <div className="codebase-layout" style={layoutStyle} data-problem-open={Boolean(attempt && showProblem)}
        data-helper-side={sidePaneOpen && sidePaneOnRight}>
        <aside id="codebase-problem" className="prompt codebase-problem" aria-labelledby="codebase-problem-heading" hidden={Boolean(attempt && !showProblem)}>
          <div className="codebase-problem-brief">
            <div className="codebase-pane-heading">
              <h2 id="codebase-problem-heading">Problem</h2>
              {attempt && <button className="plain" aria-label="Close problem pane" title="Close problem pane" onClick={() => {
                setShowProblem(false);
                problemToggle.current?.focus();
              }}>×</button>}
            </div>
            <ProblemStatement text={problem.statement} />
            {problem.inputFormat && <><h3>Input</h3><p>{problem.inputFormat}</p></>}
            {problem.outputFormat && <><h3>Output</h3><p>{problem.outputFormat}</p></>}
            {problem.constraints && problem.constraints.length > 0 && <>
              <h3>Constraints</h3>
              <ul>{problem.constraints.map((item) => <li key={item}>{item}</li>)}</ul>
            </>}
          </div>
          {attemptUrl && <ProjectFiles key={attemptUrl} files={files} selected={selected} dirtyPaths={dirtyPaths}
            changedPaths={changedPaths} open={(path) => void openFile(path)} busy={loading || action !== null}
            updateFile={updateFile} />}
        </aside>
        {attempt && showProblem && <PaneDivider orientation="vertical" label="problem and files pane" controls="codebase-problem"
          minimum={problemMinimum} otherMinimum={workbenchMinimum} onResize={setProblemSize} collapsed={!showProblem}
          onToggle={() => setShowProblem((open) => !open)} />}
        {attempt && <div className="codebase-workbench" data-helper-open={sidePaneOpen} data-helper-side={sidePaneOnRight}>
          <div className="codebase-editor-group" data-tests-open={problem.canRunTests ? showTests : undefined}>
            <div className="editor-shell codebase-editor">
              <div className="editor-bar">
                <div className="project-file-status">
                  <nav className="codebase-tabs" aria-label="Open files">
                    {[...docs.entries()].map(([path, { source, saved }]) => (
                      <div className="codebase-tab" key={path} data-active={selected === path}>
                        <button aria-current={selected === path ? 'page' : undefined} title={path} onClick={() => void openFile(path)}>
                          <span>{tabLabel(path, openPaths)}</span>
                          {source !== saved && <span className="dirty-dot" aria-label="Unsaved changes" />}
                        </button>
                        <button className="codebase-tab-close" aria-label={'Close ' + path} title={'Close ' + path}
                          disabled={loading || action !== null} onClick={() => closeFile(path)}>×</button>
                      </div>
                    ))}
                  </nav>
                  <span className="save-state" role="status">
                    {loading ? 'Opening…' : action ? actionLabels[action] : dirty ? 'Unsaved changes' : active ? 'Saved' : ''}
                  </span>
                </div>
                <div className="codebase-actions">
                  {closedFiles.length > 0 && <button disabled={loading || action !== null} title={'Reopen ' + closedFiles.at(-1)}
                    onClick={() => openFile(closedFiles[closedFiles.length - 1])}>Reopen file</button>}
                  <button disabled={!dirty || loading || action !== null} onClick={() => saveOrRun('save')}>Save files</button>
                  <button disabled={!selected || loading || action !== null} aria-pressed={showReview} onClick={() => {
                    if (showReview) setShowReview(false);
                    else if (dirty) void saveOrRun('review');
                    else setShowReview(true);
                  }}>{showReview ? 'Code' : dirty ? 'Save & diff' : 'Diff'}</button>
                  {problem.canRunTests && <button className="code-action action-run" title="Run tests (⌘/Ctrl + Enter)"
                    disabled={!runner?.ready || loading || action !== null || !files.length}
                    onClick={() => saveOrRun('run')}><RunIcon />Run tests</button>}
                  {submissions && <button className="code-action action-submit" title="Save files and run private author checks"
                    disabled={!runner?.ready || loading || action !== null || !files.length}
                    onClick={() => saveOrRun('submit')}>Submit</button>}
                </div>
              </div>
              {showReview && attemptUrl && selected ? <CodebaseReview key={JSON.stringify([attemptUrl, selected, savedRevision])}
                path={selected} attemptUrl={attemptUrl} revision={attempt.revision} />
                : active && selected && <Suspense fallback={<div className="editor-loading">Loading editor…</div>}>
                <Editor key={attempt.id + '/' + selected} label={selected} initialValue={active.source} readOnly={loading || action === 'run' || action === 'submit' || action === 'review'}
                  language={selected.endsWith('.py') ? 'python' : 'plaintext'}
                  revealLine={revealLine?.path === selected ? { line: revealLine.line, token: revealLine.token } : null}
                  onRun={problem.canRunTests ? () => void saveOrRun('run') : undefined}
                  onSave={() => { if (dirty) void saveOrRun('save'); }}
                  onChange={(source) => editFile(selected, source)} />
              </Suspense>}
              {!showReview && !loading && !selected && files.length > 0 && <p className="editor-loading">Open a file from the project tree.</p>}
            </div>
            {problem.canRunTests && showTests && <PaneDivider orientation="horizontal" label="project tests pane" controls="codebase-tests" paneSide="after"
              minimum={120} otherMinimum={180} onResize={setTestsHeight} collapsed={!showTests}
              onToggle={() => setShowTests((open) => !open)} />}
            {problem.canRunTests && <section id="codebase-tests" className="results codebase-test-result" aria-label="Project tests">
              <div className="codebase-test-toolbar">
                <div className="codebase-test-toolbar-left">
                  {submissions ? <div className="pane-switch" role="group" aria-label="Project results">
                    <button aria-pressed={!showSubmissions} onClick={() => openResults('tests')}>Tests</button>
                    <button aria-pressed={showSubmissions} onClick={() => openResults('submissions')}>Submissions</button>
                  </div> : <strong>Tests</strong>}
                  {!showSubmissions && testResult && (history || testResult.status !== 'runner_error' || runner?.ready) && <span className={'codebase-test-summary ' + (testResult.status === 'completed' ? 'good' : 'bad')} role="status">
                    {history && <span className="quiet">{history.testId ? 'Last rerun' : 'Last run'} · </span>}
                    {liveResult && rerun && <span className="quiet">Rerun · </span>}
                    {totalTests > 0 ? `${passedTests}/${totalTests} passed` : testLabels[testResult.status]}
                    {testResultStale && <span className="quiet"> · edited</span>}
                  </span>}
                </div>
                <button className="plain" aria-controls="codebase-test-content" aria-expanded={showTests}
                  onClick={() => setShowTests(!showTests)}>{showTests ? 'Collapse' : 'Expand'} {showSubmissions ? 'submissions' : 'tests'}</button>
              </div>
              {showSubmissions && submissions ? <div id="codebase-test-content" className="codebase-test-content"
                key={submissions[0]?.id ?? 'empty'} hidden={!showTests}>
                <CodebaseSubmissions submissions={submissions} pending={action === 'submit'} />
              </div> : <div id="codebase-test-content" className="codebase-test-content" hidden={!showTests}>
                {testFiles.length > 0 && <ul className="codebase-test-files" aria-label="Test files">
                  {testFiles.map((path) => <li key={path}>
                    <button className="plain" disabled={loading || action !== null} onClick={() => openFile(path)}>{path}</button>
                  </li>)}
                </ul>}
                {testResult ? <>
                  {(history || testResult.status !== 'runner_error') && <div className="result-bar">
                    <strong role="status" className={testResult.status === 'completed' ? 'good' : 'bad'}>{testLabels[testResult.status]}</strong>
                    <span className="quiet">{testResult.durationMs} ms{testResultStale ? ' · Edited since run' : ''}</span>
                  </div>}
                  {testResult.message && (history || testResult.status !== 'runner_error' || runner?.ready) && <p>{testResult.message}</p>}
                  {testCases.length > 0 && <ul className="codebase-case-results">
                    {testCases.map((item) => <li key={item.id}>
                      <div className="codebase-case-heading">
                        <span className={item.status === 'passed' ? 'good' : item.status === 'skipped' ? 'quiet' : 'bad'}><i className="test-status-dot" aria-hidden="true" />{caseLabels[item.status]}</span>
                        <code>{item.id}</code>
                        {item.rerunnable !== false && <button className="plain" disabled={!runner?.ready || loading || action !== null}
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
              </div>}
            </section>}
          </div>
          {sidePaneOpen && <PaneDivider orientation={sidePaneOnRight ? 'vertical' : 'horizontal'}
            label={problem.aiAssisted ? 'AI Helper and Interviewer pane' : 'Interviewer pane'} controls="codebase-helper" paneSide="after"
            minimum={sidePaneOnRight ? helperMinimum : 260} otherMinimum={sidePaneOnRight ? editorMinimum : editorGroupHeight}
            onResize={sidePaneOnRight ? setHelperWidth : setHelperHeight} collapsed={!sidePaneOpen}
            onToggle={() => setShowSidePane((open) => !open)} />}
          {attemptUrl && <aside id="codebase-helper" className="results codebase-helper"
            hidden={!sidePaneOpen} aria-labelledby="codebase-helper-heading">
            <div className="codebase-pane-heading codebase-helper-header">
              {problem.aiAssisted ? <div className="segmented" role="group" aria-label="Conversation pane" id="codebase-helper-heading">
                <button type="button" aria-pressed={activeSideTab === 'helper'} onClick={() => setSideTab('helper')}>AI Helper</button>
                <button type="button" aria-pressed={activeSideTab === 'interviewer'} onClick={() => setSideTab('interviewer')}>Interviewer</button>
              </div> : <h2 id="codebase-helper-heading">Interviewer</h2>}
              <button className="plain" aria-label="Close side pane" title="Close side pane" onClick={() => {
                setShowSidePane(false);
                helperToggle.current?.focus();
              }}>×</button>
            </div>
            {problem.aiAssisted && <InterviewPanel key={attempt.id + '/helper'} endpoint={attemptUrl + '/helper'}
              shown={sidePaneOpen && activeSideTab === 'helper'} project={{
                kind: 'helper',
                activeFile: selected ?? undefined,
                savedRevision, saving: action !== null, unsavedChanges: dirty,
                testOutput: formattedTestOutput, testOutputStale: testResultStale,
                files,
                onSaveFiles: () => void saveOrRun('save'),
                onOpenFile: (path, line) => void openFile(path, line),
                onReply: () => setHelperActivity((count) => count + 1),
              }} />}
            <InterviewPanel key={attempt.id + '/interviewer'} endpoint={attemptUrl + '/interviewer'}
              shown={sidePaneOpen && activeSideTab === 'interviewer'} project={{
                kind: 'interviewer',
                activeFile: selected ?? undefined,
                savedRevision, contextVersion: helperActivity, saving: action !== null, unsavedChanges: dirty,
                testOutput: formattedTestOutput, testOutputStale: testResultStale,
                files,
                onSaveFiles: () => void saveOrRun('save'),
                onOpenFile: (path, line) => void openFile(path, line),
              }} />
          </aside>}
        </div>}
      </div>
    </main>
  </>;
}
