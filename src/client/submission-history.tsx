import type { ClassSignature, Language, Submission } from '../domain.ts';
import { languages } from '../domain.ts';
import { CaseValues } from './case-values.tsx';
import { ClassCase } from './class-case.tsx';
import { verdicts } from './test-output.ts';

export function SubmissionHistory({ submissions, language, structured, classSignature }: {
  submissions: Submission[]; language: Language; structured: boolean; classSignature?: ClassSignature;
}) {
  const [latest, ...earlier] = submissions;
  if (!latest) return <p className="quiet">Submit your solution to see your results here.</p>;
  const { status, passed, total, durationMs, diagnostics, failedExample } = latest;
  const accepted = status === 'accepted';
  return <section className="submission-history" aria-label={languages[language].label + ' submission history'}>
    <div className="submission-verdict" role="status">
      <h2 className={accepted ? 'good' : 'bad'}>{verdicts[status]}</h2>
      <span>{passed} / {total} test cases passed</span>
    </div>
    <div className="submission-meta quiet">
      <span>{languages[language].label}</span>
      {durationMs !== null && <span>Runtime {durationMs} ms</span>}
      <time dateTime={latest.createdAt}>{new Date(latest.createdAt).toLocaleString()}</time>
    </div>
    {diagnostics && <div className="case-diagnostics">
      <h3>Compiler output</h3><pre>{diagnostics}</pre>
    </div>}
    {failedExample && <div className="case-details">
      <h3>Failed example</h3>
      {failedExample.result.message && <p className="bad">{failedExample.result.message}</p>}
      {classSignature
        ? <ClassCase signature={classSignature} language={language} example={failedExample.example}
            input={failedExample.example.input} result={failedExample.result} />
        : <CaseValues example={failedExample.example} result={failedExample.result} structured={structured} passed={false} />}
      {failedExample.result.stderr && <div className="case-value">
        <h3>Console output</h3><pre>{failedExample.result.stderr}</pre>
      </div>}
    </div>}
    {earlier.length > 0 && <>
      <h3>Previous submissions</h3>
      <ul>{earlier.map((item) => <li key={item.id}>
        <strong className={item.status === 'accepted' ? 'good' : 'quiet'}>{verdicts[item.status]}</strong>
        <span>{item.passed}/{item.total}</span>
        <time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString()}</time>
      </li>)}</ul>
    </>}
  </section>;
}
