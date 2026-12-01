import { dirname, join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { StarterProject } from './problems.ts';

export function isRelativeProjectPath(path: string) {
  return !/[\\:\x00-\x1f\x7f]/.test(path)
    && path.split('/').every((segment) => segment.trim() && segment !== '.' && segment !== '..');
}

export function validateStarterProject({ directory, revision, entryFile }: StarterProject) {
  if (!isRelativeProjectPath(directory)) {
    throw new Error('Starter project directory must be a relative path under starter-projects/.');
  }
  if (!revision.trim()) {
    throw new Error('Starter project revision is required.');
  }
  if (entryFile !== undefined && !isRelativeProjectPath(entryFile)) {
    throw new Error('Starter project entry file must be relative to the project directory.');
  }
}

// Four-byte SQLite application identifier for a shareable question bank.
const QUESTION_BANK_ID = 0x50525142;

export function questionBankPath(databasePath: string) {
  return databasePath && databasePath !== ':memory:'
    ? join(dirname(databasePath), 'questions.sqlite')
    : ':memory:';
}

export function assertQuestionBank(db: DatabaseSync, schema: 'main' | 'question_bank') {
  const id = db.prepare('PRAGMA ' + schema + '.application_id').get()?.application_id;
  const version = db.prepare('PRAGMA ' + schema + '.user_version').get()?.user_version;
  const contents = db.prepare(`
    SELECT name FROM ${schema}.sqlite_schema
    WHERE type IN ('table', 'view', 'trigger') AND name NOT GLOB 'sqlite_*'
    ORDER BY name
  `).all().map(({ name }) => name).join(',');
  if (id !== QUESTION_BANK_ID || version !== 1 || contents !== 'imported_problems,problem_companies') {
    throw new Error('Expected a Practice Room question bank.');
  }
}

export function migrateQuestionBank(db: DatabaseSync, previousVersion: number) {
  const version = db.prepare('PRAGMA question_bank.user_version').get()?.user_version;
  if (version === 0) {
    const contents = db.prepare('SELECT name FROM question_bank.sqlite_schema LIMIT 1').get();
    if (contents) throw new Error('questions.sqlite is not an empty database or a Practice Room question bank.');
    db.exec(`
      CREATE TABLE question_bank.imported_problems (id TEXT PRIMARY KEY, definition TEXT NOT NULL);
      CREATE TABLE question_bank.problem_companies (problem_id TEXT PRIMARY KEY, companies TEXT NOT NULL);
      PRAGMA question_bank.application_id = ${QUESTION_BANK_ID};
      PRAGMA question_bank.user_version = 1;
    `);
  } else {
    assertQuestionBank(db, 'question_bank');
  }
  if (previousVersion >= 6) return;

  const conflict = db.prepare(`
    SELECT previous.id
    FROM main.imported_problems AS previous
    JOIN question_bank.imported_problems AS saved USING (id)
    WHERE previous.definition <> saved.definition
    UNION ALL
    SELECT previous.problem_id
    FROM main.problem_companies AS previous
    JOIN question_bank.problem_companies AS saved USING (problem_id)
    WHERE previous.companies <> saved.companies
    LIMIT 1
  `).get();
  if (conflict) throw new Error('The question bank and existing Practice Room data contain conflicting records.');

  db.exec(`
    INSERT INTO question_bank.imported_problems (id, definition)
      SELECT id, definition FROM main.imported_problems WHERE true ORDER BY rowid
      ON CONFLICT (id) DO NOTHING;
    INSERT INTO question_bank.problem_companies (problem_id, companies)
      SELECT problem_id, companies FROM main.problem_companies WHERE true
      ON CONFLICT (problem_id) DO NOTHING;
    DROP TABLE main.imported_problems;
    DROP TABLE main.problem_companies;
    PRAGMA main.user_version = 6;
  `);
}
