import type { CodebaseSubmission } from '../domain.ts';

const labels: Record<CodebaseSubmission['verdict'], string> = {
  passed: 'Author checks passed',
  failed: 'Author checks failed',
  timeout: 'Time limit exceeded',
  output_limit: 'Output limit exceeded',
  incomplete: 'Runner unavailable · Try again',
};

export function CodebaseSubmissions({ submissions, pending }: {
  submissions: CodebaseSubmission[]; pending: boolean;
}) {
  return <section className="submission-history" aria-label="Attempt submission history">
    {pending && <p role="status">Running author checks…</p>}
    {!pending && !submissions.length && <p className="quiet">Submit to check your code against the author’s private tests.</p>}
    {submissions.length > 0 && <ul>
      {submissions.map(({ id, verdict, createdAt }, index) => <li key={id}>
        <strong role={index === 0 && !pending ? 'status' : undefined}
          className={verdict === 'passed' ? 'good' : verdict === 'incomplete' ? 'quiet' : 'bad'}>{labels[verdict]}</strong>
        <time dateTime={createdAt}>{new Date(createdAt).toLocaleString()}</time>
      </li>)}
    </ul>}
  </section>;
}
