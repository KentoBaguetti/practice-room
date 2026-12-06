import { existsSync, lstatSync, readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { StarterProject } from './problems.ts';
import { questionDirectory, validateStarterProject } from './question-bank.ts';

const bundledStarters = process.env.PRACTICE_ROOM_BUNDLED_STARTERS ??
  fileURLToPath(new URL('../../data/question-bank/starter-projects/', import.meta.url));

export function starterPaths(databasePath: string) {
  return [join(questionDirectory(databasePath), 'starter-projects'), bundledStarters];
}

export function visibleEntry(name: string) {
  return !name.startsWith('.') && name !== '__pycache__';
}

export function projectFiles(root: string, prefix = ''): string[] {
  return readdirSync(join(root, prefix), { withFileTypes: true }).flatMap((entry) => {
    if (!visibleEntry(entry.name)) return [];
    const path = prefix + entry.name;
    if (entry.isDirectory()) return projectFiles(root, path + '/');
    return entry.isFile() ? [path] : [];
  });
}

export function starterRoot(starterDirectories: string[], project: StarterProject, revision = project.revision) {
  validateStarterProject(project);
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(revision)) throw new Error('Invalid revision');
  for (const directory of starterDirectories) {
    if (!existsSync(directory)) continue;
    const root = join(realpathSync(directory), project.directory, revision);
    const metadata = lstatSync(root, { throwIfNoEntry: false });
    if (!metadata) continue;
    if (!metadata.isDirectory() || realpathSync(root) !== root) throw new Error('Invalid starter directory');
    return root;
  }
  throw new Error('Missing starter project revision');
}
