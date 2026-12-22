import { readFileSync } from 'node:fs';
import { PYTHON_UNITTEST } from '../codebase-domain.ts';
import type { CodebaseSubmission, RunResult } from '../domain.ts';
import type { SeedProblem } from './problems.ts';

// Pin checks to shipped problem IDs and revisions. Imports can reuse a starter directory.
const checks = new Map([
  'attendance-csv', 'duplicate-notifications', 'paginated-export', 'partial-fulfillment', 'retry-backoff',
].map((id) => [id, readFileSync(new URL('./project-checks/v1/' + id + '.py', import.meta.url), 'utf8')]));

export function authorChecks({ id, starterProject }: SeedProblem, revision = starterProject?.revision) {
  if (starterProject?.directory !== id || starterProject.testFramework !== PYTHON_UNITTEST || revision !== 'v1') return;
  const source = checks.get(id);
  if (source) return { path: 'tests/test_author.py', source };
}

// Only the verdict crosses the grading boundary. Even logs and error messages can contain case data.
export function submissionVerdict(result: RunResult): CodebaseSubmission['verdict'] {
  if (result.status === 'runner_error') return 'incomplete';
  if (result.status === 'timeout' || result.status === 'output_limit') return result.status;
  if (result.status !== 'completed') return 'failed';
  const tests = result.tests ?? [];
  const expected = ['test_author.AuthorChecks.test_contract', 'test_author.AuthorChecks.test_edges'];
  return tests.length === expected.length && expected.every((id) =>
    tests.some((test) => test.id === id && test.status === 'passed')) ? 'passed' : 'failed';
}
