import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent } from 'react';
import { api, errorText } from './api.ts';
import { CelebrationBurst } from './celebration-burst.tsx';
import type { CelebrationCue } from './celebration-burst.tsx';
import { submissionCleared } from './celebration.ts';
import { caseFeedback, verdicts } from './test-output.ts';
import { CaseValues } from './case-values.tsx';
import { SubmissionHistory } from './submission-history.tsx';
import { SaveCase } from './save-case.tsx';
import { changeCases, checkSavedCase, loadCases, runSavedCases } from './saved-cases.ts';
import { ClassCase } from './class-case.tsx';
import { InterviewPanel } from './interview.tsx';
import { ProblemStatement } from './problem-statement.tsx';
import { ChevronDown, RunIcon } from './workspace-icons.tsx';
import { PaneDivider } from './pane-divider.tsx';
import { useBeforeNavigate } from './navigation.ts';
import { useGenerationAvailable, useRunner } from './use-runner.ts';
import { formatLabels } from './library-filters.ts';
import { Header } from './header.tsx';
import type { TimerReader } from './practice-timer.tsx';
import { MAX_PROBLEM_CASES, functionArgumentExample, isLanguage, languages, suppliedParameterGuide, suppliedTypes } from '../domain.ts';
import type { Language, ProblemCaseState, ProblemWorkspace, RunBatchResult, RunResult, Submission } from '../domain.ts';

import './workspace.css';

const Editor = lazy(() => import('./editor.tsx').then(({ Editor }) => ({ default: Editor })));

const languageOptions = Object.keys(languages).filter(isLanguage);
const wideInterview = '(min-width: 960px)';
const problemMin = 240;
const editorMin = 320;
const interviewMin = 300;
const divider = 10;

export interface WorkspaceNavigation {
  language: Language;
  selectLanguage: (language: Language) => void;
  leave: () => void;
}

function CaseTools({ cases, disabled, onCustom, onRemove, onGenerate, onApprove }: {
  cases: ProblemCaseState;
  disabled: boolean;
  onCustom: () => void;
  onRemove?: () => void;
  onGenerate: (count: number) => void;
  onApprove: () => void;
}) {
  const available = useGenerationAvailable();
  const remaining = MAX_PROBLEM_CASES - cases.caseCount;
  const needsApproval = !cases.testCount || cases.unapprovedGeneratedCount > 0;
  return (
    <div className="case-tools">
      <button popoverTarget="case-options" disabled={disabled} aria-label="Add or manage tests">+ Add</button>
      <div id="case-options" popover="auto" className="workspace-menu" aria-label="Test options">
        <button popoverTarget="case-options" popoverTargetAction="hide" disabled={disabled} onClick={onCustom}>
          Custom input
        </button>
        {onRemove && <button popoverTarget="case-options" popoverTargetAction="hide" disabled={disabled} onClick={onRemove}>
          Remove saved case
        </button>}
        {needsApproval && cases.examples.length > 0 &&
          <button disabled={disabled} onClick={(event) => {
            event.currentTarget.parentElement?.hidePopover();
            onApprove();
          }}>
            {cases.testCount ? 'Approve generated tests for Submit' : 'Use examples for Submit'}
          </button>}
        {remaining === 0 ? <p className="quiet">All {MAX_PROBLEM_CASES} cases in use.</p>
          : available ? (
            <form className="case-generation" onSubmit={(event) => {
              event.preventDefault();
              if (disabled) return;
              event.currentTarget.parentElement?.hidePopover();
              onGenerate(Number(new FormData(event.currentTarget).get('count')));
            }}>
              <label htmlFor="generate-count">Cases to generate</label>
              <input id="generate-count" type="number" min={1} max={remaining} step={1} required
                name="count" key={remaining} defaultValue={Math.min(5, remaining)} disabled={disabled} />
              <button type="submit" disabled={disabled}>Generate test cases</button>
              <span className="quiet">{cases.caseCount} / {MAX_PROBLEM_CASES} cases</span>
            </form>
          ) : <p className="quiet">{available === null ? 'Checking Codex…'
            : 'Start Practice Room with Codex enabled to generate cases.'}</p>}
      </div>
    </div>
  );
}

