import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { CODEX_MODEL_ID, MAX_IMPORT_BYTES, MAX_IMPORT_CASES } from '../import-domain.ts';
import type { ImportAvailability, ImportCase, ImportSource, ProblemDraft } from '../import-domain.ts';
import { functionParameterTypes, functionValueTypes } from '../domain.ts';
import type { FunctionParameterType, FunctionSignature } from '../domain.ts';
import { api, errorText } from './api.ts';

const sources: Array<{ kind: ImportSource['kind']; label: string }> = [
  { kind: 'file', label: 'Upload a file' },
  { kind: 'statement', label: 'Paste a problem' },
  { kind: 'prompt', label: 'Describe a problem' },
];
const originLabels = { source: 'From source', generated: 'Generated', manual: 'Manual' } as const;

function ValueType<T extends FunctionParameterType>({ label, value, options, onChange }: {
  label: string; value: T; options: readonly T[]; onChange: (value: T) => void;
}) {
  return <label>{label}<select value={value} onChange={(event) => {
    const selected = options.find((option) => option === event.target.value);
    if (selected) onChange(selected);
  }}>
    {options.map((option) => <option key={option}>{option}</option>)}
  </select></label>;
}

function SignatureEditor({ signature, onChange }: {
  signature: FunctionSignature; onChange: (signature: FunctionSignature) => void;
}) {
  return (
    <fieldset className="import-signature">
      <legend>Solution method signature</legend>
      <div className="import-fields">
        <label>Function name<input value={signature.name} onChange={(event) => onChange({ ...signature, name: event.target.value })} required /></label>
        <ValueType label="Return type" options={functionValueTypes} value={signature.returnType} onChange={(returnType) => onChange({ ...signature, returnType })} />
      </div>
      {signature.parameters.map((parameter, index) => (
        <div className="import-parameter" key={index}>
          <label>Parameter {index + 1}<input value={parameter.name} onChange={(event) => onChange({
            ...signature, parameters: signature.parameters.map((item, i) => i === index ? { ...item, name: event.target.value } : item),
          })} required /></label>
          <ValueType label="Parameter type" options={functionParameterTypes} value={parameter.type} onChange={(type) => onChange({
            ...signature, parameters: signature.parameters.map((item, i) => i === index ? { ...item, type } : item),
          })} />
          <button type="button" onClick={() => onChange({ ...signature, parameters: signature.parameters.filter((_, i) => i !== index) })}>Remove</button>
        </div>
      ))}
      {signature.parameters.some(({ type }) => type === 'TreeNode') && (
        <p className="quiet">Enter trees in level order with <code>null</code> for missing children. For one tree argument, use <code>[[1, null, 2]]</code>.</p>
      )}
      {signature.parameters.some(({ type }) => type === 'ListNode') && (
        <p className="quiet">Enter each linked list as an array of values in order. For one list argument, use <code>[[1, 2, 3]]</code>.</p>
      )}
      <button type="button" disabled={signature.parameters.length >= 6} onClick={() => onChange({
        ...signature, parameters: [...signature.parameters, { name: '', type: 'int' }],
      })}>Add parameter</button>
    </fieldset>
  );
}

