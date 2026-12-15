import { problemDifficulties } from '../domain.ts';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { CODEX_MODEL_ID, MAX_IMPORT_BYTES, MAX_IMPORT_CASES, emptyClassSignature, emptyFunctionSignature } from '../import-domain.ts';
import type { ImportAvailability, ImportCase, ImportFormat, ImportSource, ProblemDraft } from '../import-domain.ts';
import { ClassSignatureEditor, SignatureEditor } from './import-signature.tsx';
import { api, errorText } from './api.ts';
import { ImportDetails } from './import-details.tsx';
import { CodebaseImport } from './codebase-import.tsx';

const sources: Array<{ kind: ImportSource['kind']; label: string; short: string }> = [
  { kind: 'statement', label: 'Paste a problem', short: 'Paste' },
  { kind: 'file', label: 'Upload a file', short: 'Upload' },
  { kind: 'prompt', label: 'Describe a problem', short: 'Describe' },
];
const originLabels = { source: 'From source', generated: 'Generated', manual: 'Manual' } as const;

function CaseEditor({ item, index, format, edit, remove }: {
  item: ImportCase; index: number; format: ProblemDraft['format']; edit: (value: ImportCase) => void; remove: () => void;
}) {
  const labels = {
    function: ['Arguments (JSON array)', 'Expected return value'],
    class: ['Call sequence (JSON object)', 'Expected method results (JSON array)'],
  }[format];
  return (
    <fieldset className="import-case">
      <legend>Case {index + 1}</legend>
      <div className="import-actions">
        <span className="tag">{originLabels[item.origin]}</span>
        <button type="button" className="plain" onClick={remove} aria-label={'Remove case ' + (index + 1)}>Remove</button>
      </div>
      <div className="import-fields">
        <label>{labels[0]}<textarea rows={2} value={item.input} onChange={(event) => edit({ ...item, input: event.target.value })} /></label>
        <label>{labels[1]}<textarea rows={2} value={item.output} onChange={(event) => edit({ ...item, output: event.target.value })} /></label>
      </div>
      <div className="import-actions">
        <label className="import-inline">Visibility<select value={item.visibility} onChange={(event) => edit({
          ...item, visibility: event.target.value === 'sample' ? 'sample' : 'hidden',
        })}><option value="sample">Public example</option><option value="hidden">Hidden test</option></select></label>
        <label className="import-inline"><input type="checkbox" checked={item.approved} onChange={(event) => edit({ ...item, approved: event.target.checked })} /> Approve for submissions</label>
      </div>
    </fieldset>
  );
}

export function ImportScreen({ openProblem }: { openProblem: (id: string) => void }) {
  const [format, setFormat] = useState<ImportFormat | 'codebase'>('auto');
  const [availability, setAvailability] = useState<ImportAvailability>();
  useEffect(() => {
    let active = true;
    api<ImportAvailability>('/import/status').then(
      (result) => { if (active) setAvailability(result); },
      () => { if (active) setAvailability({ provider: null, models: [] }); },
    );
    return () => { active = false; };
  }, []);

  const formatControl = <div className="import-format">
    <label htmlFor="import-problem-format">Problem format</label>
    <select id="import-problem-format" value={format} onChange={(event) => setFormat(event.target.value as typeof format)}>
      <option value="auto">Auto-detect</option>
      <option value="function">Function signature</option>
      <option value="class">Class design</option>
      <option value="codebase">Codebase</option>
    </select>
  </div>;

  return <main className="page-width import-page">
    <div className="page-heading"><h1>Import a problem</h1></div>
    {/* Keep text, files and reviewed drafts intact across format switches. */}
    <div hidden={format === 'codebase'}>
      <CodingImport openProblem={openProblem} availability={availability} previewFormat={format === 'codebase' ? 'auto' : format}
        formatControl={format !== 'codebase' && formatControl} />
    </div>
    <div hidden={format !== 'codebase'}>
      <CodebaseImport openProblem={openProblem} canGenerate={availability && Boolean(availability.provider)} formatControl={format === 'codebase' && formatControl} />
    </div>
  </main>;
}

