import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matchesLibraryFilters } from '../../src/client/library-filters.ts';
import type { ProblemSummary } from '../../src/domain.ts';

const examples = [
  { format: 'stdio' },
  { format: 'function' },
  { format: 'class' },
  { format: 'codebase' },
  { format: 'codebase', aiAssisted: false },
  { format: 'codebase', aiAssisted: true },
] satisfies Pick<ProblemSummary, 'format' | 'aiAssisted'>[];

test('question families cover both algorithm formats and distinguish assisted codebase problems', () => {
  const filters = { topic: '', progress: '' };
  const problems = examples.map((example) => ({ ...example, topics: [], progress: 'Unattempted' as const }));

  for (const [family, expected] of [
    ['', [0, 1, 2, 3, 4, 5]],
    ['algorithms', [0, 1]],
    ['class', [2]],
    ['codebase', [3, 4, 5]],
    ['ai-assisted', [5]],
  ] as const) {
    assert.deepEqual(problems.filter((problem) => matchesLibraryFilters(problem, { ...filters, family })),
      expected.map((index) => problems[index]), family);
  }
});

test('family, topic, and progress must all match when selected', () => {
  const problem = { format: 'class', topics: ['Stacks'], progress: 'Solved' } as const;
  const summary = { ...problem, topics: [...problem.topics] };
  const filters = { family: 'class', topic: 'Stacks', progress: 'Solved' } as const;

  assert.equal(matchesLibraryFilters(summary, filters), true);
  assert.equal(matchesLibraryFilters(summary, { ...filters, family: 'algorithms' }), false);
  assert.equal(matchesLibraryFilters(summary, { ...filters, topic: 'Arrays' }), false);
  assert.equal(matchesLibraryFilters(summary, { ...filters, progress: 'Unattempted' }), false);
});
