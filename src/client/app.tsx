import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { CSSProperties, FormEvent, KeyboardEvent } from 'react';
import { api, errorText } from './api.ts';
import { CelebrationBurst } from './celebration-burst.tsx';
import type { CelebrationCue } from './celebration-burst.tsx';
import { submissionCleared } from './celebration.ts';
import { ClassCase } from './class-case.tsx';
import { CodebaseScreen } from './codebase.tsx';
import { ImportScreen } from './import.tsx';
import { InterviewPanel } from './interview.tsx';
import { matchesLibraryFilters, questionFamilies } from './library-filters.ts';
import type { QuestionFamily } from './library-filters.ts';
import { PaneDivider } from './pane-divider.tsx';
import { PracticeTimer } from './practice-timer.tsx';
import { SettingsScreen } from './settings.tsx';
import { saveTheme } from './theme.ts';
import { MAX_PROBLEM_CASES, functionArgumentExample, isLanguage, languages, problemDifficulties, problemProgressOptions, suppliedParameterGuide, suppliedTypes } from '../domain.ts';
import type { CodebaseWorkspace, Language, ProblemCaseState, ProblemSummary, ProblemWorkspace, RunBatchResult, RunResult, RunnerAvailability, Submission } from '../domain.ts';
import { hasTopic, normalizeTopics, topicKey } from '../problem-topics.ts';

const Editor = lazy(() => import('./editor.tsx').then(({ Editor }) => ({ default: Editor })));
const verdicts = {
  running: 'Running', accepted: 'Accepted', wrong_answer: 'Wrong answer',
  compile_error: 'Compile error', runtime_error: 'Runtime error', timeout: 'Time limit', output_limit: 'Output limit',
  runner_error: 'Runner error', interrupted: 'Interrupted', completed: 'Completed',
} as const;
function caseLabel(testCase: RunBatchResult['cases'][number]) {
  if (testCase.passed) return 'Passed';
  const { status } = testCase.result;
  return verdicts[status === 'completed' ? 'wrong_answer' : status];
}

const formatLabels = { stdio: 'Standard input and output', function: 'Function signature', class: 'Class design', codebase: 'Codebase' } as const;

const languageOptions = Object.keys(languages).filter(isLanguage);
const sortOptions = {
  default: 'Library order',
  format: 'Problem format',
  easier: 'Difficulty, easy first',
  harder: 'Difficulty, hard first',
} as const;
const progressTone = { Unattempted: 'idle', 'In progress': 'draft', Attempted: 'attempted', Solved: 'solved' } as const;

