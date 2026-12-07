import { projectJob } from './project-runners.ts';
import type { ProjectTestFramework } from './project-runners.ts';
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PYTHON_UNITTEST, isStarterRevision, MAX_CODEBASE_FILE_BYTES, MAX_CODEBASE_PROJECT_BYTES } from '../codebase-domain.ts';
import type { StarterProject } from './problems.ts';
import { InvalidImport } from './validation.ts';
import { isRelativeProjectPath, questionDirectory, validateStarterProject } from './question-bank.ts';

const bundledStarters = process.env.PRACTICE_ROOM_BUNDLED_STARTERS ??
  fileURLToPath(new URL('../../data/question-bank/starter-projects/', import.meta.url));

export const MANAGED_BUNDLE_PREFIX = 'bundle-';

export function isManagedBundleDirectory(name: string) {
  return name.toLowerCase().startsWith(MANAGED_BUNDLE_PREFIX)
    && /^[a-z0-9]{6}$/i.test(name.slice(MANAGED_BUNDLE_PREFIX.length));
}

export function starterPaths(databasePath: string) {
  return [join(questionDirectory(databasePath), 'starter-projects'), bundledStarters];
}

export function codebaseAttemptsDirectory(databasePath: string) {
  return databasePath && databasePath !== ':memory:' ? resolve(dirname(databasePath), 'codebase-attempts') : null;
}

export function visibleEntry(name: string) {
  return !name.startsWith('.') && name !== '__pycache__';
}

export function isPortableStarterPath(path: string) {
  return Buffer.byteLength(path) <= 512 && isRelativeProjectPath(path) && !/[<>"|?*\uD800-\uDFFF]/u.test(path) &&
    path.split('/').every((part) => visibleEntry(part) && Buffer.byteLength(part) <= 255 &&
      !/[. ]$/.test(part) && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part));
}

export function isStarterText(source: string) {
  return !/[\u0000\uD800-\uDFFF]/u.test(source);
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
  if (!isStarterRevision(revision)) throw new Error('Invalid revision');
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

export const MAX_STARTER_FILES = 1000;

export function starterFitsProjectLimit(files: { path: string; source: string }[], framework: ProjectTestFramework = PYTHON_UNITTEST) {
  const snapshot = projectJob(framework, files);
  return Buffer.byteLength(JSON.stringify(snapshot)) <= MAX_CODEBASE_PROJECT_BYTES;
}

export function readStarterFiles(root: string) {
  const paths = projectFiles(root).sort();
  if (paths.length > MAX_STARTER_FILES) throw new InvalidImport('Use up to ' + MAX_STARTER_FILES + ' starter files.');
  const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  let size = 0;
  return paths.map((path) => {
    if (!isPortableStarterPath(path)) {
      throw new InvalidImport('Starter files must use portable relative paths.');
    }
    const file = join(root, path);
    const metadata = lstatSync(file, { throwIfNoEntry: false });
    if (!metadata?.isFile() || realpathSync(file) !== file) {
      throw new InvalidImport('The starter changed while being read. Try again.');
    }
    if (metadata.size > MAX_CODEBASE_FILE_BYTES || size + metadata.size > MAX_CODEBASE_PROJECT_BYTES) {
      throw new InvalidImport('Keep starter files under 64 KiB each and the starter project under 1 MiB.');
    }
    const bytes = readFileSync(file);
    size += bytes.length;
    if (bytes.length > MAX_CODEBASE_FILE_BYTES || size > MAX_CODEBASE_PROJECT_BYTES) {
      throw new InvalidImport('Keep starter files under 64 KiB each and the starter project under 1 MiB.');
    }
    let source: string;
    try {
      source = utf8.decode(bytes);
    } catch {
      throw new InvalidImport('Starter files must contain UTF-8 text.');
    }
    if (!isStarterText(source)) throw new InvalidImport('Starter files must contain UTF-8 text without NUL bytes.');
    return { path, source };
  });
}