function CodingImport({ openProblem, previewFormat, formatControl, availability }: {
  availability?: ImportAvailability;
  openProblem: (id: string) => void;
  previewFormat: ImportFormat;
  formatControl: ReactNode;
}) {
  const [kind, setKind] = useState<ImportSource['kind']>('statement');
  const [texts, setTexts] = useState({ statement: '', prompt: '' });
  const [file, setFile] = useState<File | null>(null);
  const [fileText, setFileText] = useState('');
  const [draft, setDraft] = useState<ProblemDraft | null>(null);
  const [modelChoice, setModelChoice] = useState('');
  const [customModel, setCustomModel] = useState('');
  const { provider, models } = availability ?? { provider: null, models: [] };
  const model = modelChoice === ':custom' ? customModel.trim() : modelChoice;
  const checking = !availability;
  const [operation, setOperation] = useState<'preview' | 'manual' | 'generate' | 'save' | null>(null);
  const [issue, setIssue] = useState('');
  const [status, setStatus] = useState('');
  const issueAlert = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (issue) issueAlert.current?.scrollIntoView({ block: 'nearest' });
  }, [issue]);

  async function readSource(): Promise<ImportSource> {
    if (kind !== 'file') return { kind, content: texts[kind] };
    if (!file || !/\.(md|txt)$/i.test(file.name)) throw new Error('Choose a Markdown (.md) or plain-text (.txt) file.');
    if (file.size > MAX_IMPORT_BYTES) throw new Error('Choose a file up to 128 KiB.');
    let content: string;
    try {
      content = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
    } catch {
      throw new Error('Choose a UTF-8 text file.');
    }
    setFileText(content);
    return { kind, name: file.name, content };
  }

  async function preview(manual: boolean) {
    setIssue('');
    setStatus('');
    setOperation(manual ? 'manual' : 'preview');
    try {
      const source = await readSource();
      setDraft(await api<ProblemDraft>('/import/preview', {
        method: 'POST', body: JSON.stringify({ source, manual, format: previewFormat, model: manual ? undefined : model }),
      }));
      setStatus('Draft ready for review.');
    } catch (error) {
      setIssue(errorText(error));
    } finally {
      setOperation(null);
    }
  }

  function update(change: Partial<ProblemDraft>) {
    setDraft((current) => current && { ...current, ...change });
  }

  async function generate() {
    if (!draft) return;
    setIssue('');
    setStatus('');
    setOperation('generate');
    try {
      const result = await api<{ cases: ImportCase[] }>('/import/tests', {
        method: 'POST', body: JSON.stringify({ ...draft, model }),
      });
      update({ cases: [...draft.cases, ...result.cases] });
      setStatus(result.cases.length + (result.cases.length === 1 ? ' runnable example added.' : ' runnable examples added.'));
    } catch (error) {
      setIssue(errorText(error));
    } finally {
      setOperation(null);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft) return;
    setIssue('');
    setOperation('save');
    try {
      const { id } = await api<{ id: string }>('/import/problems', { method: 'POST', body: JSON.stringify(draft) });
      openProblem(id);
    } catch (error) {
      setIssue(errorText(error));
    } finally {
      setOperation(null);
    }
  }

  const sourceReady = kind === 'file' ? Boolean(file) : Boolean(texts[kind].trim());
  const busy = operation !== null;
  const generating = operation === 'preview' || operation === 'generate';
  const operationLabels = {
    preview: 'Preparing draft…',
    manual: 'Preparing draft…',
    generate: 'Generating test cases…',
    save: 'Saving problem…',
  };
  const draftMatchesFormat = draft && (previewFormat === 'auto' || draft.format === previewFormat);
  const visibleCases = draft?.cases.filter(({ visibility }) => visibility === 'sample').length ?? 0;
  const approvedCases = draft?.cases.filter(({ approved }) => approved).length ?? 0;
  const modelReady = modelChoice !== ':custom' || CODEX_MODEL_ID.test(model);
  return (
    <>
      {issue && <p className="notice" role="alert" ref={issueAlert}>{issue}</p>}
      <div className="import-layout">
        <section className="import-panel" aria-labelledby="source-heading">
          <h2 id="source-heading">Source</h2>
          <fieldset className="import-controls" disabled={busy}>
            {formatControl}
            <div className="segmented" role="group" aria-label="Import source">
              {sources.map((source) => <button key={source.kind} aria-label={source.label} aria-pressed={kind === source.kind}
                type="button" disabled={source.kind === 'prompt' && !provider} onClick={() => setKind(source.kind)}>{source.short}</button>)}
            </div>
            {kind === 'file' ? (
              <>
                <label>Problem file<input type="file" accept=".md,.txt,text/markdown,text/plain" onChange={(event) => {
                  setFile(event.target.files?.[0] ?? null);
                  setFileText('');
                }} /></label>
                <p className="quiet">UTF-8 Markdown or plain text, up to 128 KiB.</p>
                {fileText && <details><summary>Original text</summary><pre className="import-preview">{fileText}</pre></details>}
              </>
            ) : (
              <label>{kind === 'prompt' ? 'Generation prompt' : 'Problem statement'}
                <textarea rows={7} value={texts[kind]} onChange={(event) => setTexts({ ...texts, [kind]: event.target.value })}
                  placeholder={kind === 'prompt' ? 'Give me an easy array problem that returns an integer.' : 'Paste the question here, including any examples and constraints.'} />
              </label>
            )}
            {provider && <>
              <label>Codex model<select value={modelChoice} onChange={(event) => setModelChoice(event.target.value)}>
                <option value="">Codex default</option>
                {models.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
                <option value=":custom">Enter a model ID</option>
              </select></label>
              {modelChoice === ':custom' && <label>Model ID
                <input value={customModel} maxLength={100} onChange={(event) => setCustomModel(event.target.value)} />
              </label>}
            </>}
            <div className="import-actions">
              {provider && <button type="button" className="primary" disabled={!sourceReady || !modelReady}
                onClick={() => void preview(false)}>Preview draft</button>}
              <button type="button" className={provider ? undefined : 'primary'} disabled={!sourceReady}
                onClick={() => void preview(true)}>Start manual draft</button>
            </div>
            {!checking && <p className="quiet">{provider
              ? 'Codex CLI sends the source to the selected model.'
              : 'Start with npm run codex:compose to enable AI drafting.'}</p>}
          </fieldset>
        </section>
        <section className="import-panel" aria-labelledby="draft-heading" hidden={!draft && !busy}>
          <h2 id="draft-heading">Review draft</h2>
          <p className="import-status quiet" role="status">
            {generating && <span className="import-spinner" aria-hidden="true" />}
            {operation ? operationLabels[operation] : draft && !draftMatchesFormat
              ? 'Preview a draft in the selected format.' : status}
          </p>
          {draftMatchesFormat ? (
            <form onSubmit={save}>
              <fieldset className="import-controls" disabled={busy}>
                <label>Title<input value={draft.title} required onChange={(event) => update({ title: event.target.value })} /></label>
                <label>Statement<textarea rows={5} value={draft.statement} required onChange={(event) => update({ statement: event.target.value })} /></label>
                <div className="import-fields">
                  <label>Submission format<select disabled={previewFormat !== 'auto'} value={draft.format} onChange={(event) => {
                    switch (event.target.value) {
                      case 'class': update({ format: 'class', classSignature: draft.classSignature ?? emptyClassSignature() }); break;
                      case 'function': update({ format: 'function', signature: draft.signature ?? emptyFunctionSignature() }); break;
                    }
                  }}><option value="function">Function (Solution class)</option>
                    <option value="class">Class design</option></select></label>
                  <label>Difficulty<select value={draft.difficulty} onChange={(event) => {
                    const difficulty = problemDifficulties.find((option) => option === event.target.value);
                    if (difficulty) update({ difficulty });
                  }}>
                    {problemDifficulties.map((difficulty) => <option key={difficulty}>{difficulty}</option>)}
                  </select></label>
                </div>
                {draft.format === 'function' && draft.signature && <SignatureEditor signature={draft.signature} onChange={(signature) => update({ signature })} />}
                {draft.format === 'class' && draft.classSignature && <ClassSignatureEditor signature={draft.classSignature}
                  onChange={(classSignature) => update({ classSignature })} />}
                <div className="import-fields">
                  <label>Input description<textarea rows={2} value={draft.inputFormat} onChange={(event) => update({ inputFormat: event.target.value })} /></label>
                  <label>Output description<textarea rows={2} value={draft.outputFormat} onChange={(event) => update({ outputFormat: event.target.value })} /></label>
                </div>
                <ImportDetails issue={issue}>
                  <label>Topics (comma-separated)<input value={draft.topics.join(',')} onChange={(event) => update({ topics: event.target.value.split(',') })} /></label>
                  <label>Constraints (one per line)<textarea rows={2} value={draft.constraints.join('\n')} onChange={(event) => update({ constraints: event.target.value.split('\n') })} /></label>
                  <label>Companies (one per line)
                    <textarea rows={2} value={draft.companies?.join('\n') ?? ''}
                      onChange={(event) => update({ companies: event.target.value.split('\n') })} />
                  </label>
                </ImportDetails>
                <div className="import-cases">
                  <div className="import-actions">
                    <h3>Test cases</h3>
                    {provider && <button type="button" disabled={!modelReady || draft.cases.length >= MAX_IMPORT_CASES} onClick={() => void generate()}>Generate test cases</button>}
                    <button type="button" disabled={draft.cases.length >= MAX_IMPORT_CASES} onClick={() => update({
                      cases: [...draft.cases, { input: '', output: '', visibility: 'hidden', origin: 'manual', approved: false }],
                    })}>Add case</button>
                  </div>
                  {provider && <p className="quiet">Generating tests sends the edited draft to the selected model.</p>}
                  {draft.format === 'class' && draft.cases.length > 0 && <p className="quiet">
                    Enter an object with <code>constructorArgs</code> and <code>calls</code>. Each call needs <code>method</code> and <code>args</code>.
                    Give one expected result per method call, using <code>null</code> for void methods.
                  </p>}
                  <p className="quiet">{visibleCases} available for Run · {approvedCases} approved for Submit</p>
                  {draft.cases.some(({ approved, visibility }) => !approved && visibility === 'hidden') &&
                    <p className="quiet">Approve any hidden tests you want to keep when you save.</p>}
                  {draft.cases.map((item, index) => <CaseEditor key={index} item={item} index={index} format={draft.format}
                    edit={(next) => update({ cases: draft.cases.map((entry, i) => i === index ? next : entry) })}
                    remove={() => update({ cases: draft.cases.filter((_, i) => i !== index) })} />)}
                </div>
                <div className="import-actions"><button type="submit" className="primary">Save &amp; practice</button></div>
              </fieldset>
            </form>
          ) : null}
        </section>
      </div>
    </>
  );
}
