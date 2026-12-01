import { lstat, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';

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

export async function storageUsage(databasePath: string) {
  if (!databasePath || databasePath === ':memory:') return { databaseBytes: 0, interviewBytes: 0 };
  const [database, wal, sharedMemory, interviewBytes] = await Promise.all([
    fileBytes(databasePath), fileBytes(databasePath + '-wal'), fileBytes(databasePath + '-shm'),
    directoryBytes(join(dirname(databasePath), 'codex-interviews')),
  ]);
  return { databaseBytes: database + wal + sharedMemory, interviewBytes };
}