function Header({ onLibrary, onSettings, activePage, wide, timerProblemId }: {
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

function Library({ open, startImport }: { open: (id: string) => void; startImport: () => void }) {
  const [problems, setProblems] = useState<ProblemSummary[] | null>(null);
  const [family, setFamily] = useState<QuestionFamily | ''>('');
  const [topic, setTopic] = useState('');
  const [progress, setProgress] = useState('');
  const [sort, setSort] = useState<keyof typeof sortOptions>('default');
  const [companyProblem, setCompanyProblem] = useState<ProblemSummary | null>(null);
  const [companyText, setCompanyText] = useState('');
  const [companyIssue, setCompanyIssue] = useState('');
  const [savingCompanies, setSavingCompanies] = useState(false);
  const [issue, setIssue] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [pendingDelete, setPendingDelete] = useState<ProblemSummary | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteIssue, setDeleteIssue] = useState('');
  const [libraryStatus, setLibraryStatus] = useState('');
  const library = useRef<HTMLElement>(null);
  const deleteDialog = useRef<HTMLDialogElement>(null);
  const deleteTrigger = useRef<HTMLElement | null>(null);
  const companyDialog = useRef<HTMLDialogElement>(null);
  const companyTrigger = useRef<HTMLElement | null>(null);
  const libraryTitle = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    function closeOutsideMenus(event: PointerEvent) {
      if (!(event.target instanceof Node)) return;
      for (const menu of library.current?.querySelectorAll<HTMLDetailsElement>('.record-menu[open]') ?? []) {
        if (!menu.contains(event.target)) menu.open = false;
      }
    }
    document.addEventListener('pointerdown', closeOutsideMenus);
    return () => document.removeEventListener('pointerdown', closeOutsideMenus);
  }, []);

  function confirmDelete(problem: ProblemSummary, trigger: HTMLButtonElement) {
    const menu = trigger.closest('details');
    deleteTrigger.current = menu?.querySelector('summary') ?? null;
    if (menu) menu.open = false;
    setPendingDelete(problem);
    setDeleteIssue('');
    deleteDialog.current?.showModal();
  }

  async function deleteProblem() {
    if (!pendingDelete || deleting) return;
    setDeleting(true);
    setDeleteIssue('');
    try {
      await api('/problems/' + encodeURIComponent(pendingDelete.id), { method: 'DELETE' });
      const remaining = problems?.filter(({ id }) => id !== pendingDelete.id) ?? [];
      setProblems(remaining);
      if (topic && !remaining.some(({ topics }) => hasTopic(topics, topic))) setTopic('');
      deleteTrigger.current = null;
      deleteDialog.current?.close();
      libraryTitle.current?.focus();
      setLibraryStatus(pendingDelete.title + ' deleted.');
    } catch (error) {
      setDeleteIssue(errorText(error));
    } finally {
      setDeleting(false);
    }
  }

  function editCompanies(problem: ProblemSummary, trigger: HTMLButtonElement) {
    const menu = trigger.closest('details');
    companyTrigger.current = menu?.querySelector('summary') ?? null;
    if (menu) menu.open = false;
    setCompanyProblem(problem);
    setCompanyText(problem.companies.join('\n'));
    setCompanyIssue('');
    companyDialog.current?.showModal();
  }

  async function saveCompanies(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!companyProblem || savingCompanies) return;
    setSavingCompanies(true);
    setCompanyIssue('');
    try {
      const { companies } = await api<{ companies: string[] }>('/problems/' + encodeURIComponent(companyProblem.id) + '/companies', {
        method: 'PATCH', body: JSON.stringify({ companies: companyText.split('\n') }),
      });
      setProblems((items) => items?.map((item) => item.id === companyProblem.id ? { ...item, companies } : item) ?? null);
      companyDialog.current?.close();
      setLibraryStatus('Companies updated for ' + companyProblem.title + '.');
    } catch (error) {
      setCompanyIssue(errorText(error));
    } finally {
      setSavingCompanies(false);
    }
  }

  useEffect(() => {
    let active = true;
    api<ProblemSummary[]>('/problems').then(
      (items) => { if (active) setProblems(items); },
      (error) => { if (active) setIssue(errorText(error)); },
    );
    return () => { active = false; };
  }, [attempt]);
  const topics = normalizeTopics(problems?.flatMap((problem) => problem.topics) ?? [])
    .sort((a, b) => a.localeCompare(b));
  const selectedTopic = topics.find((name) => topicKey(name) === topic);
  const filtered = problems?.filter((item) => matchesLibraryFilters(item, { family, topic, progress }));
  const activeFilters = [
    { id: 'library-family', label: 'Question family', value: family ? questionFamilies[family] : '', clear: () => setFamily('') },
    { id: 'library-topic', label: 'Topic', value: selectedTopic, clear: () => setTopic('') },
    { id: 'library-progress', label: 'Progress', value: progress, clear: () => setProgress('') },
  ].filter(({ value }) => value);
  if (sort !== 'default') {
    filtered?.sort((a, b) => {
      const difficulty = problemDifficulties.indexOf(a.difficulty) - problemDifficulties.indexOf(b.difficulty);
      if (sort === 'format') {
        const format = formatLabels[a.format].localeCompare(formatLabels[b.format]);
        if (format) return format;
      }
      return (sort === 'harder' ? -difficulty : difficulty) || a.title.localeCompare(b.title);
    });
  }

  return (
    <>
      <main className="library page-width" ref={library}>
        <div className="page-heading workspace-heading">
          <h1 ref={libraryTitle} tabIndex={-1}>Problem library</h1>
          <button className="primary" onClick={startImport}>Import problem</button>
        </div>
        {libraryStatus && <p className="library-status quiet" role="status">{libraryStatus}</p>}
        <dialog className="delete-dialog" ref={deleteDialog} aria-labelledby="delete-title" aria-describedby="delete-description"
          onCancel={(event) => { if (deleting) event.preventDefault(); }} onClose={() => {
            setPendingDelete(null);
            deleteTrigger.current?.focus();
            deleteTrigger.current = null;
          }}>
          <h2 id="delete-title">{pendingDelete ? 'Delete ' + pendingDelete.title + '?' : 'Delete problem?'}</h2>
          <p id="delete-description">This permanently removes the problem, its drafts, and its submission history.</p>
          {deleteIssue && <p className="bad" role="alert">{deleteIssue}</p>}
          <div className="actions">
            <button onClick={() => deleteDialog.current?.close()} disabled={deleting}>Cancel</button>
            <button className="danger" onClick={() => void deleteProblem()} disabled={deleting}>
              {deleting ? 'Deleting…' : 'Delete problem'}
            </button>
          </div>
        </dialog>
        <dialog className="company-dialog" ref={companyDialog} aria-labelledby="company-title"
          onCancel={(event) => { if (savingCompanies) event.preventDefault(); }} onClose={() => {
            setCompanyProblem(null);
            companyTrigger.current?.focus();
          }}>
          <form onSubmit={(event) => void saveCompanies(event)}>
            <h2 id="company-title">{companyProblem ? 'Edit companies for ' + companyProblem.title : 'Edit companies'}</h2>
            <label>Company names, one per line
              <textarea rows={4} value={companyText} disabled={savingCompanies} onChange={(event) => setCompanyText(event.target.value)} />
            </label>
            {companyIssue && <p className="bad" role="alert">{companyIssue}</p>}
            <div className="actions">
              <button type="button" onClick={() => companyDialog.current?.close()} disabled={savingCompanies}>Cancel</button>
              <button type="submit" className="primary" disabled={savingCompanies}>{savingCompanies ? 'Saving…' : 'Save companies'}</button>
            </div>
          </form>
        </dialog>
        {issue ? (
          <div className="notice" role="alert">{issue} <button onClick={() => { setIssue(''); setAttempt(attempt + 1); }}>Try again</button></div>
        ) : !filtered ? <p role="status">Loading problems…</p> : (
          <>
            <div className="library-index">
              <div className="library-toolbar">
                <div className="library-controls" role="group" aria-label="Library filters and sorting">
                  <div className="library-family">
                    <label htmlFor="library-family">Question family</label>
                    <select id="library-family" value={family} onChange={(event) => {
                      const value = event.target.value;
                      setFamily(Object.hasOwn(questionFamilies, value) ? value as QuestionFamily : '');
                    }}>
                      <option value="">All families</option>
                      <option value="algorithms">{questionFamilies.algorithms}</option>
                      <option value="class">{questionFamilies.class}</option>
                      <optgroup label="Codebase">
                        <option value="codebase">{questionFamilies.codebase}</option>
                        <option value="ai-assisted">{questionFamilies['ai-assisted']}</option>
                      </optgroup>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="library-topic">Topic</label>
                    <select id="library-topic" value={topic} onChange={(event) => setTopic(event.target.value)}>
                      <option value="">All topics</option>
                      {topics.map((name) => <option key={name} value={topicKey(name)}>{name}</option>)}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="library-progress">Progress</label>
                    <select id="library-progress" value={progress} onChange={(event) => setProgress(event.target.value)}>
                      <option value="">Any progress</option>
                      {problemProgressOptions.map((state) => <option key={state}>{state}</option>)}
                    </select>
                  </div>
                  <div className="library-sort">
                    <label htmlFor="library-sort">Sort by</label>
                    <select id="library-sort" value={sort} onChange={(event) => {
                      const option = event.target.value;
                      if (Object.hasOwn(sortOptions, option)) setSort(option as keyof typeof sortOptions);
                    }}>
                      {Object.entries(sortOptions).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </select>
                  </div>
                </div>
                {activeFilters.length > 0 && (
                  <div className="library-active-filters" role="group" aria-label="Active filters">
                    {activeFilters.map(({ id, label, value, clear }) => (
                      <button className="filter-chip" key={id} aria-label={`Remove ${label.toLowerCase()} filter: ${value}`} onClick={() => {
                        document.getElementById(id)?.focus();
                        clear();
                      }}>
                        <span>{value}</span><span aria-hidden="true">×</span>
                      </button>
                    ))}
                    <button className="plain" onClick={() => {
                      document.getElementById(activeFilters[0].id)?.focus();
                      activeFilters.forEach(({ clear }) => clear());
                    }}>Clear filters</button>
                  </div>
                )}
              </div>
              <section className="records" aria-label="Problems">
                <div className="index-heading">
                  <p role="status">{filtered.length === problems?.length ? filtered.length : filtered.length + ' of ' + problems?.length} {problems?.length === 1 ? 'problem' : 'problems'}</p>
                </div>
                <div className="record record-heading" aria-hidden="true"><span>Problem</span><span>Topics</span><span>Companies</span><span>Progress</span></div>
                {filtered.map((problem) => (
                  <div className="record" key={problem.id}>
                    <div className="record-name">
                      <button className="problem-link" onClick={() => open(problem.id)}>{problem.title}</button>
                      <p className="record-meta">
                        <span className="difficulty-badge" data-level={problem.difficulty.toLowerCase()}>{problem.difficulty}</span>
                        <span>{formatLabels[problem.format]}</span>
                        {problem.aiAssisted && <span className="tag">AI Assisted</span>}
                      </p>
                    </div>
                    <p className="record-topics">{problem.topics.join(' · ') || '—'}</p>
                    <p className="record-companies">{problem.companies.join(', ')}</p>
                    <div className="record-actions">
                      <span className="progress-badge" data-state={progressTone[problem.progress]}>{problem.progress}</span>
                      <details className="record-menu" onBlur={(event) => {
                        // A pointer click can blur the summary without focusing the clicked menu item.
                        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
                      }} onKeyDown={(event) => {
                        if (event.key === 'Escape' && event.currentTarget.open) {
                          event.currentTarget.open = false;
                          event.currentTarget.querySelector('summary')?.focus();
                        }
                      }}>
                        <summary aria-label={'Actions for ' + problem.title} title={'Actions for ' + problem.title}>
                          <svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                            <circle cx="3" cy="8" r="1.4" />
                            <circle cx="8" cy="8" r="1.4" />
                            <circle cx="13" cy="8" r="1.4" />
                          </svg>
                        </summary>
                        <div className="record-menu-items">
                          <button className="plain" onClick={(event) => editCompanies(problem, event.currentTarget)}>{problem.companies.length ? 'Edit companies' : 'Add companies'}</button>
                          <button className="plain delete-link" onClick={(event) => confirmDelete(problem, event.currentTarget)}>Delete problem</button>
                        </div>
                      </details>
                    </div>
                  </div>
                ))}
                {!filtered.length && <div className="empty">
                  <p>{problems?.length ? 'No problems match these filters.' : 'Import a problem to get started.'}</p>
                  {!problems?.length && <button onClick={startImport}>Import a problem</button>}
                </div>}
              </section>
            </div>
          </>
        )}
      </main>
    </>
  );
}

