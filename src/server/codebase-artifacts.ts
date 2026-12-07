import { lstatSync, mkdtempSync, realpathSync, renameSync, rmSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';
import type { CodebaseAttempt } from '../domain.ts';
import type { SeedProblem } from './problems.ts';
import { codebaseAttemptsDirectory, isManagedBundleDirectory, starterPaths } from './starter-projects.ts';
import { recoverDeletion } from './fs-utils.ts';

function stageCodebaseArtifact(parent: string, name: string) {
  if (!lstatSync(parent, { throwIfNoEntry: false })?.isDirectory()) return;
  const root = realpathSync(parent);
  const original = join(root, name);
  if (!lstatSync(original, { throwIfNoEntry: false })?.isDirectory() || realpathSync(original) !== original) return;

  const staging = mkdtempSync(join(root, '.delete-'));
  const destination = join(staging, 'project');
  try {
    renameSync(original, destination);
  } catch (error) {
    recoverDeletion(() => rmdirSync(staging), 'remove the empty staging directory ' + staging);
    throw error;
  }
  return {
    restore() {
      renameSync(destination, original);
      rmdirSync(staging);
    },
    discard() {
      recoverDeletion(() => rmSync(staging, { recursive: true, force: true, maxRetries: 2 }),
        'remove a staged codebase artifact at ' + staging);
    },
  };
}

export function prepareCodebaseDeletion(path: string, id: string, bundle: string | undefined, listProblems: () => SeedProblem[]) {
  const staged: NonNullable<ReturnType<typeof stageCodebaseArtifact>>[] = [];
  function stage(parent: string, name: string) {
    const artifact = stageCodebaseArtifact(parent, name);
    if (artifact) staged.push(artifact);
  }

  return {
    stage(attempts: CodebaseAttempt[]) {
      const attemptsDirectory = codebaseAttemptsDirectory(path);
      if (attemptsDirectory) {
        for (const { id: attemptId } of attempts) {
          if (typeof attemptId === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(attemptId)) {
            stage(attemptsDirectory, attemptId);
          }
        }
        if (bundle && isManagedBundleDirectory(bundle)) {
          const directory = bundle.toLowerCase();
          const referenced = listProblems().some((problem) => problem.id !== id &&
            problem.starterProject?.directory.split('/')[0].toLowerCase() === directory);
          if (!referenced) stage(starterPaths(path)[0], bundle);
        }
      }
    },
    restore() {
      for (const artifact of staged.reverse()) recoverDeletion(() => artifact.restore(), 'restore a codebase artifact for ' + id);
    },
    discard() {
      for (const artifact of staged) artifact.discard();
    },
  };
}
