import type { ProblemSummary } from '../domain.ts';
import { hasTopic } from '../problem-topics.ts';

export const questionFamilies = {
  algorithms: 'Data Structures & Algorithms',
  class: 'Class Design',
  codebase: 'All codebase questions',
  'ai-assisted': 'AI-Assisted Codebase',
} as const;

export type QuestionFamily = keyof typeof questionFamilies;

interface LibraryFilters {
  family: QuestionFamily | '';
  topic: string;
  progress: string;
}

export function matchesLibraryFilters(
  problem: Pick<ProblemSummary, 'format' | 'aiAssisted' | 'topics' | 'progress'>,
  { family, topic, progress }: LibraryFilters,
): boolean {
  if (topic && !hasTopic(problem.topics, topic)) return false;
  if (progress && problem.progress !== progress) return false;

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
