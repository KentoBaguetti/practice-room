import type { RunResult, Submission } from '../domain.ts';

/** A judged submission earns a celebration only when every approved case passed. */
export function submissionCleared(submission: Pick<Submission, 'status' | 'passed' | 'total'>): boolean {
  return submission.status === 'accepted' && submission.total > 0 && submission.passed === submission.total;
}

/** A full project test run earns a celebration only when it completed and every collected test passed. */
export function projectTestsCleared(result: Pick<RunResult, 'status' | 'tests'>): boolean {
  const tests = result.tests ?? [];
  return result.status === 'completed' && tests.length > 0 && tests.every((item) => item.status === 'passed');
}

export const CELEBRATION_MS = 2400;
