import type { DatabaseSync } from 'node:sqlite';
import { relocateLegacyQuestionFiles } from './question-bank.ts';
import type { openQuestionBank } from './question-bank.ts';
import { legacyQuestions } from './legacy/legacy-question-bank.ts';

type Migration = (db: DatabaseSync, path: string, bank: ReturnType<typeof openQuestionBank>, originalVersion: number) => void;

function createPracticeTables(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS drafts (
      problem_id TEXT NOT NULL,
      language TEXT NOT NULL,
      source TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (problem_id, language)
    );
    CREATE TABLE IF NOT EXISTS submissions (
      id INTEGER PRIMARY KEY,
      problem_id TEXT NOT NULL,
      language TEXT NOT NULL DEFAULT 'python',
      source TEXT NOT NULL,
      status TEXT NOT NULL,
      passed INTEGER NOT NULL DEFAULT 0,
      total INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      duration_ms INTEGER
    );
  `);

  if (!db.prepare('PRAGMA table_info(drafts)').all().some((column) => column.name === 'language')) {
    db.exec(`
      ALTER TABLE drafts RENAME TO legacy_drafts;
      CREATE TABLE drafts (
        problem_id TEXT NOT NULL,
        language TEXT NOT NULL,
        source TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (problem_id, language)
      );
      INSERT INTO drafts (problem_id, language, source, updated_at)
        SELECT problem_id, 'python', source, updated_at FROM legacy_drafts;
      DROP TABLE legacy_drafts;
    `);
  }

  if (!db.prepare('PRAGMA table_info(submissions)').all().some((column) => column.name === 'language')) {
    db.exec("ALTER TABLE submissions ADD COLUMN language TEXT NOT NULL DEFAULT 'python'");
  }

  db.exec(`
    CREATE INDEX IF NOT EXISTS submissions_by_language ON submissions(problem_id, language, id DESC);
  `);
}

function createImportedProblems(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE imported_problems (
      id TEXT PRIMARY KEY,
      definition TEXT NOT NULL
    );
  `);
}

function createDeletedSeeds(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE deleted_seed_problems (id TEXT PRIMARY KEY);
  `);
}

function createInterviews(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE interviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      problem_id TEXT NOT NULL,
      model TEXT,
      codex_session_id TEXT UNIQUE
    );
    CREATE INDEX interviews_by_problem ON interviews(problem_id, id DESC);
    CREATE TABLE interview_messages (
      id INTEGER PRIMARY KEY,
      interview_id INTEGER NOT NULL REFERENCES interviews(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK (role IN ('candidate', 'interviewer')),
      text TEXT NOT NULL,
      shared_code INTEGER NOT NULL
    );
    CREATE INDEX interview_messages_by_interview ON interview_messages(interview_id, id);
  `);
}

function createCompanyTags(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE problem_companies (
      problem_id TEXT PRIMARY KEY,
      companies TEXT NOT NULL
    );
  `);
}

function createCodebaseAttempts(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE codebase_attempts (
      id TEXT PRIMARY KEY,
      problem_id TEXT NOT NULL,
      revision TEXT NOT NULL,
      entry_file TEXT
    );
    CREATE INDEX codebase_attempts_by_problem ON codebase_attempts(problem_id);
  `);
}

function scopeInterviews(db: DatabaseSync) {
  db.exec(`
    ALTER TABLE interviews ADD COLUMN attempt_id TEXT NOT NULL DEFAULT '';
    DROP INDEX interviews_by_problem;
    CREATE INDEX interviews_by_scope ON interviews(problem_id, attempt_id, id DESC);
  `);
}

function migrateQuestionBank(db: DatabaseSync, path: string, bank: ReturnType<typeof openQuestionBank>, originalVersion: number) {
  bank.migrate(legacyQuestions(path, originalVersion < 6 ? db : undefined));
  if (originalVersion < 6) db.exec('DROP TABLE imported_problems; DROP TABLE problem_companies;');
}

function trackSharedFiles(db: DatabaseSync) {
  if (!db.prepare('PRAGMA table_info(interviews)').all().some((column) => column.name === 'shared_files')) {
    db.exec('ALTER TABLE interviews ADD COLUMN shared_files TEXT');
  }
}

