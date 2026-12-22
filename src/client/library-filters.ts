import { problemDifficulties } from '../domain.ts';
import type { ProblemSummary } from '../domain.ts';
import { hasTopic } from '../problem-topics.ts';

export const questionFamilies = {
  algorithms: 'Data Structures & Algorithms',
  class: 'Class Design',
  codebase: 'All codebase questions',
  'ai-assisted': 'AI-Assisted Codebase',
} as const;

export const formatLabels = { stdio: 'Standard input and output', function: 'Function signature', class: 'Class design', codebase: 'Codebase' } as const;

export type QuestionFamily = keyof typeof questionFamilies;

export interface LibraryFilters {
  query: string;
  family: QuestionFamily | '';
  topic: string;
  progress: string;
  difficulty: string;
  redoOnly: boolean;
}

export const emptyFilters: LibraryFilters = { query: '', family: '', topic: '', progress: '', difficulty: '', redoOnly: false };

export function matchesLibraryFilters(
  problem: ProblemSummary,
  { query, family, topic, progress, difficulty, redoOnly }: LibraryFilters,
): boolean {
  if (redoOnly && !problem.redo) return false;
  if (topic && !hasTopic(problem.topics, topic)) return false;
  if (progress && problem.progress !== progress) return false;
  if (difficulty && problem.difficulty !== difficulty) return false;

  const search = query.trim().normalize('NFC').toLowerCase();
  if (search && !hasTopic(problem.topics, search)) {
    const text = [problem.title, ...problem.topics, ...problem.companies].join(' ').normalize('NFC').toLowerCase();
    if (!search.split(/\s+/).every((word) => text.includes(word))) return false;
  }

  switch (family) {
    case 'algorithms':
      return problem.format === 'function' || problem.format === 'stdio';
    case 'class':
    case 'codebase':
      return problem.format === family;
    case 'ai-assisted':
      return problem.format === 'codebase' && problem.aiAssisted === true;
    case '':
      return true;
  }
}

// Break ties in the order the user sees, without reordering the library.
export function quickPractice(problems: ProblemSummary[]) {
  return problems.filter((problem) => problem.progress !== 'Solved').sort((a, b) =>
    Number(b.progress === 'Unattempted') - Number(a.progress === 'Unattempted')
    || problemDifficulties.indexOf(a.difficulty) - problemDifficulties.indexOf(b.difficulty),
  )[0];
}

export function mostRecentPractice(problems: ProblemSummary[]) {
  return problems.reduce<ProblemSummary | undefined>((latest, problem) => {
    if (!problem.resume || problem.progress === 'Solved') return latest;
    return !latest?.resume || problem.resume.updatedAt > latest.resume.updatedAt ? problem : latest;
  }, undefined);
}
