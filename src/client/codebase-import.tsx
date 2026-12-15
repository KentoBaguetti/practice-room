import { useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { isProjectTestFile, PYTHON_UNITTEST } from '../codebase-domain.ts';
import { problemDifficulties } from '../domain.ts';
import type { CodebaseBundle } from '../server/codebase-bundle.ts';
import { ImportDetails } from './import-details.tsx';
import { api, errorText } from './api.ts';

interface StarterPreview {
  directory: string;
  revision: string;
  files: string[];
}

const sources = [
  { id: 'description', label: 'Describe a codebase' },
  { id: 'starter', label: 'Use a starter project' },
  { id: 'bundle', label: 'Import a bundle' },
] as const;

export function CodebaseImport({ openProblem, formatControl, canGenerate }: {
  canGenerate?: boolean;
  openProblem: (id: string) => void;
  formatControl: ReactNode;
}) {
  const [selection, setSource] = useState<(typeof sources)[number]['id']>();
  const source = selection ?? (canGenerate === false ? 'starter' : 'description');
  const [description, setDescription] = useState('');
  const [generateDifficulty, setGenerateDifficulty] = useState('');
  const [generateAiAssisted, setGenerateAiAssisted] = useState(true);
  const [includeTests, setIncludeTests] = useState(true);
  const [directory, setDirectory] = useState('');
  const [revision, setRevision] = useState('');
  const [starter, setStarter] = useState<StarterPreview>();
  const [bundle, setBundle] = useState<CodebaseBundle>();
  const [operation, setOperation] = useState<'generate' | 'preview' | 'import' | 'save'>();
  const [issue, setIssue] = useState('');
  const activeStarter = source === 'starter' ? starter : undefined;
  const activeBundle = source === 'description' ? bundle : undefined;
  const busy = Boolean(operation);

  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIssue('');
    setOperation('generate');
    try {
      setBundle(await api<CodebaseBundle>('/import/codebase/generate', {
        method: 'POST',
        body: JSON.stringify({
          description,
          includeTests,
          aiAssisted: generateAiAssisted,
          ...(generateDifficulty && { difficulty: generateDifficulty }),
        }),
      }));
    } catch (error) {
      setIssue(errorText(error));
    } finally {
      setOperation(undefined);
    }
  }

  async function preview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIssue('');
    setStarter(undefined);
    setOperation('preview');
    try {
      setStarter(await api<StarterPreview>('/import/codebase/preview', {
        method: 'POST', body: JSON.stringify({ directory, revision }),
      }));
    } catch (error) {
      setIssue(errorText(error));
    } finally {
      setOperation(undefined);
    }
  }

  async function importBundle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const file = new FormData(event.currentTarget).get('bundle');
    setIssue('');
    setOperation('import');
    try {
      if (!(file instanceof File) || !file.size || file.size > 2 * 1024 * 1024) {
        throw new Error('Choose a codebase bundle up to 2 MiB.');
      }
      let content: unknown;
      try {
        content = JSON.parse(await file.text());
      } catch {
        throw new Error('Choose a valid codebase bundle JSON file.');
      }
      const { id } = await api<{ id: string }>('/codebase/bundles', {
        method: 'POST', body: JSON.stringify(content),
      });
      openProblem(id);
    } catch (error) {
      setIssue(errorText(error));
    } finally {
      setOperation(undefined);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const entryFile = String(form.get('entryFile'));
    const aiAssisted = form.has('aiAssisted');
    const runTests = form.has('runTests');
    const topics = String(form.get('topics'));
    const constraints = String(form.get('constraints') ?? '')
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    const metadata = {
      title: String(form.get('title')), statement: String(form.get('statement')), difficulty: form.get('difficulty'),
      companies: String(form.get('companies')).split(','),
      constraints,
    };
    setIssue('');
    setOperation('save');
    try {
      const question = activeBundle?.question;
      const request = activeBundle && question
        ? {
          endpoint: '/codebase/bundles',
          payload: {
            ...activeBundle,
            question: {
              ...question, ...metadata, topics: topics.split(',').map((topic) => topic.trim()).filter(Boolean),
              starterProject: {
                ...question.starterProject, entryFile: entryFile || undefined, aiAssisted,
                testFramework: runTests ? PYTHON_UNITTEST : undefined,
              },
            },
          },
        }
        : {
          endpoint: '/import/codebase',
          payload: {
            directory: activeStarter?.directory, revision: activeStarter?.revision,
            ...metadata, entryFile, topics, aiAssisted, runTests,
          },
        };
      const { id } = await api<{ id: string }>(request.endpoint, {
        method: 'POST', body: JSON.stringify(request.payload),
      });
      openProblem(id);
    } catch (error) {
      setIssue(errorText(error));
    } finally {
      setOperation(undefined);
    }
  }

  const draft = activeBundle?.question;
  const files = activeBundle?.files.map(({ path }) => path) ?? activeStarter?.files ?? [];
  const hasTests = files.some(isProjectTestFile);

  return <>
    {issue && <p className="notice" role="alert">{issue}</p>}
    <div className="import-layout">
      <section className="import-panel" aria-labelledby="codebase-source-heading">
        <h2 id="codebase-source-heading">Source</h2>
        <fieldset className="import-controls" disabled={busy}>
          {formatControl}
          <div className="segmented" role="group" aria-label="Codebase import source">
            {sources.map(({ id, label }) => <button key={id} type="button" aria-pressed={source === id}
              disabled={id === 'description' && !canGenerate}
              onClick={() => { setSource(id); setIssue(''); }}>{label}</button>)}
          </div>
          {canGenerate === false && <p className="quiet">Start with npm run codex:compose to generate a project from a description.</p>}
        </fieldset>
        {source === 'description' && canGenerate && <form onSubmit={generate}>
          <fieldset className="import-controls" disabled={busy}>
            <label>Exercise description
              <textarea value={description} onChange={(event) => setDescription(event.target.value)} required rows={6} maxLength={16000}
                placeholder="For example, add partial refunds to a Python order service with separate order, payment, and reporting modules." />
            </label>
            <div className="import-fields">
              <label>Difficulty<select value={generateDifficulty} onChange={(event) => setGenerateDifficulty(event.target.value)}>
                <option value="">Auto</option>
                {problemDifficulties.map((level) => <option key={level} value={level}>{level}</option>)}
              </select></label>
            </div>
            <label className="import-inline">
              <input type="checkbox" checked={includeTests} onChange={(event) => setIncludeTests(event.target.checked)} /> Generate tests
            </label>
            <label className="import-inline">
              <input type="checkbox" checked={generateAiAssisted} onChange={(event) => setGenerateAiAssisted(event.target.checked)} /> Design for AI-assisted interview
            </label>
            <div className="import-actions">
              <button type="submit" className="primary" disabled={!description.trim()}>Generate exercise</button>
            </div>
          </fieldset>
        </form>}
        {source === 'starter' && <form onSubmit={preview}>
          <fieldset className="import-controls" disabled={busy}>
            <p className="quiet">Choose a project and revision from the question bank’s starter-projects folder.</p>
            <label>Project directory<input value={directory} required maxLength={200} onChange={(event) => {
              setDirectory(event.target.value);
              setStarter(undefined);
            }} /></label>
            <label>Revision<input value={revision} required maxLength={100} onChange={(event) => {
              setRevision(event.target.value);
              setStarter(undefined);
            }} /></label>
            <div className="import-actions"><button type="submit" className="primary">Preview starter</button></div>
          </fieldset>
        </form>}
        {source === 'bundle' && <form onSubmit={importBundle}>
          <fieldset className="import-controls" disabled={busy}>
            <label>Codebase bundle<input name="bundle" type="file" accept=".json,application/json" required /></label>
            <div className="import-actions"><button type="submit" className="primary">Import &amp; practice</button></div>
          </fieldset>
        </form>}
      </section>
      <section className="import-panel" aria-labelledby="codebase-draft-heading">
        <h2 id="codebase-draft-heading">Review exercise</h2>
        {operation === 'generate' && <p className="import-status quiet" role="status">
          <span className="import-spinner" aria-hidden="true" />Generating the problem and starter files…
        </p>}
        {(activeStarter || activeBundle) ? <form key={draft?.id ?? activeStarter?.directory + '/' + activeStarter?.revision} onSubmit={save}>
          <fieldset className="import-controls" disabled={busy}>
            <label>Title<input name="title" defaultValue={draft?.title} required maxLength={120} /></label>
            <label>Task and acceptance criteria
              <textarea name="statement" defaultValue={draft?.statement} required rows={7} maxLength={16000} />
            </label>
            <div className="import-fields">
              <label>Difficulty<select name="difficulty" defaultValue={draft?.difficulty}>
                {problemDifficulties.map((level) => <option key={level}>{level}</option>)}
              </select></label>
              <label>Opening file<select name="entryFile" defaultValue={draft?.starterProject.entryFile}>
                <option value="">First file in project</option>
                {files.map((path) => <option key={path}>{path}</option>)}
              </select></label>
            </div>
            <ImportDetails issue={issue}>
              <label>Constraints, one per line
                <textarea name="constraints" defaultValue={draft?.constraints.join('\n') ?? ''} rows={3} maxLength={16000} />
              </label>
              <label>Topics, separated by commas<input name="topics" defaultValue={draft?.topics.join(', ')} maxLength={500} /></label>
              <label>Companies, separated by commas<input name="companies" /></label>
            </ImportDetails>
            <details>
              <summary>{files.length} starter files</summary>
              <ul className="codebase-test-files">{activeBundle
                ? activeBundle.files.map(({ path, source }) => <li key={path}>
                  <details><summary>{path}</summary><pre className="import-preview">{source}</pre></details>
                </li>)
                : files.map((path) => <li key={path}>{path}</li>)}</ul>
            </details>
            <label className="import-inline"><input name="runTests" type="checkbox" defaultChecked={hasTests} disabled={!hasTests} /> Enable Python unittest suite</label>
            <label className="import-inline"><input name="aiAssisted" type="checkbox" defaultChecked={draft?.starterProject.aiAssisted === true} /> Enable AI Helper</label>
            <div className="import-actions"><button className="primary" type="submit">Save &amp; practice</button></div>
          </fieldset>
        </form> : !operation && source !== 'bundle' && <p className="quiet">
          {source === 'description' ? 'Generate an exercise to review its task and starter files.' : 'Preview the starter to configure the exercise.'}
        </p>}
      </section>
    </div>
  </>;
}