function removeOrphanedMessages(db: DatabaseSync) {
  db.exec(`
    DELETE FROM interview_messages
    WHERE NOT EXISTS (SELECT 1 FROM interviews WHERE id = interview_messages.interview_id);
  `);
}

function createCodebaseTestRuns(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE codebase_test_runs (
      id INTEGER PRIMARY KEY,
      attempt_id TEXT NOT NULL REFERENCES codebase_attempts(id) ON DELETE CASCADE,
      test_id TEXT,
      verdict TEXT NOT NULL CHECK (verdict IN ('passed', 'failed', 'incomplete')),
      created_at TEXT NOT NULL,
      result TEXT NOT NULL
    );
    CREATE INDEX codebase_test_runs_by_attempt ON codebase_test_runs(attempt_id, id DESC);
  `);
}

function trackPracticeActivity(db: DatabaseSync) {
  // Keep just the most recent target per question. Creating an attempt does
  // not prove the starter was edited, so only backfill timestamped activity.
  db.exec(`
    CREATE TABLE practice_activity (
      problem_id TEXT PRIMARY KEY,
      language TEXT,
      attempt_id TEXT REFERENCES codebase_attempts(id) ON DELETE CASCADE,
      updated_at TEXT NOT NULL,
      CHECK ((language IS NULL) <> (attempt_id IS NULL))
    );
    INSERT OR IGNORE INTO practice_activity (problem_id, language, attempt_id, updated_at)
      SELECT problem_id, replace(language, 'function:', ''), NULL, updated_at FROM drafts
      UNION ALL
      SELECT problem_id, language, NULL, created_at FROM submissions
        WHERE status IN ('wrong_answer', 'compile_error', 'runtime_error', 'timeout', 'output_limit')
      UNION ALL
      SELECT attempts.problem_id, NULL, runs.attempt_id, runs.created_at
        FROM codebase_test_runs runs JOIN codebase_attempts attempts ON attempts.id = runs.attempt_id
        WHERE runs.verdict <> 'incomplete'
      ORDER BY updated_at DESC;
  `);
}

function createRedos(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS redo_queue (
      problem_id TEXT PRIMARY KEY,
      target TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS previous_drafts (
      id INTEGER PRIMARY KEY,
      problem_id TEXT NOT NULL,
      language TEXT NOT NULL,
      source TEXT NOT NULL,
      saved_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS previous_drafts_by_language ON previous_drafts(problem_id, language, id DESC);
  `);
}

function createCodebaseSubmissions(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE codebase_submissions (
      id INTEGER PRIMARY KEY,
      attempt_id TEXT NOT NULL REFERENCES codebase_attempts(id) ON DELETE CASCADE,
      verdict TEXT NOT NULL CHECK (verdict IN ('passed', 'failed', 'timeout', 'output_limit', 'incomplete')),
      created_at TEXT NOT NULL
    );
    CREATE INDEX codebase_submissions_by_attempt ON codebase_submissions(attempt_id, id DESC);
  `);
}

const migrations: ReadonlyArray<readonly [number, Migration]> = [
  [1, createPracticeTables],
  [2, createImportedProblems],
  [3, createDeletedSeeds],
  [4, createInterviews],
  [5, createCompanyTags],
  [7, createCodebaseAttempts],
  [8, scopeInterviews],
  [9, migrateQuestionBank],
  [10, trackSharedFiles],
  [11, removeOrphanedMessages],
  [12, createCodebaseTestRuns],
  [13, trackPracticeActivity],
  [14, createRedos],
  [15, createCodebaseSubmissions],
];

export function migrate(db: DatabaseSync, path: string, bank: ReturnType<typeof openQuestionBank>) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const originalVersion = Number(db.prepare('PRAGMA user_version').get()?.user_version);
    if (originalVersion > migrations.at(-1)![0]) throw new Error('This database was created by a newer version of Practice room.');
    if (path !== ':memory:') relocateLegacyQuestionFiles(path, bank);
    for (const [version, run] of migrations) {
      if (version <= originalVersion) continue;
      run(db, path, bank, originalVersion);
      db.exec('PRAGMA user_version = ' + version);
    }
    db.exec('COMMIT');
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}