interface WorkspaceNavigation {
  language: Language;
  selectLanguage: (language: Language) => void;
  leave: () => void;
}

function WorkspaceLoader({ id, ...navigation }: WorkspaceNavigation & { id: string }) {
  const { language, selectLanguage, leave } = navigation;
  const [workspace, setWorkspace] = useState<ProblemWorkspace | CodebaseWorkspace | null>(null);
  const [issue, setIssue] = useState('');
  useEffect(() => {
    let active = true;
    api<ProblemWorkspace | CodebaseWorkspace>('/problems/' + encodeURIComponent(id) + '?language=' + language).then(
      (data) => {
        if (!active) return;
        if ('language' in data && data.language && data.language !== language) selectLanguage(data.language);
        else setWorkspace(data);
      },
      (error) => { if (active) setIssue(errorText(error)); },
    );
    return () => { active = false; };
  }, [id, language, selectLanguage]);

  if (workspace && 'attempts' in workspace) {
    return <CodebaseScreen data={workspace} header={(canLeave) => <Header wide timerProblemId={id} onLibrary={() => {
      if (canLeave()) leave();
    }} />} />;
  }
  return workspace ? <Workspace data={workspace} {...navigation} /> : (
    <><Header wide onLibrary={leave} /><main className="workspace-page">
      {issue ? <p role="alert">{issue}</p> : <p role="status">Opening workspace…</p>}
    </main></>
  );
}

