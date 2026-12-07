import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import type { QuestionFile } from '../question-bank.ts';
import type { SeedProblem } from '../problems.ts';

export function legacyQuestions(databasePath: string, embedded?: DatabaseSync): QuestionFile[] {
  const records = new Map<string, QuestionFile>();

  function read(db: DatabaseSync) {
    for (const { id, definition } of db.prepare('SELECT id, definition FROM imported_problems ORDER BY rowid').all()) {
      const key = String(id);
      const problem = JSON.parse(String(definition)) as SeedProblem;
      const saved = records.get(key);
      if (saved?.problem && !isDeepStrictEqual(saved.problem, problem)) {
        throw new Error('Legacy question banks disagree on question ' + key + '.');
      }
      records.set(key, { version: 1, id: key, problem, companies: saved?.companies ?? [] });
    }
    for (const { problem_id, companies } of db.prepare('SELECT problem_id, companies FROM problem_companies').all()) {
      const id = String(problem_id);
      const names = JSON.parse(String(companies)) as string[];
      const saved = records.get(id);
      if (saved?.companies.length && !isDeepStrictEqual(saved.companies, names)) {
        throw new Error('Legacy question banks disagree on companies for ' + id + '.');
      }
      records.set(id, { version: 1, id, problem: saved?.problem, companies: names });
    }
  }

  const path = join(dirname(databasePath), 'questions.sqlite');
  if (databasePath !== ':memory:' && existsSync(path)) {
    const bank = new DatabaseSync(path, { readOnly: true, timeout: 5000 });
    try {
      bank.exec('BEGIN');
      const id = bank.prepare('PRAGMA application_id').get()?.application_id;
      const version = bank.prepare('PRAGMA user_version').get()?.user_version;
      if (id !== 0x50525142 || version !== 1) throw new Error('Expected a Practice Room question bank at ' + path);
      read(bank);
    } finally {
      bank.close();
    }
  }
  if (embedded) read(embedded);
  return [...records.values()];
}
