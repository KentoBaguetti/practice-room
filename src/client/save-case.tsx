import { useRef, useState } from 'react';
import type { Example, Language, Problem } from '../domain.ts';
import { caseError, changeCases } from './saved-cases.ts';

export function SaveCase({ problem, language, input, disabled, onSave }: {
  problem: Problem;
  language: Language;
  input: string;
  disabled: boolean;
  onSave: (cases: Example[], index: number) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const expected = useRef<HTMLTextAreaElement>(null);
  const [error, setError] = useState('');
  const hint = problem.classSignature ? 'Enter a JSON array with one result per method call. Use null for void and omit the constructor.'
    : problem.signature ? 'Enter a JSON value of type ' + problem.signature.returnType + '.' : 'Enter the text your program should print.';
  return <>
    <button className="plain save-case" disabled={disabled} onClick={() => {
      setError('');
      dialog.current?.querySelector('form')?.reset();
      dialog.current?.showModal();
      expected.current?.focus();
    }}>Save as test case</button>
    <dialog className="save-case-dialog" ref={dialog} aria-labelledby="save-heading">
      <form onSubmit={(event) => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        const item = { input: String(fields.get('input')), output: String(fields.get('output')) };
        const message = caseError(problem, language, item);
        if (message) return setError(message);
        try {
          const { cases, selected } = changeCases(problem, language, item, 'save');
          dialog.current?.close();
          onSave(cases, selected);
        } catch {
          setError('Could not save this case. Check browser storage and try again.');
        }
      }}>
        <h2 id="save-heading">Save as test case</h2>
        <p className="quiet">Saved in this browser only. Use Run to check this case. Run all and Submit skip it.</p>
        <label>Input<textarea name="input" defaultValue={input} rows={3} spellCheck={false} /></label>
        <label>Expected output<textarea ref={expected} name="output" rows={3} spellCheck={false} aria-describedby="output-hint" /></label>
        <p id="output-hint" className="quiet">{hint}</p>
        {error && <p className="bad" role="alert">{error}</p>}
        <div className="actions">
          <button type="button" onClick={() => dialog.current?.close()}>Cancel</button>
          <button className="primary" type="submit">Save case</button>
        </div>
      </form>
    </dialog>
  </>;
}
