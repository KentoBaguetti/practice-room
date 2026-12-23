import { isProjectTestFile, PYTHON_UNITTEST } from '../codebase-domain.ts';
import type { Language } from '../domain.ts';

interface ProjectRunner {
  language: Language;
  image: string;
  timeoutMs: number;
  memoryMiB: number;
  discovery: { directory: string; pattern: string };
  isTestFile: (path: string) => boolean;
}

export const projectRunnerRegistry = {
  [PYTHON_UNITTEST]: {
    language: 'python',
    image: 'practice-room-python:0.10',
    timeoutMs: 8000,
    memoryMiB: 256,
    discovery: { directory: 'tests', pattern: 'test_*.py' },
    isTestFile: isProjectTestFile,
  },
} satisfies Record<string, ProjectRunner>;

export type ProjectTestFramework = keyof typeof projectRunnerRegistry;

export function isProjectTestFramework(value: unknown): value is ProjectTestFramework {
  return typeof value === 'string' && Object.hasOwn(projectRunnerRegistry, value);
}

export function projectJob<T extends ProjectTestFramework>(framework: T, files: { path: string; source: string }[], testId?: string) {
  const { language, discovery } = projectRunnerRegistry[framework];
  return { phase: 'project' as const, framework, language, discovery, files, testId };
}
