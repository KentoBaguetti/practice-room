import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { openQuestionBank } from '../src/server/question-bank.ts';

const [target, ...extra] = process.argv.slice(2);
if (!target || extra.length) throw new Error('Usage: npm run export:questions -- <new-directory>');

const source = resolve(process.env.PRACTICE_ROOM_DATA_DIR || 'data', 'questions');
if (!existsSync(source)) throw new Error('Question directory is missing. Start Practice Room before exporting.');
const files = openQuestionBank(source).all();
const destination = resolve(target);
mkdirSync(dirname(destination), { recursive: true });
mkdirSync(destination);
try {
  const snapshot = openQuestionBank(destination);
  for (const file of files) snapshot.write(file);
} catch (error) {
  rmSync(destination, { recursive: true, force: true });
  throw error;
}
console.log('Exported ' + files.length + ' question files to ' + destination);