export function Workspace({ data, language, selectLanguage, leave }: WorkspaceNavigation & { data: ProblemWorkspace }) {
  const { problem } = data;
  const { signature, classSignature } = problem;
  const [caseState, setCaseState] = useState<ProblemCaseState>(problem);
  const { examples, testCount, caseCount } = caseState;
  const remainingCases = Math.max(0, MAX_PROBLEM_CASES - caseCount);
  const [generationStatus, setGenerationStatus] = useState('');
  const [hasCustom, setHasCustom] = useState(!examples.length);
  const customField = useRef<HTMLTextAreaElement>(null);
  const resultsPane = useRef<HTMLDivElement>(null);
  const testList = useRef<HTMLDivElement>(null);
  const classInputExample = classSignature ? examples[0]?.input ?? JSON.stringify({
    constructorArgs: classSignature.constructorParameters.map(({ type }) => functionArgumentExample(type)),
    calls: classSignature.methods.slice(0, 1).map(({ name, parameters }) => ({
      method: name, args: parameters.map(({ type }) => functionArgumentExample(type)),
    })),
  }) : undefined;
  const [problemWidth, setProblemWidth] = useState<number>();
  const [resultsHeight, setResultsHeight] = useState<number>();
  const [showProblem, setShowProblem] = useState(() => !window.matchMedia('(max-width: 760px)').matches);
  const [interviewOpen, setInterviewOpen] = useState(false);
  const [sideBySide, setSideBySide] = useState(() => window.matchMedia(wideInterview).matches);
  const [interviewWidth, setInterviewWidth] = useState<number>();
  const [interviewHeight, setInterviewHeight] = useState<number>();
  const timer = useRef<TimerReader>(null);
  const interviewToggle = useRef<HTMLButtonElement>(null);
  const interviewPane = useRef<HTMLElement>(null);
  const problemToggle = useRef<HTMLButtonElement>(null);
  const [showResults, setShowResults] = useState(true);
  const argumentExample = signature
    ? JSON.stringify(signature.parameters.map(({ type }) => functionArgumentExample(type))).replaceAll(',', ', ')
    : undefined;
  const supplied = suppliedTypes(classSignature ? {
    parameters: [...classSignature.constructorParameters, ...classSignature.methods.flatMap(({ parameters }) => parameters)],
  } : signature);
  const endpoint = '/problems/' + encodeURIComponent(problem.id);
  const languageQuery = '?language=' + language;
  const languageName = languages[language].label;
  const initial = data.draft ?? problem.starter;
  const [source, setSource] = useState(initial);
  const [saveStatus, setSaveStatus] = useState('Draft ready');
  const [saveFailed, setSaveFailed] = useState(false);
  const latest = useRef(initial);
  const saved = useRef(initial);
  const writes = useRef<Promise<void>>(Promise.resolve());
  const [example, setExample] = useState(examples.length ? 0 : -1);
  const [customInput, setCustomInput] = useState('');
  const [savedCases, setSavedCases] = useState(() => loadCases(problem, language));
  // Only the leading problem examples have server-side indexes for Run and Run all.
  const allCases = [...examples, ...savedCases];
  const chosen = allCases[example];
  const savedCase = example >= examples.length ? chosen : undefined;
  const [singleRun, setSingleRun] = useState<{ example: number; result: RunResult } | null>(null);
  const [celebration, setCelebration] = useState<CelebrationCue | null>(null);
  const [batch, setBatch] = useState<(RunBatchResult & { saved?: boolean; cancelled?: boolean }) | null>(null);
  const savedRun = useRef<AbortController | null>(null);
  useEffect(() => () => {
    savedRun.current?.abort();
    savedRun.current = null;
  }, []);
  const [panel, setPanel] = useState<'tests' | 'result'>('tests');
  const [historyOpen, setHistoryOpen] = useState(false);
  const brief = useRef<HTMLElement>(null);
  const batchItem = (index: number) => batch?.cases[batch.saved ? index - examples.length : index];
  const selectedResult = panel === 'result' ? batchItem(example) : undefined;
  const result = panel === 'result' && singleRun?.example === example ? singleRun.result : selectedResult?.result;
  const feedback = result && caseFeedback(result, selectedResult?.passed);
  const passedCount = batch?.cases.filter(({ passed }) => passed).length ?? 0;
  const [submissions, setSubmissions] = useState(data.submissions);
  const [job, setJob] = useState<'run' | 'run-all' | 'run-saved' | 'submit' | 'approve-examples' | 'generate-tests' | null>(null);
  const [issue, setIssue] = useState('');
  const { runner, checking, checkRunner, runnerBusy, setRunnerBusy } = useRunner(language);
  const [navigating, setNavigating] = useState(false);

  // Reopening a question mid-submit can load a running row. Refresh only
  // that history once the runner is free, leaving the current editor intact.
  const pendingSubmission = submissions.some(item => item.status === 'running');
  useEffect(() => {
    if (!pendingSubmission || runnerBusy) return;
    let active = true;
    api<ProblemWorkspace>(endpoint + languageQuery).then(
      data => {
        if (!active) return;
        setSubmissions(current => current.map(item => item.status === 'running'
          ? data.submissions.find(update => update.id === item.id) ?? item
          : item));
      },
      error => { if (active) setIssue(errorText(error)); },
    );
    return () => { active = false; };
  }, [pendingSubmission, runnerBusy, endpoint, languageQuery]);

  useEffect(() => {
    const viewport = window.matchMedia(wideInterview);
    const resize = () => setSideBySide(viewport.matches);
    viewport.addEventListener('change', resize);
    return () => viewport.removeEventListener('change', resize);
  }, []);

  useEffect(() => {
    if (interviewOpen && !sideBySide) interviewPane.current?.scrollIntoView({ block: 'nearest' });
  }, [interviewOpen, sideBySide]);

  function persist(snapshot: string) {
    const request = writes.current.catch(() => {}).then(async () => {
      if (saved.current === snapshot) {
        if (latest.current === snapshot) {
          setSaveFailed(false);
          setSaveStatus('Draft saved');
        }
        return;
      }
      setSaveStatus('Saving draft…');
      try {
        await api(endpoint + '/draft' + languageQuery, { method: 'PUT', body: JSON.stringify({ source: snapshot }) });
        saved.current = snapshot;
        if (latest.current === snapshot) {
          setSaveFailed(false);
          setSaveStatus('Draft saved');
        }
      } catch (error) {
        if (latest.current === snapshot) {
          setSaveFailed(true);
          setSaveStatus(errorText(error));
        }
        throw error;
      }
    });
    writes.current = request;
    return request;
  }

  useEffect(() => {
    const timer = window.setTimeout(() => { void persist(source).catch(() => {}); }, 450);
    return () => window.clearTimeout(timer);
  }, [source]);

  useEffect(() => {
    function protect(event: BeforeUnloadEvent) {
      if (latest.current !== saved.current) event.preventDefault();
    }
    window.addEventListener('beforeunload', protect);
    return () => window.removeEventListener('beforeunload', protect);
  }, []);

  function changeDraft(value: string) {
    latest.current = value;
    setSource(value);
    setSaveFailed(false);
    setSaveStatus(value === saved.current ? 'Draft saved' : 'Unsaved changes');
  }

  async function generateTests(count: number) {
    if (job || navigating || !Number.isInteger(count) || count < 1 || count > remainingCases) return;
    setIssue('');
    setGenerationStatus('');
    setJob('generate-tests');
    try {
      const result = await api<ProblemCaseState & { added: number }>(endpoint + '/generate-tests', {
        method: 'POST', body: JSON.stringify({ count }),
      });
      setPanel('tests');
      setCaseState(result);
      setExample(result.examples.length - result.added);
      setBatch(null);
      setSingleRun(null);
      setGenerationStatus(result.added + ' of ' + count + ' requested cases added.');
    } catch (error) {
      setIssue(errorText(error));
    } finally {
      setJob(null);
    }
  }

  useEffect(() => {
    const list = testList.current;
    const active = list?.querySelector<HTMLButtonElement>('[aria-selected="true"]');
    if (!list || !active || list.scrollWidth <= list.clientWidth) return;
    const { left, right } = active.getBoundingClientRect();
    const bounds = list.getBoundingClientRect();
    if (left < bounds.left) list.scrollLeft += left - bounds.left - 3;
    else if (right > bounds.right) list.scrollLeft += right - bounds.right + 3;
  }, [example, panel, showResults, batch, singleRun]);

  useEffect(() => {
    const pane = resultsPane.current;
    if (!pane || pane.hidden) return;
    pane.scrollTop = 0;
    if (issue || result || (panel === 'result' && batch?.compileError)) pane.scrollIntoView({ block: 'nearest' });
  }, [issue, result, batch, panel, example]);

  useEffect(() => {
    if (!brief.current || !showProblem) return;
    brief.current.scrollTop = 0;
    if (historyOpen) brief.current.scrollIntoView({ block: 'nearest' });
  }, [historyOpen, submissions, showProblem]);

  async function runPersonalCases() {
    const controller = new AbortController();
    savedRun.current = controller;
    const snapshot = latest.current;
    const offset = examples.length;
    setExample(offset);
    setBatch({ saved: true, cases: [] });
    const results = await runSavedCases(savedCases, Boolean(signature || classSignature), controller.signal,
      (input) => api<RunResult>(endpoint + '/run' + languageQuery, {
        method: 'POST', body: JSON.stringify({ source: snapshot, input }),
      }),
      (cases) => {
        if (savedRun.current !== controller) return;
        setBatch({ saved: true, cases });
        if (!controller.signal.aborted && cases.length < savedCases.length) setExample(offset + cases.length);
      });
    if (savedRun.current !== controller) return;
    savedRun.current = null;
    setPanel('result');
    const firstFailure = results.findIndex(({ passed }) => !passed);
    setExample(offset + Math.max(0, firstFailure));
    setBatch({ saved: true, cases: results, cancelled: controller.signal.aborted });
    if (results.some(({ result }) => result.status === 'runner_error')) void checkRunner();
  }

  async function run(action: Exclude<NonNullable<typeof job>, 'generate-tests'>) {
    const usesRunner = action !== 'approve-examples';
    if (job || savedRun.current || navigating || (usesRunner && !runner?.ready)) return;
    if (usesRunner) setRunnerBusy(true);
    setJob(action);
    setGenerationStatus('');
    setIssue('');
    setShowResults(true);
    try {
      if (action === 'approve-examples') {
        const approved = await api<ProblemCaseState>(endpoint + '/approve-examples', { method: 'POST' });
        setCaseState(approved);
      } else if (action === 'run' || action === 'run-all' || action === 'run-saved') {
        setPanel('result');
        setSingleRun(null);
        setBatch(null);
        if (action === 'run-saved') {
          await runPersonalCases();
        } else if (action === 'run-all') {
          if (!examples[example]) setExample(0);
          const results = await api<RunBatchResult>(endpoint + '/run-all' + languageQuery, {
            method: 'POST', body: JSON.stringify({ source }),
          });
          if (results.compileError?.status === 'runner_error' || results.cases.some(({ result }) => result.status === 'runner_error')) {
            void checkRunner();
          }
          setBatch(results);
          const firstFailure = results.cases.findIndex(({ passed }) => !passed);
          if (firstFailure >= 0) setExample(firstFailure);
        } else {
          const input = chosen?.input ?? customInput;
          const result = await api<RunResult>(endpoint + '/run' + languageQuery, {
            method: 'POST', body: JSON.stringify({ source, input, exampleIndex: examples[example] ? example : undefined }),
          });
          if (result.status === 'runner_error') void checkRunner();
          setSingleRun({ example, result: savedCase
            ? checkSavedCase(result, savedCase, Boolean(signature || classSignature)) : result });
        }
      } else {
        const submission = await api<Submission>(endpoint + '/submit' + languageQuery, {
          method: 'POST', body: JSON.stringify({ source }),
        });
        if (submission.status === 'runner_error') void checkRunner();
        setSubmissions((items) => [submission, ...items].slice(0, 25));
        setShowProblem(true);
        if (submissionCleared(submission)) setCelebration({ key: submission.id, passed: submission.passed, total: submission.total });
        setPanel('tests');
        setHistoryOpen(true);
      }
    } catch (error) {
      if (action === 'run' || action === 'run-all') setPanel('tests');
      setIssue(errorText(error));
    } finally {
      if (usesRunner) setRunnerBusy(false);
      setJob(null);
    }
  }

  const testTabs = [...allCases.keys()];
  if (hasCustom) testTabs.push(-1);

  function showSavedCases(cases: typeof savedCases, index: number) {
    setSavedCases(cases);
    setSingleRun(null);
    setBatch(null);
    setIssue('');
    setPanel('tests');
    setExample(index >= 0 ? examples.length + index : examples.length ? 0 : -1);
    requestAnimationFrame(() => testList.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus());
  }

  function removeSavedCase() {
    if (!savedCase || !window.confirm('Remove this saved test case from this browser?')) return;
    try {
      const { cases } = changeCases(problem, language, savedCase, 'remove');
      showSavedCases(cases, Math.min(example - examples.length, cases.length - 1));
    } catch {
      setIssue('Could not remove this case. Check browser storage and try again.');
    }
  }

  function selectCase(next: number) {
    if (!batchItem(next) && !(batch?.saved && next >= examples.length) && singleRun?.example !== next) setPanel('tests');
    setExample(next);
  }

  function moveBetweenCases(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next: number;
    switch (event.key) {
      case 'ArrowLeft': next = (index + testTabs.length - 1) % testTabs.length; break;
      case 'ArrowRight': next = (index + 1) % testTabs.length; break;
      case 'Home': next = 0; break;
      case 'End': next = testTabs.length - 1; break;
      default: return;
    }
    event.preventDefault();
    selectCase(testTabs[next]);
    event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus();
  }

  const cannotRun = Boolean(navigating || job || !runner?.ready);
  async function saveBeforeLeaving() {
    if (navigating) return false;
    setNavigating(true);
    try {
      await persist(latest.current);
      if (latest.current !== saved.current) return false;
      savedRun.current?.abort();
      return true;
    } catch {
      // Keep the current editor with its retry action if the write failed.
      return false;
    } finally {
      setNavigating(false);
    }
  }
  useBeforeNavigate(saveBeforeLeaving);

  async function afterSave(action: () => void) {
    if (await saveBeforeLeaving()) action();
  }

  // Share the project workspace grid so resizing works the same in both modes.
  const workbenchMin = editorMin + (interviewOpen && sideBySide ? interviewMin + divider : 0);
  const editorGroupMin = showResults ? 370 : 220;
  const layout = {
    '--codebase-problem-min': problemMin + 'px',
    '--codebase-workbench-min': workbenchMin + 'px',
    '--codebase-editor-min': editorMin + 'px',
    '--codebase-editor-group-min': editorGroupMin + 'px',
    '--codebase-helper-min': interviewMin + 'px',
    '--codebase-divider': divider + 'px',
    '--codebase-problem-size': problemWidth === undefined ? 'min(38%, 36rem)' : problemWidth + '%',
    '--codebase-helper-width': interviewWidth === undefined ? undefined : interviewWidth + '%',
    '--codebase-helper-height': interviewHeight === undefined ? undefined : interviewHeight + '%',
    '--results-height': resultsHeight !== undefined ? resultsHeight + '%' : panel === 'tests' && chosen ? '30%' : '41%',
  } as CSSProperties;

  return (
    <>
      <Header wide practice={{ problem, target: language }} timerRef={timer} onLibrary={() => void afterSave(leave)} />
      <CelebrationBurst cue={celebration} />
      <main className="workspace-page single-file">
        <div className="workspace-heading codebase-heading">
          <div className="codebase-title-block">
            <h1>{problem.title}</h1>
            <p className="codebase-meta quiet">
              <span className="difficulty-badge" data-level={problem.difficulty.toLowerCase()}>{problem.difficulty}</span>
              <span aria-hidden="true">·</span>
              {formatLabels[problem.format]}
              {problem.topics.map((tag) => <span className="tag" key={tag}>{tag}</span>)}
            </p>
          </div>
          <div className="segmented codebase-pane-toggles" role="group" aria-label="Workspace panes">
            <button ref={problemToggle} aria-controls="problem-pane" aria-expanded={showProblem}
              aria-pressed={showProblem} onClick={() => setShowProblem((open) => !open)}>Problem</button>
            <button ref={interviewToggle} aria-controls="interviewer-pane" aria-expanded={interviewOpen}
              aria-pressed={interviewOpen} onClick={() => setInterviewOpen((open) => !open)}>Interviewer</button>
          </div>
        </div>
        {runner && !runner.ready && (
          <div className="notice" role="status">
            <span>{runner.message}</span>
            <button onClick={() => void checkRunner()} disabled={checking}>{checking ? 'Checking…' : 'Check runner'}</button>
          </div>
        )}
        <div className="codebase-layout" data-problem-open={showProblem} data-helper-side={interviewOpen && sideBySide} style={layout}>
          <section className="prompt" id="problem-pane" ref={brief} aria-label="Problem and submissions" hidden={!showProblem}>
            <div className="codebase-pane-heading">
              <div className="pane-switch" role="group" aria-label="Question view">
                <button aria-pressed={!historyOpen} onClick={() => setHistoryOpen(false)}>Description</button>
                <button aria-pressed={historyOpen} onClick={() => setHistoryOpen(true)}>Submissions</button>
              </div>
              <button className="plain" aria-label="Close problem pane" onClick={() => {
                setShowProblem(false);
                problemToggle.current?.focus();
              }}>×</button>
            </div>
            {historyOpen ? (
              <SubmissionHistory submissions={submissions} language={language} structured={Boolean(signature)} classSignature={classSignature} />
            ) : <div className="description">
              <ProblemStatement text={problem.statement} />
              <h2>{classSignature ? 'Class API' : signature ? signature.style === 'solution' ? 'Method' : 'Function' : 'Input'}</h2>
              {classSignature && <>
                <code className="signature">{classSignature.name}({classSignature.constructorParameters.map(({ name, type }) => name + ': ' + type).join(', ')})</code>
                {classSignature.methods.map(({ name, parameters, returnType }) => (
                  <code className="signature" key={name}>
                    {name}({parameters.map((parameter) => parameter.name + ': ' + parameter.type).join(', ')}) → {returnType === 'void' && language === 'python' ? 'None' : returnType}
                  </code>
                ))}
              </>}
              {signature && <code className="signature">{signature.style === 'solution' ? 'Solution.' : ''}{signature.name}({signature.parameters.map(({ name }) => name).join(', ')})</code>}
              <p>{problem.inputFormat}</p>
              {supplied.map((type) => <p className="node-guide" key={type}>
                Practice Room provides <code>{type}</code> with <code>{suppliedParameterGuide[type].fields}</code>.
              </p>)}
              <h2>{signature || classSignature ? 'Returns' : 'Output'}</h2><p>{problem.outputFormat}</p>
              {problem.constraints.length > 0 && <>
                <h2>Constraints</h2>
                <ul>{problem.constraints.map((item) => <li key={item}>{item}</li>)}</ul>
              </>}
              {data.previousDrafts.length > 0 && <details className="legacy-draft">
                <summary>Previous {languageName} drafts ({data.previousDrafts.length})</summary>
                {data.previousDrafts.map(({ source, savedAt }, index) => <div key={index}>
                  <h3>{new Date(savedAt).toLocaleString()}</h3>
                  <pre>{source}</pre>
                </div>)}
              </details>}
              {data.legacyDraft !== undefined && <details className="legacy-draft">
                <summary>Previous standard-input draft</summary>
                <pre>{data.legacyDraft}</pre>
              </details>}
            </div>}
          </section>
          {showProblem && <PaneDivider orientation="vertical" label="problem pane" controls="problem-pane"
            minimum={problemMin} otherMinimum={workbenchMin} onResize={setProblemWidth} collapsed={false}
            onToggle={() => { setShowProblem(false); problemToggle.current?.focus(); }} />}
          <div className="codebase-workbench" data-helper-open={interviewOpen} data-helper-side={sideBySide}>
            <section className="workbench" aria-label="Editor and test results" data-results-open={showResults}>
              <div className="editor-shell" id="editor-pane">
                <div className="editor-bar">
                  <div className="editor-language">
                    <span className="code-label"><span aria-hidden="true">&lt;/&gt;</span> Code</span>
                    <select aria-label="Language" value={language} disabled={Boolean(job) || navigating} onChange={(event) => {
                      const next = event.target.value;
                      if (isLanguage(next)) void afterSave(() => selectLanguage(next));
                    }}>
                      {(problem.supportedLanguages ?? languageOptions).map((option) => <option key={option} value={option}>{languages[option].label}</option>)}
                    </select>
                    <code>{languages[language].filename}</code>
                    <span className="save-state" role="status" data-error={saveFailed}>{saveStatus}</span>
                    {saveFailed && <button onClick={() => void persist(source).catch(() => {})}>Retry save</button>}
                  </div>
                  <div className="editor-commands">
                    <div className="actions" aria-label="Code actions">
                      <div className="split-run">
                        <button className="code-action action-run" onClick={() => void run('run')} disabled={cannotRun}
                          title="Run the selected case or custom input (⌘↵ / Ctrl+Enter)">
                          <RunIcon />
                          {job === 'run-all' ? 'Running all…' : job === 'run' || job === 'run-saved' ? 'Running…' : 'Run'}
                        </button>
                        <button className="code-action action-run" disabled={cannotRun} aria-label="More run options"
                          popoverTarget="run-options" title="More run options">
                          <ChevronDown />
                        </button>
                        <div id="run-options" popover="auto" className="workspace-menu" onClick={event => event.currentTarget.hidePopover()}>
                          <button className="code-action action-batch" disabled={cannotRun || !examples.length}
                            title="Run all problem examples (⌘⇧↵ / Ctrl+Shift+Enter)"
                            onClick={() => void run('run-all')}>Run all</button>
                          <button className="code-action" disabled={cannotRun || !savedCases.length}
                            onClick={() => void run('run-saved')}>
                            Run saved cases ({savedCases.length})
                          </button>
                        </div>
                      </div>
                      <button className="code-action action-submit" onClick={() => void run('submit')} disabled={cannotRun || !testCount}
                        aria-describedby={!testCount ? 'approval-hint' : undefined}
                        title="Judge your code using approved tests">
                        <svg aria-hidden="true" width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M8 11V2m-4 4 4-4 4 4M2 10v3a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1v-3" />
                        </svg>
                        {job === 'submit' ? 'Submitting…' : 'Submit'}
                      </button>
                      {!testCount && <span className="quiet" id="approval-hint">
                        {examples.length ? 'Approve tests in + Add to submit.' : 'Submit needs approved tests.'}
                      </span>}
                    </div>
                  </div>
                </div>
                <Suspense fallback={<div className="code-editor editor-loading">Loading editor…</div>}>
                  <Editor initialValue={initial} language={language} onChange={changeDraft}
                    onSave={() => void persist(latest.current).catch(() => {})} onRun={() => void run('run')}
                    onRunAll={() => { if (examples.length) void run('run-all'); }} />
                </Suspense>
              </div>
              <PaneDivider orientation="horizontal" label="results pane" controls="workspace-results" paneSide="after"
                minimum={180} otherMinimum={180} onResize={setResultsHeight} collapsed={!showResults}
                onToggle={() => setShowResults((open) => !open)} />
              <div ref={resultsPane} id="workspace-results" className="results" hidden={!showResults}>
                <div className="result-bar">
                  <div className="pane-switch" role="group" aria-label="Results view">
                    <button aria-pressed={panel === 'tests'} onClick={() => setPanel('tests')}>Testcase</button>
                    <button aria-pressed={panel === 'result'} onClick={() => setPanel('result')}>Test Result</button>
                  </div>
                  {runnerBusy && !job && <span className="case-status" role="status">Finishing previous run…</span>}
                  {job === 'run-saved' && batch?.saved && <div className="case-status" role="status">
                    {batch.cancelled ? 'Finishing current case…' : <>
                      <span>Running saved case {batch.cases.length + 1} of {savedCases.length}</span>
                      {batch.cases.length + 1 < savedCases.length && <button className="plain" onClick={() => {
                        savedRun.current?.abort();
                        setBatch({ ...batch, cancelled: true });
                      }}>Cancel</button>}
                    </>}
                  </div>}
                  {job === 'generate-tests' || job === 'approve-examples' || generationStatus ? (
                    <div className="case-status" role="status">
                      {job === 'generate-tests' ? 'Generating cases…' : job === 'approve-examples' ? 'Approving…' : generationStatus}
                      {generationStatus && <button className="plain" aria-label="Dismiss generation status"
                        onClick={() => setGenerationStatus('')}>×</button>}
                    </div>
                  ) : null}
                </div>
                {panel === 'result' && job !== 'run-saved' && <div className="case-status run-verdict" role="status">
                  {job === 'run' || job === 'run-all' ? 'Running…' : feedback ? <>
                    <strong className={feedback.tone}>{feedback.label}</strong>
                    {batch && !batch.saved && <span>{passedCount}/{batch.cases.length} passed</span>}
                    <span className="quiet">Runtime {result?.durationMs} ms</span>
                  </> : batch?.saved && savedCase ? <strong>Not run</strong>
                    : !batch?.compileError && <span className="quiet">Run this case to see the result.</span>}
                  {batch?.saved && savedCase && <>
                    <span>{passedCount}/{batch.cases.length} passed</span>
                    {batch.cases.length < savedCases.length && <span className="quiet">
                      {batch.cancelled ? 'Cancelled · ' : ''}{savedCases.length - batch.cases.length} not run
                    </span>}
                  </>}
                </div>}
                {issue && <div className="case-alert bad" role="alert">
                  <span>{issue}</span>
                  <button className="plain" aria-label="Dismiss error" onClick={() => setIssue('')}>×</button>
                </div>}
                <div className="test-area">
                  <div className="case-header">
                    <div ref={testList} className="case-tabs" data-overflow="true" role="tablist" aria-label="Test cases">
                      {testTabs.map((value, index) => {
                        const item = batchItem(value);
                        const skipped = batch?.saved && job !== 'run-saved' && value >= examples.length && !item;
                        const outcome = item ? caseFeedback(item.result, item.passed)
                          : singleRun?.example === value ? caseFeedback(singleRun.result) : undefined;
                        const label = value < 0 ? 'Custom input' : value < examples.length
                          ? 'Case ' + (value + 1) : 'Saved ' + (value - examples.length + 1);
                        return (
                          <button key={value} id={'test-tab-' + index} role="tab" aria-controls="case-details"
                            aria-selected={example === value} tabIndex={example === value ? 0 : -1} disabled={Boolean(job)}
                            aria-label={outcome ? label + ', ' + outcome.label : undefined}
                            onClick={() => selectCase(value)} onKeyDown={(event) => moveBetweenCases(event, index)}>
                            {outcome && outcome.tone !== 'quiet' && (
                              <span className={'case-outcome ' + outcome.tone} aria-hidden="true">
                                {outcome.tone === 'good' ? '✓' : '×'}
                              </span>
                            )}
                            {label}{skipped && <span className="quiet"> · Not run</span>}
                          </button>
                        );
                      })}
                    </div>
                    {example < 0 && <SaveCase problem={problem} language={language} input={customInput}
                      disabled={Boolean(job) || navigating} onSave={showSavedCases} />}
                    <CaseTools cases={caseState} disabled={Boolean(job) || navigating}
                      onRemove={savedCase ? removeSavedCase : undefined} onCustom={() => {
                        setPanel('tests');
                        setHasCustom(true);
                        setExample(-1);
                        requestAnimationFrame(() => customField.current?.focus());
                      }} onGenerate={(count) => void generateTests(count)} onApprove={() => void run('approve-examples')} />
                  </div>
                  {panel === 'result' && batch?.compileError && <div className="case-diagnostics" role="status">
                    <h3 className="bad">{verdicts[batch.compileError.status]}</h3>
                    {batch.compileError.message && <p>{batch.compileError.message}</p>}
                    {batch.compileError.stderr && <pre>{batch.compileError.stderr}</pre>}
                  </div>}
                  <section className="case-details" id="case-details" role="tabpanel"
                    aria-labelledby={'test-tab-' + testTabs.indexOf(example)}>
                    {!chosen && panel === 'tests' && (
                      <div>
                        <label htmlFor="custom-input">{classSignature ? 'Call sequence (JSON)' : signature ? 'Arguments (JSON array)' : 'Input'}</label>
                        {classSignature && <p className="quiet" id="argument-hint">
                          Enter a JSON object with <code>constructorArgs</code> and <code>calls</code>.
                          Each call needs a <code>method</code> and an <code>args</code> array.
                          {supplied.map((type) => <span key={type}> {type}. {suppliedParameterGuide[type].input}</span>)}
                        </p>}
                        {signature && <p className="quiet" id="argument-hint">
                          Enter one JSON value per argument, in order. Use <code>{argumentExample}</code> as a format example.
                          {supplied.map((type) => <span key={type}> {type}. {suppliedParameterGuide[type].input}</span>)}
                        </p>}
                        <textarea ref={customField} id="custom-input" rows={3} aria-describedby={signature || classSignature ? 'argument-hint' : undefined}
                          placeholder={classInputExample ?? argumentExample} value={customInput} disabled={Boolean(job)} onChange={(event) => {
                            setCustomInput(event.target.value);
                            setSingleRun(null);
                          }} />
                      </div>
                    )}
                    {!chosen && result && <div className="case-value"><h3>Input</h3><pre>{customInput}</pre></div>}
                    {result?.message && <p className="case-verdict bad">{result.message}</p>}
                    {classSignature && (chosen || result) && (
                      <ClassCase signature={classSignature} language={language} example={chosen} input={customInput} result={result} />
                    )}
                    {!classSignature && (chosen || result?.status === 'completed') &&
                      <CaseValues example={chosen} result={result} structured={Boolean(signature)}
                        passed={selectedResult?.passed ?? result?.passed} />}
                    {result?.stderr && <div className="case-value">
                      <h3>{result.status === 'compile_error' ? 'Compiler output' : 'Console output'}</h3><pre>{result.stderr}</pre>
                    </div>}
                  </section>
                </div>
              </div>
            </section>
            {interviewOpen && <PaneDivider orientation={sideBySide ? 'vertical' : 'horizontal'}
              label="Interviewer pane" controls="interviewer-pane" paneSide="after" collapsed={false}
              minimum={sideBySide ? interviewMin : 260} otherMinimum={sideBySide ? editorMin : editorGroupMin}
              onResize={sideBySide ? setInterviewWidth : setInterviewHeight}
              onToggle={() => { setInterviewOpen(false); interviewToggle.current?.focus(); }} />}
            <aside ref={interviewPane} id="interviewer-pane" className="results codebase-helper"
              hidden={!interviewOpen} aria-labelledby="interviewer-title">
              <div className="codebase-pane-heading codebase-helper-header">
                <h2 id="interviewer-title">Interviewer</h2>
                <button className="plain" aria-label="Close interviewer pane" onClick={() => {
                  setInterviewOpen(false);
                  interviewToggle.current?.focus();
                }}>×</button>
              </div>
              <InterviewPanel endpoint={endpoint + '/interview'} code={{ language, source }} shown={interviewOpen}
                readElapsed={() => timer.current?.()} />
            </aside>
          </div>
        </div>
      </main>
    </>
  );
}
