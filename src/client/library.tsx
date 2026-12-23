import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent, MouseEvent, RefObject } from 'react';
import { languages, problemDifficulties, problemProgressOptions } from '../domain.ts';
import type { Language, ProblemProgress, ProblemSummary } from '../domain.ts';
import { Header } from './header.tsx';
import { api, errorText } from './api.ts';
import { emptyFilters, formatLabels, matchesLibraryFilters, matchesTopic, mostRecentPractice, questionFamilies, quickPractice, topicProgress } from './library-filters.ts';
import type { LibraryFilters, QuestionFamily } from './library-filters.ts';
import { TopicProgress } from './topic-progress.tsx';

import './library.css';

const sortOptions = {
  default: 'Sort',
  format: 'Format',
  easier: 'Easy first',
  harder: 'Hard first',
} as const;
const progressTone = { Unattempted: 'idle', 'In progress': 'draft', Attempted: 'attempted', Solved: 'solved' } as const;

export interface LibraryView {
  filters: LibraryFilters;
  sort: keyof typeof sortOptions;
  expanded: boolean;
  scrollY: number;
  focusId: string;
}

function problemLink({ id, resume }: ProblemSummary) {
  if (resume?.attemptId) return '#' + id + '/attempt/' + resume.attemptId;
  return '#' + id + (resume?.language ? '/' + resume.language : '');
}