function CaseEditor({ item, index, functional, edit, remove }: {
  item: ImportCase; index: number; functional: boolean; edit: (value: ImportCase) => void; remove: () => void;
}) {
  return (
    <fieldset className="import-case">
      <legend>Case {index + 1}</legend>
      <div className="import-actions">
        <span className="tag">{originLabels[item.origin]}</span>
        <button type="button" className="plain" onClick={remove} aria-label={'Remove case ' + (index + 1)}>Remove</button>
      </div>
      <div className="import-fields">
        <label>{functional ? 'Arguments (JSON array)' : 'Input'}<textarea rows={2} value={item.input} onChange={(event) => edit({ ...item, input: event.target.value })} /></label>
        <label>Expected {functional ? 'return value' : 'output'}<textarea rows={2} value={item.output} onChange={(event) => edit({ ...item, output: event.target.value })} /></label>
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
  const [kind, setKind] = useState<ImportSource['kind']>('file');
  const [texts, setTexts] = useState({ statement: '', prompt: '' });
  const [file, setFile] = useState<File | null>(null);
  const [fileText, setFileText] = useState('');
  const [draft, setDraft] = useState<ProblemDraft | null>(null);
  const [availability, setAvailability] = useState<ImportAvailability>({ provider: null, models: [] });
  const [modelChoice, setModelChoice] = useState('');
  const [customModel, setCustomModel] = useState('');
  const { provider, models } = availability;
  const model = modelChoice === ':custom' ? customModel.trim() : modelChoice;
  const [checking, setChecking] = useState(true);
  const [operation, setOperation] = useState<'preview' | 'generate' | 'save' | null>(null);
  const [issue, setIssue] = useState('');
  const [status, setStatus] = useState('');
  const issueAlert = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    let active = true;
    api<ImportAvailability>('/import/status').then(
      (result) => { if (active) setAvailability(result); },
      () => { if (active) setIssue('Could not check the Codex connection. You can still start a manual draft.'); },
    ).finally(() => { if (active) setChecking(false); });
    return () => { active = false; };
  }, []);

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
    setOperation('preview');
    try {
      const source = await readSource();
      setDraft(await api<ProblemDraft>('/import/preview', {
        method: 'POST', body: JSON.stringify({ source, manual, model: manual ? undefined : model }),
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
  const visibleCases = draft?.cases.filter(({ visibility }) => visibility === 'sample').length ?? 0;
  const approvedCases = draft?.cases.filter(({ approved }) => approved).length ?? 0;
  const modelReady = modelChoice !== ':custom' || CODEX_MODEL_ID.test(model);
  return (
    <main className="page-width">
      <div className="page-heading"><h1>Import a problem</h1></div>
      {issue && <p className="notice" role="alert" ref={issueAlert}>{issue}</p>}
      <p className="import-status quiet" role="status">
        {operation === 'preview' ? 'Preparing draft…' : operation === 'generate' ? 'Generating test cases…' : operation === 'save' ? 'Saving problem…' : status}
      </p>
      <div className="import-layout">
        <section className="import-panel" aria-labelledby="source-heading">
          <h2 id="source-heading">Source</h2>
          <fieldset className="import-controls" disabled={busy}>
            <div className="segmented" aria-label="Import source">
              {sources.map((source) => <button key={source.kind} aria-pressed={kind === source.kind}
                type="button" onClick={() => setKind(source.kind)}>{source.label}</button>)}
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
                  placeholder={kind === 'prompt' ? 'Give me an easy array problem that returns an integer.' : undefined} />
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
              <button type="button" className="primary" disabled={!sourceReady || !provider || !modelReady} onClick={() => void preview(false)}>Preview draft</button>
              <button type="button" disabled={!sourceReady} onClick={() => void preview(true)}>Start manual draft</button>
            </div>
            {!checking && <p className="quiet">{provider
              ? 'Codex CLI sends the source to the selected model.'
              : 'Start with npm run codex:compose to enable Codex. You can also import manually.'}</p>}
          </fieldset>
        </section>
        <section className="import-panel" aria-labelledby="draft-heading">
          <h2 id="draft-heading">Review draft</h2>
          {draft ? (
            <form onSubmit={save}>
              <fieldset className="import-controls" disabled={busy}>
                <label>Title<input value={draft.title} required onChange={(event) => update({ title: event.target.value })} /></label>
                <label>Statement<textarea rows={5} value={draft.statement} required onChange={(event) => update({ statement: event.target.value })} /></label>
                <div className="import-fields">
                  <label>Submission format<select value={draft.format} onChange={(event) => {
                    const format = event.target.value === 'function' ? 'function' : 'stdio';
                    update({ format, signature: draft.signature ?? { name: 'solve', parameters: [], returnType: 'int' } });
                  }}><option value="stdio">Standard input and output</option><option value="function">Solution class</option></select></label>
                  <label>Difficulty<select value={draft.difficulty} onChange={(event) => update({ difficulty: event.target.value === 'Medium' ? 'Medium' : 'Easy' })}>
                    <option>Easy</option><option>Medium</option>
                  </select></label>
                </div>
                {draft.format === 'function' && draft.signature && <SignatureEditor signature={draft.signature} onChange={(signature) => update({ signature })} />}
                <div className="import-fields">
                  <label>Input description<textarea rows={2} value={draft.inputFormat} onChange={(event) => update({ inputFormat: event.target.value })} /></label>
                  <label>Output description<textarea rows={2} value={draft.outputFormat} onChange={(event) => update({ outputFormat: event.target.value })} /></label>
                </div>
                <div className="import-fields">
                  <label>Topics (comma-separated)<input value={draft.topics.join(',')} onChange={(event) => update({ topics: event.target.value.split(',') })} /></label>
                  <label>Constraints (one per line)<textarea rows={2} value={draft.constraints.join('\n')} onChange={(event) => update({ constraints: event.target.value.split('\n') })} /></label>
                </div>
                <div className="import-cases">
                  <div className="import-actions">
                    <h3>Test cases</h3>
                    <button type="button" disabled={!provider || !modelReady || draft.cases.length >= MAX_IMPORT_CASES} onClick={() => void generate()}>Generate test cases</button>
                    <button type="button" disabled={draft.cases.length >= MAX_IMPORT_CASES} onClick={() => update({
                      cases: [...draft.cases, { input: '', output: '', visibility: 'hidden', origin: 'manual', approved: false }],
                    })}>Add case</button>
                  </div>
                  {provider && <p className="quiet">Generating tests sends the edited draft to the selected model.</p>}
                  <p className="quiet">{visibleCases} available for Run · {approvedCases} approved for Submit</p>
                  {draft.cases.some(({ approved, visibility }) => !approved && visibility === 'hidden') &&
                    <p className="quiet">Approve any hidden tests you want to keep when you save.</p>}
                  {draft.cases.map((item, index) => <CaseEditor key={index} item={item} index={index} functional={draft.format === 'function'}
                    edit={(next) => update({ cases: draft.cases.map((entry, i) => i === index ? next : entry) })}
                    remove={() => update({ cases: draft.cases.filter((_, i) => i !== index) })} />)}
                </div>
                <div><button type="submit" className="primary">Save problem</button></div>
              </fieldset>
            </form>
          ) : <p className="quiet import-empty">Preview a source or start a manual draft.</p>}
        </section>
      </div>
    </main>
  );
}
