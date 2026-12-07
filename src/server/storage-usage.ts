import { lstat, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { questionDirectory } from './question-bank.ts';
import { codebaseAttemptsDirectory } from './starter-projects.ts';

async function ifPresent<T>(operation: () => Promise<T>): Promise<T | undefined> {
  try {
    return await operation();
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return undefined;
    throw error;
  }
}

async function fileBytes(path: string): Promise<number> {
  const stats = await ifPresent(() => lstat(path));
  return stats?.isFile() ? stats.size : 0;
}

async function directoryBytes(path: string): Promise<number> {
  const stats = await ifPresent(() => lstat(path));
  if (!stats?.isDirectory()) return 0;
  const entries = await ifPresent(() => readdir(path, { withFileTypes: true }));
  let bytes = 0;
  for (const entry of entries ?? []) {
    const child = join(path, entry.name);
    if (entry.isDirectory()) bytes += await directoryBytes(child);
    else if (entry.isFile()) bytes += await fileBytes(child);
  }
  return bytes;
}

async function sqliteBytes(path: string) {
  const files = await Promise.all(['', '-wal', '-shm', '-journal'].map((suffix) => fileBytes(path + suffix)));
  return files.reduce((total, bytes) => total + bytes, 0);
}

export async function storageUsage(databasePath: string) {
  const attempts = codebaseAttemptsDirectory(databasePath);
  if (!attempts) return { databaseBytes: 0, questionBytes: 0, interviewBytes: 0, codebaseAttemptBytes: 0 };
  const [databaseBytes, questionBytes, interviewBytes, codebaseAttemptBytes] = await Promise.all([
    sqliteBytes(databasePath), directoryBytes(questionDirectory(databasePath)),
    directoryBytes(join(dirname(databasePath), 'codex-interviews')),
    directoryBytes(attempts),
  ]);
  return { databaseBytes, questionBytes, interviewBytes, codebaseAttemptBytes };
}
