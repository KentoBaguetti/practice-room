import { isLanguage, languages } from '../domain.ts';
import type { ProblemCaseState, ProblemSummary } from '../domain.ts';
import { normalizeTopics } from '../problem-topics.ts';
import { fitsCppClassCase } from './class-values.ts';
import { judgingCases, problemCaseCount } from './problem-cases.ts';
import { findProblem as findSeedProblem, problems } from './problems.ts';
import type { SeedProblem } from './problems.ts';
import type { openStore } from './store.ts';

export function availableLanguages(problem: SeedProblem) {
  if (problem.starterProject) return [];
  const available = Object.keys(problem.starters).filter(isLanguage);
  const signature = problem.classSignature;
  if (!signature) return available;

  if (!available.includes('javascript')) available.push('javascript');
  // Older imports may have accepted integers outside the C++ int range.
  const cases = [...problem.examples, ...(problem.testCases ?? problem.hidden)];
  if (!available.includes('cpp') && cases.every((example) => fitsCppClassCase(example, signature))) available.push('cpp');
  return available;
}

export function createProblemCatalog(store: ReturnType<typeof openStore>) {
  function findProblem(id: string) {
    const seeded = findSeedProblem(id);
    if (seeded && store.isDeletedSeed(id)) return undefined;
    return store.getProblem(id);
  }

  function visibleSeeds() {
    return problems.filter(({ id }) => !store.isDeletedSeed(id));
  }

  function caseState(problem: SeedProblem): ProblemCaseState {
    return {
      examples: problem.examples,
      testCount: judgingCases(problem).length,
      caseCount: problemCaseCount(problem),
      unapprovedGeneratedCount: store.unapprovedGeneratedCount(problem.id),
    };
  }

  function progressFor(id: string, codebase: boolean): ProblemSummary['progress'] {
    const progress = store.progress(id);
    return progress === 'Unattempted' && codebase && store.codebaseAttempts(id).length ? 'In progress' : progress;
  }

  function summary(problem: SeedProblem): ProblemSummary {
    const { id, title, difficulty, topics } = problem;
    const supported = availableLanguages(problem);
    const format = problem.starterProject ? 'codebase'
      : problem.classSignature ? 'class' : problem.signature ? 'function' : 'stdio';
    return {
      id, title, difficulty, topics: normalizeTopics(topics), companies: store.companies(id), format,
      progress: progressFor(id, Boolean(problem.starterProject)),
      ...(problem.starterProject?.aiAssisted === true && { aiAssisted: true }),
      ...(supported.length < Object.keys(languages).length && { supportedLanguages: supported }),
    };
  }

  return { findProblem, visibleSeeds, caseState, summary };
}
