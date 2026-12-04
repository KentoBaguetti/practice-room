import type { Example } from '../domain.ts';
import type { SeedProblem } from './problems.ts';

export function judgingCases(problem: SeedProblem): Example[] {
  return problem.testCases ?? [...problem.examples, ...problem.hidden];
}

export function problemCaseCount(problem: SeedProblem): number {
  // A visible case can also be stored in the judging list. Count it once,
  // while still counting repeated entries within an individual list.
  const totals = new Map<string, number>();
  for (const cases of [problem.examples, problem.hidden, judgingCases(problem)]) {
    const counts = new Map<string, number>();
    for (const { input, output } of cases) {
      const key = JSON.stringify([input, output]);
      const count = (counts.get(key) ?? 0) + 1;
      counts.set(key, count);
      totals.set(key, Math.max(totals.get(key) ?? 0, count));
    }
  }
  return [...totals.values()].reduce((total, count) => total + count, 0);
}
