import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { problemDifficulties, problemProgressOptions } from '../domain.ts';
import type { ProblemSummary } from '../domain.ts';
import { api, errorText } from './api.ts';
import { matchesLibraryFilters, questionFamilies } from './library-filters.ts';
import type { QuestionFamily } from './library-filters.ts';
import { hasTopic, normalizeTopics, topicKey } from '../problem-topics.ts';

const formatLabels = { stdio: 'Standard input and output', function: 'Function signature', class: 'Class design', codebase: 'Codebase' } as const;
const sortOptions = {
  default: 'Library order',
  format: 'Problem format',
  easier: 'Difficulty, easy first',
  harder: 'Difficulty, hard first',
} as const;
const progressTone = { Unattempted: 'idle', 'In progress': 'draft', Attempted: 'attempted', Solved: 'solved' } as const;

export function Library({ open, startImport }: { open: (id: string) => void; startImport: () => void }) {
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