function Workspace({ data, language, selectLanguage, leave }: WorkspaceNavigation & { data: ProblemWorkspace }) {
  const { problem } = data;
  const { signature, classSignature } = problem;
  const [caseState, setCaseState] = useState<ProblemCaseState>(problem);
  const { examples, testCount, caseCount, unapprovedGeneratedCount } = caseState;
  const remainingCases = Math.max(0, MAX_PROBLEM_CASES - caseCount);
  const [generateCount, setGenerateCount] = useState(String(Math.min(5, remainingCases) || 1));
  const [generationStatus, setGenerationStatus] = useState('');
  const testList = useRef<HTMLDivElement>(null);
  const classInputExample = classSignature ? examples[0]?.input ?? JSON.stringify({
    constructorArgs: classSignature.constructorParameters.map(({ type }) => functionArgumentExample(type)),
    calls: classSignature.methods.slice(0, 1).map(({ name, parameters }) => ({
      method: name, args: parameters.map(({ type }) => functionArgumentExample(type)),
    })),
  }) : undefined;
  const [problemWidth, setProblemWidth] = useState<number>();
  const [resultsHeight, setResultsHeight] = useState<number>();
  const [showProblem, setShowProblem] = useState(true);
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
  const passedCount = batch?.cases.filter(({ passed }) => passed).length ?? 0;
  const [submissions, setSubmissions] = useState(data.submissions);
  const [newSubmission, setNewSubmission] = useState<Submission | null>(null);
  const [panel, setPanel] = useState<'tests' | 'history' | 'interview'>('tests');
  const [job, setJob] = useState<'run' | 'run-all' | 'submit' | 'approve-examples' | 'generate-tests' | null>(null);
  const [issue, setIssue] = useState('');
  const [runner, setRunner] = useState<RunnerAvailability | null>(null);
  const [checking, setChecking] = useState(true);
  const [navigating, setNavigating] = useState(false);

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

  async function checkRunner() {
    setChecking(true);
    try {
      setRunner(await api<RunnerAvailability>('/health' + languageQuery));
    } catch (error) {
      setRunner({ ready: false, message: errorText(error) });
    } finally {
      setChecking(false);
    }
  }
  useEffect(() => { void checkRunner(); }, []);

  function changeDraft(value: string) {
    latest.current = value;
    setSource(value);
    setSaveFailed(false);
    setSaveStatus(value === saved.current ? 'Draft saved' : 'Unsaved changes');
  }

  async function generateTests(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const count = Number(generateCount);
    if (job || !Number.isInteger(count) || count < 1 || count > remainingCases) return;
    setIssue('');
    setGenerationStatus('');
    setJob('generate-tests');
    try {
      const result = await api<ProblemCaseState & { added: number }>(endpoint + '/generate-tests', {
        method: 'POST', body: JSON.stringify({ count }),
      });
      setCaseState(result);
      setExample(result.examples.length - result.added);
      setGenerateCount(String(Math.min(count, MAX_PROBLEM_CASES - result.caseCount) || 1));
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
  }, [example, panel, showResults]);

  async function run(action: Exclude<NonNullable<typeof job>, 'generate-tests'>) {
    if (job) return;
    setJob(action);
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
          setBatch(results);
          const firstFailure = results.cases.findIndex(({ passed }) => !passed);
          if (firstFailure >= 0) setExample(firstFailure);
        } else {
          const input = example < 0 ? customInput : examples[example].input;
          const result = await api<RunResult>(endpoint + '/run' + languageQuery, {
            method: 'POST', body: JSON.stringify({ source, input }),
          });
          setSingleRun({ example, result });
        }
      } else {
        const submission = await api<Submission>(endpoint + '/submit' + languageQuery, {
          method: 'POST', body: JSON.stringify({ source }),
        });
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
  const testTabs = [...examples.keys(), -1];
  const classMismatch = Boolean(classSignature && chosen && result?.status === 'completed'
    && JSON.stringify(result.returnValue) !== JSON.stringify(JSON.parse(chosen.output)));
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
  async function afterSave(action: () => void) {
    if (navigating) return;
    setNavigating(true);
    try {
      await persist(latest.current);
      if (latest.current === saved.current) action();
    } catch { /* The save error stays visible beside the editor. */ }
    finally { setNavigating(false); }
  }

  return (
    <>
      <Header wide timerProblemId={problem.id} onLibrary={() => void afterSave(leave)} />
      <CelebrationBurst cue={celebration} />
      <main className="workspace-page">
        <div className="page-heading workspace-heading">
          <div><h1>{problem.title}</h1><p className="quiet">{problem.difficulty} · {formatLabels[problem.format]}</p></div>
          <div className="tags">{problem.topics.map((tag) => <span className="tag" key={tag}>{tag}</span>)}</div>
          <button className="mobile-problem-toggle" aria-controls="problem-pane" aria-expanded={showProblem}
            onClick={() => setShowProblem((open) => !open)}>{showProblem ? 'Hide problem' : 'Show problem'}</button>
        </div>
        {runner && !runner.ready && (
          <div className="notice"><span>{runner.message}</span><button onClick={() => void checkRunner()} disabled={checking}>Check runner</button></div>
        )}
        <div className="workspace" data-problem-open={showProblem} style={{ '--problem-width': problemWidth === undefined ? undefined : problemWidth + '%' } as CSSProperties}>
          <section className="prompt" id="problem-pane" aria-labelledby="statement" hidden={!showProblem}>
            <h2 id="statement">Problem</h2><p className="problem-statement">{problem.statement}</p>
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
            <h3>Constraints</h3><ul>{problem.constraints.map((item) => <li key={item}>{item}</li>)}</ul>
            {data.legacyDraft !== undefined && <details className="legacy-draft">
              <summary>Previous standard-input draft</summary>
              <pre>{data.legacyDraft}</pre>
            </details>}
          </section>
          <PaneDivider orientation="vertical" label="problem pane" controls="problem-pane"
            minimum={240} otherMinimum={320} onResize={setProblemWidth} collapsed={!showProblem}
            onToggle={() => setShowProblem((open) => !open)} />
          <section className="workbench" aria-label="Editor and test results" data-results-open={showResults}
            style={{ '--results-height': resultsHeight === undefined ? undefined : resultsHeight + '%' } as CSSProperties}>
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
                </div>
                <div className="editor-commands">
                  <span className="save-state" role="status">{saveStatus}</span>
                  {saveFailed && <button onClick={() => void persist(source).catch(() => {})}>Retry save</button>}
                  <div className="actions" aria-label="Code actions">
                    <button className="code-action action-run" onClick={() => void run('run')} disabled={cannotRun}
                      title="Run the selected case or custom input">{job === 'run' ? 'Running…' : 'Run'}</button>
                    {examples.length > 0 && <button className="code-action action-batch" onClick={() => void run('run-all')}
                      disabled={cannotRun} title="Run every visible case">
                      {job === 'run-all' ? 'Running all…' : 'Run all'}
                    </button>}
                    <button className="code-action action-submit" onClick={() => void run('submit')} disabled={cannotRun || !testCount}
                      title="Judge your code using approved tests">{job === 'submit' ? 'Submitting…' : 'Submit'}</button>
                  </div>
                </div>
              </div>
              <Suspense fallback={<div className="code-editor editor-loading">Loading editor…</div>}>
                <Editor initialValue={initial} language={language} onChange={changeDraft} />
              </Suspense>
            </div>
            <PaneDivider orientation="horizontal" label="results pane" controls="workspace-results" paneSide="after"
              minimum={180} otherMinimum={180} onResize={setResultsHeight} collapsed={!showResults}
              onToggle={() => setShowResults((open) => !open)} />
            <div id="workspace-results" className="results" hidden={!showResults}>
              <div className="result-bar">
                <div className="segmented" aria-label="Results view">
                  <button aria-pressed={panel === 'tests'} onClick={() => setPanel('tests')}>Test cases</button>
                  <button aria-pressed={panel === 'history'} onClick={() => setPanel('history')}>Submissions</button>
                  <button aria-pressed={panel === 'interview'} onClick={() => setPanel('interview')}>Interviewer</button>
                </div>
              </div>
              {issue && <p className="bad" role="alert">{issue}</p>}
              {panel !== 'interview' && (!testCount || unapprovedGeneratedCount > 0) && <div className="actions test-approval">
                {!testCount && <p className="quiet">Submit requires approved tests.</p>}
                {examples.length > 0 && (
                  <button disabled={Boolean(navigating || job)} onClick={() => void run('approve-examples')}>
                    {job === 'approve-examples' ? 'Approving…' : testCount ? 'Approve generated tests for Submit' : 'Use examples for Submit'}
                  </button>
                )}
              </div>}
              {panel === 'tests' ? (
                <div className="test-area">
                  <form className="case-generation" onSubmit={(event) => void generateTests(event)}>
                    <label htmlFor="generate-count">Cases to generate</label>
                    <input id="generate-count" type="number" min={1} max={Math.max(1, remainingCases)} step={1} required
                      value={generateCount} disabled={Boolean(job) || remainingCases === 0}
                      onChange={(event) => setGenerateCount(event.target.value)} />
                    <button type="submit" disabled={Boolean(job) || navigating || remainingCases === 0}>
                      {job === 'generate-tests' ? 'Generating…' : 'Generate test cases'}
                    </button>
                    <span className="quiet">{caseCount} / {MAX_PROBLEM_CASES} cases</span>
                  </form>
                  {generationStatus && <p className="quiet case-generation-status" role="status">{generationStatus}</p>}
                  <div className="case-header">
                    <div ref={testList} className="case-tabs" data-overflow={examples.length > 10} role="tablist" aria-label="Test cases">
                      {testTabs.map((value, index) => {
                        const outcome = batch?.cases[value];
                        const label = value < 0 ? 'Custom input' : 'Case ' + (value + 1);
                        return (
                          <button key={value} id={'test-tab-' + index} role="tab" aria-controls="case-details"
                            aria-selected={example === value} tabIndex={example === value ? 0 : -1} disabled={Boolean(job)}
                            aria-label={outcome ? label + ', ' + caseLabel(outcome) : undefined}
                            onClick={() => setExample(value)} onKeyDown={(event) => moveBetweenCases(event, index)}>
                            {outcome && (
                              <span className={outcome.passed ? 'case-outcome good' : 'case-outcome bad'} aria-hidden="true">
                                {outcome.passed ? '✓' : '×'}
                              </span>
                            )}
                            {label}
                          </button>
                        );
                      })}
                    </div>
                    {batch && !batch.compileError && (
                      <p className={passedCount === batch.cases.length ? 'good batch-summary' : 'bad batch-summary'} role="status">
                        {passedCount}/{batch.cases.length} passed
                      </p>
                    )}
                  </div>
                  {batch?.compileError && <div className="case-diagnostics" role="status">
                    <h3 className="bad">{verdicts[batch.compileError.status]}</h3>
                    {batch.compileError.message && <p>{batch.compileError.message}</p>}
                    {batch.compileError.stderr && <pre>{batch.compileError.stderr}</pre>}
                  </div>}
                  <section className="case-details" id="case-details" role="tabpanel"
                    aria-labelledby={'test-tab-' + testTabs.indexOf(example)}>
                    {chosen ? (
                      !classSignature && <div className="case-value">
                        <h3>{signature ? 'Arguments' : 'Input'}</h3><pre>{chosen.input}</pre>
                      </div>
                    ) : (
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
                        <textarea id="custom-input" rows={3} aria-describedby={signature || classSignature ? 'argument-hint' : undefined}
                          placeholder={classInputExample ?? argumentExample} value={customInput} disabled={Boolean(job)} onChange={(event) => {
                            setCustomInput(event.target.value);
                            setSingleRun(null);
                          }} />
                      </div>
                    )}
                    {result && (
                      <div className="case-verdict" role="status">
                        <h3 className={(selectedResult?.passed ?? (result.status === 'completed' && !classMismatch)) ? 'good' : 'bad'}>
                          {selectedResult ? caseLabel(selectedResult) : classMismatch ? verdicts.wrong_answer : verdicts[result.status]}
                        </h3>
                        {result.message && <p>{result.message}</p>}
                      </div>
                    )}
                    {classSignature && (chosen || result) && (
                      <ClassCase signature={classSignature} language={language} example={chosen} input={customInput} result={result} />
                    )}
                    {!classSignature && (chosen || result?.status === 'completed') && <div className="io-grid">
                      {chosen && <div><h3>Expected {outputLabel}</h3><pre>{chosen.output}</pre></div>}
                      {result?.status === 'completed' && (
                        <div><h3>Your {outputLabel}</h3><pre>{signature ? JSON.stringify(result.returnValue) : result.stdout || 'No output'}</pre></div>
                      )}
                    </div>}
                    {result?.stderr && <div className="case-value">
                      <h3>{result.status === 'compile_error' ? 'Compiler output' : 'Console output'}</h3><pre>{result.stderr}</pre>
                    </div>}
                  </section>
                </div>
              ) : panel === 'history' && (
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
              <InterviewPanel endpoint={endpoint + '/interview'} code={{ language, source }} shown={panel === 'interview'} />
            </div>
          </section>
        </div>
      </main>
    </>
  );
}

export function App() {
  const [route, setRoute] = useState(() => {
    const [id, language] = window.location.hash.slice(1).split('/');
    return {
      id: /^[a-z0-9-]+$/.test(id) ? id : null,
      language: isLanguage(language) ? language : 'python' as const,
    };
  });
  function navigate(id: string | null, language: Language = route.language) {
    const hash = language === 'python' || id === 'import' || id === 'settings' ? id : id + '/' + language;
    window.history.replaceState(null, '', id ? '#' + hash : window.location.pathname);
    setRoute({ id, language });
  }
  if (route.id === null || route.id === 'settings') {
    const settings = route.id === 'settings';
    return <>
      <Header activePage={settings ? 'settings' : 'library'} onLibrary={() => navigate(null)} onSettings={() => navigate('settings')} />
      {settings ? <SettingsScreen /> : <Library open={navigate} startImport={() => navigate('import')} />}
    </>;
  }
  if (route.id === 'import') return <><Header onLibrary={() => navigate(null)} /><ImportScreen openProblem={navigate} /></>;
  return <WorkspaceLoader
    key={route.id + '/' + route.language}
    id={route.id}
    language={route.language}
    selectLanguage={(language) => navigate(route.id, language)}
    leave={() => navigate(null)}
  />;
}
