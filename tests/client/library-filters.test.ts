import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyFilters, matchesLibraryFilters, mostRecentPractice, quickPractice, topicProgress } from '../../src/client/library-filters.ts';
import { normalizeTopics, topicKey } from '../../src/problem-topics.ts';
import type { ProblemSummary } from '../../src/domain.ts';

const sample: ProblemSummary = {
  id: 'two-sum', title: 'Two Sum', difficulty: 'Easy', companies: ['Amazon'],
  topics: ['Arrays', 'Hash maps'], progress: 'Unattempted', format: 'function',
};

const examples = [
  { format: 'stdio' },
  { format: 'function' },
  { format: 'class' },
  { format: 'codebase' },
  { format: 'codebase', aiAssisted: false },
  { format: 'codebase', aiAssisted: true },
] satisfies Pick<ProblemSummary, 'format' | 'aiAssisted'>[];

test('question families cover both algorithm formats and distinguish assisted codebase problems', () => {
  const problems = examples.map((example) => ({ ...sample, ...example }));

  for (const [family, expected] of [
    ['', [0, 1, 2, 3, 4, 5]],
    ['algorithms', [0, 1]],
    ['class', [2]],
    ['codebase', [3, 4, 5]],
    ['ai-assisted', [5]],
  ] as const) {
    assert.deepEqual(problems.filter((problem) => matchesLibraryFilters(problem, { ...emptyFilters, family })),
      expected.map((index) => problems[index]), family);
  }
});

test('family, topic, and progress must all match when selected', () => {
  const problem = { format: 'class', topics: ['Stacks'], progress: 'Solved' } as const;
  const summary = { ...sample, ...problem, topics: [...problem.topics] };
  const filters = { ...emptyFilters, family: 'class', topic: 'Stacks', progress: 'Solved' } as const;

  assert.equal(matchesLibraryFilters(summary, filters), true);
  assert.equal(matchesLibraryFilters(summary, { ...filters, family: 'algorithms' }), false);
  assert.equal(matchesLibraryFilters(summary, { ...filters, topic: 'Arrays' }), false);
  assert.equal(matchesLibraryFilters(summary, { ...filters, progress: 'Unattempted' }), false);
});

test('lists equivalent topics once and matches every alias with the same filter', () => {
  const topics = [
    'Array', 'Arrays', ' array ', 'Hash Table', 'Hash Map', 'Hash maps',
    'Graph', 'Graphs', 'Breadth-First Search', 'breadth first search', 'BFS',
    'Depth-First Search', 'DFS', 'Binary Tree', 'Binary Trees',
    'Two Pointers', 'two  pointers', 'Stack', 'Monotonic Stack', 'Matrix',
  ];

  assert.deepEqual(normalizeTopics(topics), [
    'Arrays', 'Hash maps', 'Graphs', 'Breadth-first search', 'Depth-first search',
    'Binary trees', 'Two Pointers', 'Stacks', 'Monotonic Stack', 'Matrix',
  ]);

  const problem = { format: 'function', topics: ['Array', 'two pointers'], progress: 'Solved' } as const;
  const filters = { ...emptyFilters, family: 'algorithms', progress: 'Solved' } as const;
  for (const topic of ['Arrays', 'Two Pointers']) {
    assert.equal(matchesLibraryFilters({ ...sample, ...problem, topics: [...problem.topics] }, { ...filters, topic: topicKey(topic) }), true);
  }
});

test('search combines title, topics, company, difficulty and the active filters', () => {
  const filters = { ...emptyFilters, topic: 'arrays', difficulty: 'Easy', query: ' sum  HASH amaZon ' };
  assert.equal(matchesLibraryFilters(sample, filters), true);
  assert.equal(matchesLibraryFilters(sample, { ...filters, difficulty: 'Medium' }), false);
  assert.equal(matchesLibraryFilters(sample, { ...filters, query: 'Two Microsoft' }), false);
  assert.equal(matchesLibraryFilters(sample, { ...filters, query: 'hash table' }), true);
  assert.equal(matchesLibraryFilters(sample, { ...filters, query: '   ' }), true);
  assert.equal(matchesLibraryFilters(sample, { ...filters, progress: 'Solved' }), false);
});

