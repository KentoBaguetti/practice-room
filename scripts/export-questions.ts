import { linkSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { assertQuestionBank, questionBankPath } from '../src/server/question-bank.ts';

const [target, ...extra] = process.argv.slice(2);
if (!target || extra.length) throw new Error('Usage: npm run export:questions -- <destination.sqlite>');

const source = questionBankPath(resolve(process.env.PRACTICE_ROOM_DATA_DIR || 'data', 'practice.sqlite'));
const destination = resolve(target);
const database = new DatabaseSync(source, { readOnly: true, timeout: 5000 });
try {
  assertQuestionBank(database, 'main');
  mkdirSync(dirname(destination), { recursive: true });
  const directory = mkdtempSync(join(dirname(destination), '.practice-questions-'));
  try {
    const snapshot = join(directory, 'questions.sqlite');
    database.prepare('VACUUM INTO ?').run(snapshot);
    // A hard link publishes the complete snapshot without replacing an existing file.
    linkSync(snapshot, destination);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
  console.log('Question bank exported to ' + destination);
} finally {
  database.close();
}
