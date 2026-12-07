import { linkSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export function writeTextAtomically(destination: string, source: string, replace: boolean) {
  const directory = mkdtempSync(join(dirname(destination), '.write-'));
  try {
    const file = join(directory, 'source');
    writeFileSync(file, source, { flag: 'wx' });
    if (replace) renameSync(file, destination);
    else linkSync(file, destination);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

export function recoverDeletion(action: () => void, description: string) {
  try {
    action();
  } catch (error) {
    process.emitWarning('Could not ' + description + ': ' + error);
  }
}