export function Library({ open, startImport, onSettings, view, runnerBusy }: {
  open: (id: string | null, language?: Language, attemptId?: string) => void;
  startImport: () => void;
  onSettings: () => void;
  view?: RefObject<LibraryView | null>;
  runnerBusy: boolean;
}) {
  const [problems, setProblems] = useState<ProblemSummary[] | null>(null);
  // Back can remount the library after a reload or a different library visit.
  // Only a fresh Library link should inherit the most recent filters.
  const [previous] = useState<Partial<LibraryView>>(() => ({
    ...view?.current,
    ...window.history.state?.library,
  }));
  const [filters, setFilters] = useState(previous.filters ?? emptyFilters);
  const [sort, setSort] = useState<LibraryView['sort']>(previous.sort ?? 'default');
  const [expanded, setExpanded] = useState(previous.expanded ?? false);
  const { query, family, topic, difficulty, progress, redoOnly } = filters;
  const search = useRef<HTMLInputElement>(null);
  const filterButton = useRef<HTMLButtonElement>(null);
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
  const [pendingRedo, setPendingRedo] = useState<ProblemSummary | null>(null);
  const [startingRedo, setStartingRedo] = useState(false);
  const [redoIssue, setRedoIssue] = useState('');
  const redoDialog = useRef<HTMLDialogElement>(null);

  // Capture the list before React removes its rows. Restore only after the API
  // has populated the new list, so the browser can reach the previous offset.
  useLayoutEffect(() => () => {
    if (!view) return;
    const focusId = document.activeElement?.id ?? '';
    view.current = { filters, sort, expanded, scrollY: window.scrollY, focusId };
  }, [view, filters, sort, expanded]);

  const loaded = problems !== null;
  useLayoutEffect(() => {
    if (!loaded) return;
    if (previous.scrollY !== undefined) window.scrollTo(0, previous.scrollY);
    if (previous.focusId) {
      const target = document.getElementById(previous.focusId) ?? search.current;
      target?.focus({ preventScroll: true });
    }
  }, [loaded, previous]);

  // Edits belong to the current entry. Only selecting a count starts a new one.
  useLayoutEffect(() => {
    const entry = window.history.state?.library;
    window.history.replaceState({ library: { ...entry, filters, sort, expanded } }, '');
  }, [filters, sort, expanded]);

  function selectProgress(topic: string, progress: ProblemProgress | '') {
    const next = { ...emptyFilters, topic, progress };
    window.history.pushState({ library: { filters: next, sort, expanded: false } }, '');
    setFilters(next);
    setExpanded(false);
    libraryTitle.current?.focus();
  }

  useEffect(() => {
    function restore(event: PopStateEvent) {
      const state = event.state?.library;
      if (!state || window.location.hash) return;
      setFilters(state.filters);
      setSort(state.sort);
      setExpanded(state.expanded);
      libraryTitle.current?.focus();
    }
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, []);

  function practice(problem: ProblemSummary, trigger: HTMLElement) {
    trigger.focus({ preventScroll: true });
    window.history.replaceState({
      library: { filters, sort, expanded, scrollY: window.scrollY, focusId: trigger.id },
    }, '');
    open(problem.id, problem.resume?.language, problem.resume?.attemptId);
  }

  function follow(event: MouseEvent<HTMLAnchorElement>, problem: ProblemSummary) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    practice(problem, event.currentTarget);
  }

  function reset() {
    setFilters(emptyFilters);
    search.current?.focus();
  }

  async function startRedo() {
    if (!pendingRedo?.redo || startingRedo) return;
    const { id, redo: target } = pendingRedo;
    setStartingRedo(true);
    setRedoIssue('');
    try {
      const { attemptId } = await api<{ attemptId?: string }>('/problems/' + encodeURIComponent(id) + '/redo', {
        method: 'POST', body: JSON.stringify({ target }),
      });
      if (redoDialog.current?.open) open(id, target === 'codebase' ? undefined : target, attemptId);
    } catch (error) {
      setRedoIssue(errorText(error));
    } finally {
      setStartingRedo(false);
    }
  }

  useEffect(() => {
    function focusSearch(event: KeyboardEvent) {
      if (event.key !== '/' || event.metaKey || event.altKey || event.ctrlKey || event.isComposing) return;
      if (event.target instanceof HTMLElement && (event.target.isContentEditable ||
        event.target.closest('input, select, textarea, dialog'))) return;
      if (!search.current || library.current?.querySelector('dialog[open]')) return;
      event.preventDefault();
      search.current.focus();
      search.current.select();
    }
    function closeOutsideMenus(event: PointerEvent) {
      if (!(event.target instanceof Node)) return;
      for (const menu of library.current?.querySelectorAll<HTMLDetailsElement>('.record-menu[open]') ?? []) {
        if (!menu.contains(event.target)) menu.open = false;
      }
    }
    document.addEventListener('pointerdown', closeOutsideMenus);
    document.addEventListener('keydown', focusSearch);
    return () => {
      document.removeEventListener('pointerdown', closeOutsideMenus);
      document.removeEventListener('keydown', focusSearch);
    };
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
      if (topic && !remaining.some(({ topics }) => matchesTopic(topics, topic))) setFilters({ ...filters, topic: '' });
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

  // A job started in the previous workspace may finish while the library or
  // its topic dialog is open. Keep the current view and any local edits.
  useEffect(() => {
    let active = true;
    api<ProblemSummary[]>('/problems').then(
      (items) => {
        if (!active) return;
        setIssue('');
        setProblems(current => {
          if (!current) return items;
          const updates = new Map(items.map(item => [item.id, item]));
          return current.map(item => {
            const update = updates.get(item.id);
            return update ? { ...item, progress: update.progress, resume: update.resume } : item;
          });
        });
      },
      (error) => { if (active) setIssue(errorText(error)); },
    );
    return () => { active = false; };
  }, [attempt, runnerBusy]);
  const summary = useMemo(() => topicProgress(problems ?? []), [problems]);
  const selectedTopic = summary.topics.find(row => row.topic === topic)?.label;
  const queued = problems?.filter((item) => item.redo).length ?? 0;
  const filtered = problems?.filter((item) => matchesLibraryFilters(item, filters));
  const activeFilters = [
    { key: 'family', label: 'Question family', value: family ? questionFamilies[family] : '' },
    { key: 'topic', label: 'Topic', value: selectedTopic ?? topic },
    { key: 'difficulty', label: 'Difficulty', value: difficulty },
    { key: 'progress', label: 'Progress', value: progress },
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

  const showProgress = filtered?.some((item) => item.progress !== 'Unattempted');
  const quick = quickPractice(filtered ?? []);
  const recent = mostRecentPractice(filtered ?? []);
  const hasFilters = Boolean(query || activeFilters.length);

  return (
    <>
      <Header activePage="library" onLibrary={() => open(null)} onSettings={onSettings} />
      <main className="library page-width" ref={library}>
        <div className="page-heading workspace-heading">
          <div className="library-title">
            <h1 ref={libraryTitle} tabIndex={-1}>Problem library</h1>
            {filtered && <span className="library-count" role="status">
              {filtered.length === problems?.length ? filtered.length : filtered.length + ' of ' + problems?.length}
              <span> {problems?.length === 1 ? 'problem' : 'problems'}</span>
            </span>}
          </div>
          <div className="actions">
            {summary.library.total > 0 && <TopicProgress summary={summary} onSelect={selectProgress} />}
            {(queued > 0 || redoOnly) && <button id="library-redo" className="redo-toggle" aria-pressed={redoOnly}
              onClick={() => setFilters({ ...filters, redoOnly: !redoOnly })}>
              {redoOnly && <span aria-hidden="true">✓ </span>}Redo later ({queued})
            </button>}
            <button id="library-import" onClick={startImport}>Import problem</button>
          </div>
        </div>
        {libraryStatus && <p className="library-status quiet" role="status">{libraryStatus}</p>}
        <dialog className="redo-dialog" ref={redoDialog} aria-labelledby="redo-title" aria-describedby="redo-description"
          onCancel={(event) => { if (startingRedo) event.preventDefault(); }} onClose={() => setPendingRedo(null)}>
          <h2 id="redo-title">Redo {pendingRedo?.title}?</h2>
          <p id="redo-description">{pendingRedo?.redo === 'codebase'
            ? 'Start a new attempt from the original files. You can reopen earlier attempts from the Attempt menu.'
            : pendingRedo?.redo && 'Start from the ' + languages[pendingRedo.redo].label
              + ' starter. You can find any saved draft under Description. Your submission history stays intact.'}</p>
          {redoIssue && <p role="alert" className="bad">{redoIssue}</p>}
          <div className="actions">
            <button disabled={startingRedo} onClick={() => redoDialog.current?.close()}>Cancel</button>
            <button disabled={startingRedo} className="primary" onClick={() => void startRedo()}>
              {startingRedo ? 'Starting…' : 'Start redo'}
            </button>
          </div>
        </dialog>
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
                <div className="library-tools" role="search" aria-label="Library">
                  <div className="library-search">
                    <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                      <circle cx="8.5" cy="8.5" r="6" />
                      <path d="M13 13l5 5" />
                    </svg>
                    <input id="library-search" ref={search} type="search" value={query}
                      placeholder="Find a problem, topic or company" aria-label="Search problems, topics or companies"
                      aria-keyshortcuts="/" onChange={(event) => setFilters({ ...filters, query: event.target.value })}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' && !event.nativeEvent.isComposing && filtered.length) {
                          practice(filtered[0], event.currentTarget);
                        }
                      }} />
                    {!query && <kbd aria-hidden="true">/</kbd>}
                  </div>
                  <button id="library-filters" ref={filterButton} aria-expanded={expanded} aria-controls="library-filter-fields"
                    onClick={() => setExpanded(!expanded)}>
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                      <path d="M1 4h3m4 0h7M1 12h7m4 0h3" /><circle cx="6" cy="4" r="2" /><circle cx="10" cy="12" r="2" />
                    </svg>
                    Filters
                    {activeFilters.length > 0 && <span className="filter-count">{activeFilters.length}</span>}
                  </button>
                  <div className="library-sort">
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M4.5 13V3m-3 3 3-3 3 3m4-3v10m-3-3 3 3 3-3" />
                    </svg>
                    <select id="library-sort" aria-label="Sort by" value={sort} onChange={(event) => {
                      const option = event.target.value;
                      if (Object.hasOwn(sortOptions, option)) setSort(option as LibraryView['sort']);
                    }}>
                      {Object.entries(sortOptions).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </select>
                  </div>
                  <button id="quick-practice" className="primary" disabled={!quick} onClick={(event) => {
                    if (quick) practice(quick, event.currentTarget);
                  }}>Quick practice</button>
                </div>
                <div id="library-filter-fields" role="group" aria-label="Library filters" hidden={!expanded}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') {
                      setExpanded(false);
                      filterButton.current?.focus();
                    }
                  }}>
                  <label>Question family
                    <select id="library-family" value={family} onChange={(event) => {
                      const value = event.target.value;
                      setFilters({ ...filters, family: Object.hasOwn(questionFamilies, value) ? value as QuestionFamily : '' });
                    }}>
                      <option value="">All families</option>
                      <option value="algorithms">{questionFamilies.algorithms}</option>
                      <option value="class">{questionFamilies.class}</option>
                      <optgroup label="Codebase">
                        <option value="codebase">{questionFamilies.codebase}</option>
                        <option value="ai-assisted">{questionFamilies['ai-assisted']}</option>
                      </optgroup>
                    </select>
                  </label>
                  <label>Topic
                    <select id="library-topic" value={topic} onChange={(event) => setFilters({ ...filters, topic: event.target.value })}>
                      <option value="">All topics</option>
                      {summary.topics.map(row => <option key={row.topic} value={row.topic}>{row.label}</option>)}
                    </select>
                  </label>
                  <label>Difficulty
                    <select id="library-difficulty" value={difficulty} onChange={(event) => setFilters({ ...filters, difficulty: event.target.value })}>
                      <option value="">Any difficulty</option>
                      {problemDifficulties.map((level) => <option key={level}>{level}</option>)}
                    </select>
                  </label>
                  <label>Progress
                    <select id="library-progress" value={progress} onChange={(event) => setFilters({ ...filters, progress: event.target.value })}>
                      <option value="">Any progress</option>
                      {problemProgressOptions.map((state) => <option key={state}>{state}</option>)}
                    </select>
                  </label>
                </div>
                {activeFilters.length > 0 && (
                  <div className="library-active-filters" role="group" aria-label="Active filters">
                    {activeFilters.map(({ key, label, value }) => (
                      <button className="filter-chip" key={key} aria-label={`Remove ${label.toLowerCase()} filter: ${value}`} onClick={() => {
                        filterButton.current?.focus();
                        setFilters({ ...filters, [key]: '' });
                      }}>
                        <span>{value}</span><span aria-hidden="true">×</span>
                      </button>
                    ))}
                    <button className="plain" onClick={reset}>Clear filters</button>
                  </div>
                )}
              </div>
              {recent?.resume && <a id="continue-practice" className="library-continue" href={problemLink(recent)}
                onClick={(event) => follow(event, recent)}>
                <span>Continue</span>
                <strong>{recent.title}</strong>
                <span className="quiet">{recent.resume.language ? languages[recent.resume.language].label : 'Attempt ' + recent.resume.attemptNumber}</span>
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                  <path d="M2 8h12m-5-5 5 5-5 5" />
                </svg>
              </a>}
              <section className="records" aria-label="Problems">
                {filtered.length > 0 && !quick && !redoOnly && <div className="library-exhausted" role="status">
                  <span>{hasFilters ? 'All matching problems are solved.' : 'All problems solved. Pick one to practice again.'}</span>
                  {hasFilters && <button className="plain" onClick={reset}>Show all problems</button>}
                </div>}
                <div className="record record-heading" aria-hidden="true"><span>Problem</span><span>Topics</span>{showProgress && <span className="progress-heading">Progress</span>}</div>
                {filtered.map((problem) => (
                  <div className="record" key={problem.id}>
                    <div className="record-name">
                      <a className="problem-link" id={'problem-' + problem.id} aria-describedby={'progress-' + problem.id}
                        href={problemLink(problem)}
                        onClick={(event) => follow(event, problem)}>{problem.title}</a>
                      {problem.redo && <button className="record-redo" aria-label={'Redo ' + problem.title}
                        onClick={() => {
                          setPendingRedo(problem);
                          setRedoIssue('');
                          redoDialog.current?.showModal();
                        }}>Redo</button>}
                      <p className="record-meta">
                        <span className="difficulty-badge" data-level={problem.difficulty.toLowerCase()}>{problem.difficulty}</span>
                        <span>{problem.format === 'function' ? 'Function' : formatLabels[problem.format]}</span>
                        {problem.aiAssisted && <span className="tag">AI Assisted</span>}
                        {problem.companies.length > 0 && <span className="company-names">{problem.companies.join(' · ')}</span>}
                      </p>
                    </div>
                    <p className="record-topics">{problem.topics.join(' · ') || '—'}</p>
                    <div className="record-actions">
                      <span id={'progress-' + problem.id} hidden={problem.progress === 'Unattempted'}
                        className="progress-badge" data-state={progressTone[problem.progress]}>{problem.progress}</span>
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
                  <p>{redoOnly && !queued ? 'Your redo queue is empty.'
                    : problems?.length ? 'No matching problems. Try another search or adjust the filters.' : 'Import a problem to get started.'}</p>
                  {problems?.length ? <button onClick={reset}>Show all problems</button> : <button onClick={startImport}>Import a problem</button>}
                </div>}
              </section>
            </div>
          </>
        )}
      </main>
    </>
  );
}
