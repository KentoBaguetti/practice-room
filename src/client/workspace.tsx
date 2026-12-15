import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent } from 'react';
import { api, errorText } from './api.ts';
import { CelebrationBurst } from './celebration-burst.tsx';
import type { CelebrationCue } from './celebration-burst.tsx';
import { submissionCleared } from './celebration.ts';
import { caseFeedback, verdicts } from './test-output.ts';
import { ClassCase } from './class-case.tsx';
import { InterviewPanel } from './interview.tsx';
import { ProblemStatement } from './problem-statement.tsx';
import { PaneDivider } from './pane-divider.tsx';
import { useBeforeNavigate } from './navigation.ts';
import { useGenerationAvailable, useRunner } from './use-runner.ts';
import { formatLabels } from './library-filters.ts';
import { Header } from './header.tsx';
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

function CaseTools({ cases, disabled, onCustom, onGenerate, onApprove }: {
  cases: ProblemCaseState;
  disabled: boolean;
  onCustom: () => void;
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
  const [singleRun, setSingleRun] = useState<{ example: number; result: RunResult } | null>(null);
  const [celebration, setCelebration] = useState<CelebrationCue | null>(null);
  const [batch, setBatch] = useState<RunBatchResult | null>(null);
  const selectedResult = batch?.cases[example];
  const result = (singleRun?.example === example ? singleRun.result : undefined) ?? selectedResult?.result;
  const feedback = result && caseFeedback(result, selectedResult?.passed);
  const passedCount = batch?.cases.filter(({ passed }) => passed).length ?? 0;
  const [submissions, setSubmissions] = useState(data.submissions);
  const [newSubmission, setNewSubmission] = useState<Submission | null>(null);
  const [panel, setPanel] = useState<'tests' | 'history'>('tests');
  const [job, setJob] = useState<'run' | 'run-all' | 'submit' | 'approve-examples' | 'generate-tests' | null>(null);
  const [issue, setIssue] = useState('');
  const { runner, checking, checkRunner } = useRunner(language);
  const [navigating, setNavigating] = useState(false);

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
    if (issue || result || batch?.compileError || newSubmission) pane.scrollIntoView({ block: 'nearest' });
  }, [issue, result, batch, newSubmission, panel, example]);

  async function run(action: Exclude<NonNullable<typeof job>, 'generate-tests'>) {
    if (job || navigating || (action !== 'approve-examples' && !runner?.ready)) return;
    setJob(action);
    setGenerationStatus('');
    setIssue('');
    setShowResults(true);
    try {
      if (action === 'approve-examples') {
        const approved = await api<ProblemCaseState>(endpoint + '/approve-examples', { method: 'POST' });
        setCaseState(approved);
      } else if (action === 'run' || action === 'run-all') {
        setPanel('tests');
        setNewSubmission(null);
        setSingleRun(null);
        setBatch(null);
        if (action === 'run-all') {
          if (example < 0) setExample(0);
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
          const input = example < 0 ? customInput : examples[example].input;
          const result = await api<RunResult>(endpoint + '/run' + languageQuery, {
            method: 'POST', body: JSON.stringify({ source, input, exampleIndex: example < 0 ? undefined : example }),
          });
          if (result.status === 'runner_error') void checkRunner();
          setSingleRun({ example, result });
        }
      } else {
        const submission = await api<Submission>(endpoint + '/submit' + languageQuery, {
          method: 'POST', body: JSON.stringify({ source }),
        });
        if (submission.status === 'runner_error') void checkRunner();
        setSubmissions((items) => [submission, ...items].slice(0, 25));
        setNewSubmission(submission);
        if (submissionCleared(submission)) setCelebration({ key: submission.id, passed: submission.passed, total: submission.total });
        setPanel('history');
      }
    } catch (error) {
      setIssue(errorText(error));
    } finally {
      setJob(null);
    }
  }

  const chosen = examples[example];
  const testTabs = [...examples.keys()];
  if (hasCustom) testTabs.push(-1);
  const outputLabel = signature ? 'return value' : 'output';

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
    setExample(testTabs[next]);
    event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus();
  }

  const cannotRun = Boolean(navigating || job || !runner?.ready);
  async function saveBeforeLeaving() {
    if (navigating) return false;
    setNavigating(true);
    try {
      await persist(latest.current);
      return latest.current === saved.current;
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
    '--codebase-problem-size': problemWidth === undefined ? 'min(26%, 32rem)' : problemWidth + '%',
    '--codebase-helper-width': interviewWidth === undefined ? undefined : interviewWidth + '%',
    '--codebase-helper-height': interviewHeight === undefined ? undefined : interviewHeight + '%',
    '--results-height': resultsHeight === undefined ? undefined : resultsHeight + '%',
  } as CSSProperties;

  return (
    <>
      <Header wide timerProblemId={problem.id} onLibrary={() => void afterSave(leave)} />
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
          <section className="prompt" id="problem-pane" aria-labelledby="statement" hidden={!showProblem}>
            <div className="codebase-pane-heading">
              <h2 id="statement">Problem</h2>
              <button className="plain" aria-label="Close problem pane" onClick={() => {
                setShowProblem(false);
                problemToggle.current?.focus();
              }}>×</button>
            </div>
            <ProblemStatement text={problem.statement} />
            <h3>{classSignature ? 'Class API' : signature ? signature.style === 'solution' ? 'Method' : 'Function' : 'Input'}</h3>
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
            <h3>{signature || classSignature ? 'Returns' : 'Output'}</h3><p>{problem.outputFormat}</p>
            {problem.constraints.length > 0 && <>
              <h3>Constraints</h3>
              <ul>{problem.constraints.map((item) => <li key={item}>{item}</li>)}</ul>
            </>}
            {data.legacyDraft !== undefined && <details className="legacy-draft">
              <summary>Previous standard-input draft</summary>
              <pre>{data.legacyDraft}</pre>
            </details>}
          </section>
          {showProblem && <PaneDivider orientation="vertical" label="problem pane" controls="problem-pane"
            minimum={problemMin} otherMinimum={workbenchMin} onResize={setProblemWidth} collapsed={false}
            onToggle={() => { setShowProblem(false); problemToggle.current?.focus(); }} />}
          <div className="codebase-workbench" data-helper-open={interviewOpen} data-helper-side={sideBySide}>
            <section className="workbench" aria-label="Editor and test results" data-results-open={showResults}>
              <div className="editor-shell" id="editor-pane">
                <div className="editor-bar">
                  <div className="editor-language">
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
                          {job === 'run' ? 'Running…' : job === 'run-all' ? 'Running all…' : 'Run'}
                        </button>
                        {examples.length > 0 && <>
                          <button className="code-action action-run" disabled={cannotRun} aria-label="More run options"
                            popoverTarget="run-options" title="Run all (⌘⇧↵ / Ctrl+Shift+Enter)">
                            <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
                              <path d="M2 4l4 4 4-4" stroke="currentColor" strokeWidth="1.5" fill="none" />
                            </svg>
                          </button>
                          <div id="run-options" popover="auto" className="workspace-menu">
                            <button className="code-action action-batch" disabled={cannotRun}
                              title="Run every visible case (⌘⇧↵ / Ctrl+Shift+Enter)"
                              onClick={(event) => {
                                event.currentTarget.parentElement?.hidePopover();
                                void run('run-all');
                              }}>Run all</button>
                          </div>
                        </>}
                      </div>
                      <button className="code-action action-submit" onClick={() => void run('submit')} disabled={cannotRun || !testCount}
                        aria-describedby={!testCount ? 'approval-hint' : undefined}
                        title="Judge your code using approved tests">{job === 'submit' ? 'Submitting…' : 'Submit'}</button>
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
                  <div className="segmented" aria-label="Results view">
                    <button aria-pressed={panel === 'tests'} onClick={() => setPanel('tests')}>Tests</button>
                    <button aria-pressed={panel === 'history'} onClick={() => setPanel('history')}>Submissions</button>
                  </div>
                  {panel === 'tests' && <div className="case-status" role="status">
                    {job === 'generate-tests' ? 'Generating cases…' : job === 'approve-examples' ? 'Approving…'
                      : generationStatus || (feedback && <strong className={feedback.tone}>{feedback.label}</strong>)}
                    {generationStatus && <button className="plain" aria-label="Dismiss generation status"
                      onClick={() => setGenerationStatus('')}>×</button>}
                    {batch && !batch.compileError && (
                      <span className={passedCount === batch.cases.length ? 'good batch-summary' : 'bad batch-summary'}>
                        {passedCount}/{batch.cases.length} passed
                      </span>
                    )}
                  </div>}
                </div>
                {issue && <div className="case-alert bad" role="alert">
                  <span>{issue}</span>
                  <button className="plain" aria-label="Dismiss error" onClick={() => setIssue('')}>×</button>
                </div>}
                {panel === 'tests' ? (
                  <div className="test-area">
                    <div className="case-header">
                      <div ref={testList} className="case-tabs" data-overflow="true" role="tablist" aria-label="Test cases">
                        {testTabs.map((value, index) => {
                          const item = batch?.cases[value];
                          const outcome = item ? caseFeedback(item.result, item.passed)
                            : singleRun?.example === value ? caseFeedback(singleRun.result) : undefined;
                          const label = value < 0 ? 'Custom input' : 'Case ' + (value + 1);
                          return (
                            <button key={value} id={'test-tab-' + index} role="tab" aria-controls="case-details"
                              aria-selected={example === value} tabIndex={example === value ? 0 : -1} disabled={Boolean(job)}
                              aria-label={outcome ? label + ', ' + outcome.label : undefined}
                              onClick={() => setExample(value)} onKeyDown={(event) => moveBetweenCases(event, index)}>
                              {outcome && outcome.tone !== 'quiet' && (
                                <span className={'case-outcome ' + outcome.tone} aria-hidden="true">
                                  {outcome.tone === 'good' ? '✓' : '×'}
                                </span>
                              )}
                              {label}
                            </button>
                          );
                        })}
                      </div>
                      <CaseTools cases={caseState} disabled={Boolean(job) || navigating} onCustom={() => {
                        setHasCustom(true);
                        setExample(-1);
                        requestAnimationFrame(() => customField.current?.focus());
                      }} onGenerate={(count) => void generateTests(count)} onApprove={() => void run('approve-examples')} />
                    </div>
                    {batch?.compileError && <div className="case-diagnostics" role="status">
                      <h3 className="bad">{verdicts[batch.compileError.status]}</h3>
                      {batch.compileError.message && <p>{batch.compileError.message}</p>}
                      {batch.compileError.stderr && <pre>{batch.compileError.stderr}</pre>}
                    </div>}
                    <section className="case-details" id="case-details" role="tabpanel"
                      aria-labelledby={'test-tab-' + testTabs.indexOf(example)}>
                      {!chosen && (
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
                      {result?.message && <p className="case-verdict bad">{result.message}</p>}
                      {classSignature && (chosen || result) && (
                        <ClassCase signature={classSignature} language={language} example={chosen} input={customInput} result={result} />
                      )}
                      {!classSignature && (chosen || result?.status === 'completed') && <div className="io-grid">
                        {chosen && <>
                          <div><h3>{signature ? 'Arguments' : 'Input'}</h3><pre>{chosen.input}</pre></div>
                          <div><h3>Expected {outputLabel}</h3><pre>{chosen.output}</pre></div>
                        </>}
                        {result?.status === 'completed' && (
                          <div><h3>Your {outputLabel}</h3><pre>{signature ? JSON.stringify(result.returnValue) : result.stdout || 'No output'}</pre></div>
                        )}
                      </div>}
                      {result?.stderr && <div className="case-value">
                        <h3>{result.status === 'compile_error' ? 'Compiler output' : 'Console output'}</h3><pre>{result.stderr}</pre>
                      </div>}
                    </section>
                  </div>
                ) : (
                  <section className="history" aria-label={languageName + ' submission history'}>
                    {newSubmission && <p className={newSubmission.status === 'accepted' ? 'good' : 'bad'} role="status">
                      {verdicts[newSubmission.status]} · {newSubmission.passed}/{newSubmission.total} cases passed
                    </p>}
                    {newSubmission?.diagnostics && <div className="run-output">
                      <h3>Compiler output</h3><pre className="compiler-output">{newSubmission.diagnostics}</pre>
                    </div>}
                    {submissions.length ? <ul>
                      {submissions.map((item) => <li key={item.id}>
                        <strong>{verdicts[item.status]}</strong>
                        <span>{item.passed}/{item.total} passed</span>
                        <time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString()}</time>
                      </li>)}
                    </ul> : <p className="quiet">Submit a solution to see your results here.</p>}
                  </section>
                )}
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
              <InterviewPanel endpoint={endpoint + '/interview'} code={{ language, source }} shown={interviewOpen} />
            </aside>
          </div>
        </div>
      </main>
    </>
  );
}