test('Quick practice chooses a fresh easy match, respects ties and never selects a solved problem', () => {
  const solved = { ...sample, progress: 'Solved' as const };
  const draft = { ...sample, progress: 'In progress' as const };
  const harder = { ...sample, difficulty: 'Hard' as const };
  const other = { ...sample, id: 'other' };
  const items = [solved, draft, harder, other, sample];
  assert.equal(quickPractice(items), other);
  assert.equal(quickPractice([draft, harder]), harder);
  assert.equal(quickPractice([solved, draft]), draft);
  assert.equal(quickPractice([solved]), undefined);
  assert.equal(quickPractice([]), undefined);
  assert.deepEqual(items, [solved, draft, harder, other, sample]);
});

test('Continue uses the latest unfinished activity with its exact draft or project attempt', () => {
  const draft: ProblemSummary = { ...sample, progress: 'In progress',
    resume: { language: 'javascript', updatedAt: '2026-12-01T02:00:00Z' } };
  const attempt: ProblemSummary = { ...sample, id: 'project', format: 'codebase', progress: 'Attempted',
    resume: { attemptId: 'older-attempt', attemptNumber: 1, updatedAt: '2026-12-01T03:00:00Z' } };
  const solved: ProblemSummary = { ...sample, progress: 'Solved',
    resume: { language: 'cpp', updatedAt: '2026-12-01T04:00:00Z' } };
  assert.equal(mostRecentPractice([sample, solved]), undefined);
  assert.equal(mostRecentPractice([draft, solved]), draft);
  assert.equal(mostRecentPractice([attempt, draft, solved]), attempt);
});

test('Redo later includes solved questions and combines with the other library filters', () => {
  const queued = { ...sample, progress: 'Solved', redo: 'python' } as const;
  const filters = { ...emptyFilters, redoOnly: true };
  assert.equal(matchesLibraryFilters(sample, filters), false);
  assert.equal(matchesLibraryFilters(queued, filters), true);
  assert.equal(matchesLibraryFilters(queued, { ...filters, query: 'other' }), false);
  assert.equal(matchesLibraryFilters(queued, { ...filters, progress: 'Attempted' }), false);
});

test('topic progress deduplicates question IDs across aliases, languages and project attempts', () => {
  const graphs = (['Solved', 'Solved', 'Attempted', 'In progress', 'Unattempted', 'Unattempted'] as const)
    .map((progress, i): ProblemSummary => ({ ...sample, id: String(i), progress, topics: ['Graph', 'graphs'] }));
  graphs[0].topics.push('BFS');
  graphs[0].redo = 'javascript';
  graphs[2].format = 'codebase';
  const questions = [
    ...graphs,
    { ...graphs[0], resume: { language: 'cpp' as const, updatedAt: '2026-12-01' } },
    { ...graphs[2], resume: { attemptId: 'another', attemptNumber: 2, updatedAt: '2026-12-02' } },
    { ...sample, topics: ['   '] },
  ];
  const { library, topics } = topicProgress(questions);
  assert.equal(library.total, 7);
  assert.equal(library.counts.Solved, 2);
  assert.deepEqual(topics.map(row => [row.label, row.total]), [
    ['Breadth-first search', 1], ['Graphs', 6], ['No topic', 1],
  ]);
  assert.deepEqual(topics[1].counts, { Solved: 2, Attempted: 1, 'In progress': 1, Unattempted: 2 });
  for (const { topic, counts } of [library, ...topics]) {
    for (const [progress, count] of Object.entries(counts)) {
      const matches = questions.filter(item => matchesLibraryFilters(item, { ...emptyFilters, topic, progress }));
      assert.equal(new Set(matches.map(item => item.id)).size, count);
    }
  }
});

test('topic progress reflects deletion, no-topic questions and an empty library', () => {
  const untagged = { ...sample, topics: [] };
  const labelled = { ...sample, id: 'other', topics: ['No topic'] };
  const { topics } = topicProgress([labelled, untagged]);
  assert.deepEqual(topics.map(row => row.label), ['“No topic”', 'No topic']);
  const filters = { ...emptyFilters, topic: topics[1].topic };
  assert.ok(matchesLibraryFilters(untagged, filters));
  assert.ok(!matchesLibraryFilters(labelled, filters));
  assert.deepEqual(topicProgress([labelled]).topics, [topics[0]]);
  assert.deepEqual(topicProgress([]).topics, []);
  assert.equal(topicProgress([]).library.total, 0);
});
