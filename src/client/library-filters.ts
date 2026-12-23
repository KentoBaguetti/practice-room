import { problemDifficulties } from '../domain.ts';
import type { ProblemProgress, ProblemSummary } from '../domain.ts';
import { hasTopic, normalizeTopics, topicKey } from '../problem-topics.ts';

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

// The empty string selects all topics. Normalized topic keys cannot be whitespace.
const noTopic = ' ';

export function matchesTopic(topics: string[], topic: string) {
  return topic === noTopic ? !topics.some(name => topicKey(name)) : hasTopic(topics, topic);
}

function progressRow(topic: string, label: string) {
  const counts: Record<ProblemProgress, number> = { Solved: 0, Attempted: 0, 'In progress': 0, Unattempted: 0 };
  const ids = new Set<string>();
  const row = { topic, label, total: 0, counts };
  return {
    row,
    add({ id, progress }: ProblemSummary) {
      if (ids.has(id)) return;
      ids.add(id);
      row.total++;
      counts[progress]++;
    },
  };
}

export function topicProgress(problems: ProblemSummary[]) {
  const library = progressRow('', 'All questions');
  const groups = new Map<string, ReturnType<typeof progressRow>>();
  for (const problem of problems) {
    library.add(problem);
    const names = normalizeTopics(problem.topics);
    for (const name of names.length ? names : ['']) {
      const key = topicKey(name) || noTopic;
      // Imported tags can have the same name as a summary row.
      const label = key === 'no topic' || key === 'all questions' ? '“' + name + '”' : name;
      const group = groups.get(key) ?? progressRow(key, label || 'No topic');
      group.add(problem);
      groups.set(key, group);
    }
  }
  const topics = Array.from(groups.values(), group => group.row).sort((a, b) =>
    Number(a.topic === noTopic) - Number(b.topic === noTopic) || a.label.localeCompare(b.label));
  return { library: library.row, topics };
}

export function matchesLibraryFilters(
  problem: ProblemSummary,
  { query, family, topic, progress, difficulty, redoOnly }: LibraryFilters,
): boolean {
  if (redoOnly && !problem.redo) return false;
  if (topic && !matchesTopic(problem.topics, topic)) return false;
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
