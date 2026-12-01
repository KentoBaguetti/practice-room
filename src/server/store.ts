import type { CodebaseAttempt } from '../domain.ts';
import { DatabaseSync } from 'node:sqlite';
import { prepareInterviews } from './interview-store.ts';
import { migrateQuestionBank, questionBankPath, validateStarterProject } from './question-bank.ts';
import type { SeedProblem } from './problems.ts';
import type { Language, ProblemProgress, Submission, Verdict } from '../domain.ts';

function migrate(db: DatabaseSync) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const schema = Number(db.prepare('PRAGMA user_version').get()?.user_version);
    if (schema > 8) throw new Error('This database was created by a newer version of Practice room.');
    if (schema === 0) {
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
        PRAGMA user_version = 1;
      `);
    }
    if (schema < 2) {
      db.exec(`
        CREATE TABLE imported_problems (
          id TEXT PRIMARY KEY,
          definition TEXT NOT NULL
        );
        PRAGMA user_version = 2;
      `);
    }
    if (schema < 3) {
      db.exec(`
        CREATE TABLE deleted_seed_problems (id TEXT PRIMARY KEY);
        PRAGMA user_version = 3;
      `);
    }
    if (schema < 4) {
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
        PRAGMA user_version = 4;
      `);
    }
    if (schema < 5) {
      db.exec(`
        CREATE TABLE problem_companies (
          problem_id TEXT PRIMARY KEY,
          companies TEXT NOT NULL
        );
        PRAGMA user_version = 5;
      `);
    }
    migrateQuestionBank(db, schema);
    if (schema < 7) {
      db.exec(`
        CREATE TABLE codebase_attempts (
          id TEXT PRIMARY KEY,
          problem_id TEXT NOT NULL,
          revision TEXT NOT NULL,
          entry_file TEXT
        );
        CREATE INDEX codebase_attempts_by_problem ON codebase_attempts(problem_id);
        PRAGMA user_version = 7;
      `);
    }
    if (schema < 8) {
      db.exec(`
        ALTER TABLE interviews ADD COLUMN attempt_id TEXT NOT NULL DEFAULT '';
        DROP INDEX interviews_by_problem;
        CREATE INDEX interviews_by_scope ON interviews(problem_id, attempt_id, id DESC);
        PRAGMA user_version = 8;
      `);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function openStore(path: string) {
  const db = new DatabaseSync(path, { timeout: 5000 });
  try {
    db.prepare('ATTACH DATABASE ? AS question_bank').run(questionBankPath(path));
    // Rollback journals make import, migration, and deletion atomic across attached files.
    db.exec('PRAGMA main.journal_mode = DELETE; PRAGMA question_bank.journal_mode = DELETE;');
    migrate(db);
  } catch (error) {
    db.close();
    throw error;
  }

  const interviews = prepareInterviews(db);
  const listCodebaseAttempts = db.prepare(`
    SELECT id, revision, entry_file AS entryFile FROM codebase_attempts WHERE problem_id = ? ORDER BY rowid DESC
  `);
  const insertCodebaseAttempt = db.prepare(
    'INSERT INTO codebase_attempts (id, problem_id, revision, entry_file) VALUES (?, ?, ?, ?)',
  );
  const now = () => new Date().toISOString();
  const submissionFields = 'id, language, status, passed, total, created_at AS createdAt, duration_ms AS durationMs';
  const addProblem = db.prepare('INSERT INTO question_bank.imported_problems (id, definition) VALUES (?, ?)');
  const findCompanies = db.prepare('SELECT companies FROM question_bank.problem_companies WHERE problem_id = ?');
  const saveCompanies = db.prepare(`
    INSERT INTO question_bank.problem_companies (problem_id, companies) VALUES (?, ?)
    ON CONFLICT(problem_id) DO UPDATE SET companies = excluded.companies
  `);
  const removeCompanies = db.prepare('DELETE FROM question_bank.problem_companies WHERE problem_id = ?');
  const approveExamples = db.prepare(`
    UPDATE question_bank.imported_problems
    SET definition = json_set(definition, '$.testCases', json_extract(definition, '$.examples'))
    WHERE id = ? AND json_array_length(definition, '$.examples') > 0
      AND json_array_length(definition, '$.testCases') = 0
  `);
  const getProblem = db.prepare('SELECT definition FROM question_bank.imported_problems WHERE id = ?');
  const deletedSeed = db.prepare('SELECT 1 FROM deleted_seed_problems WHERE id = ?');
  const removeSeed = db.prepare('INSERT OR IGNORE INTO deleted_seed_problems (id) VALUES (?)');
  const removeImport = db.prepare('DELETE FROM question_bank.imported_problems WHERE id = ?');
  const removeDrafts = db.prepare('DELETE FROM drafts WHERE problem_id = ?');
  const removeSubmissions = db.prepare('DELETE FROM submissions WHERE problem_id = ?');
  const countProblems = db.prepare('SELECT count(*) AS total FROM question_bank.imported_problems');
  const listProblems = db.prepare('SELECT definition FROM question_bank.imported_problems ORDER BY rowid DESC');
  const findDraft = db.prepare('SELECT source FROM drafts WHERE problem_id = ? AND language = ?');
  const hasDraft = db.prepare('SELECT 1 FROM drafts WHERE problem_id = ? LIMIT 1');
  const saveDraft = db.prepare(`
    INSERT INTO drafts (problem_id, language, source, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(problem_id, language) DO UPDATE SET source = excluded.source, updated_at = excluded.updated_at
  `);
  const listSubmissions = db.prepare(`
    SELECT ${submissionFields}
    FROM submissions WHERE problem_id = ? AND language = ? ORDER BY id DESC LIMIT 25
  `);
  const insertSubmission = db.prepare(`
    INSERT INTO submissions (problem_id, language, source, status, total, created_at)
    VALUES (?, ?, ?, 'running', ?, ?) RETURNING ${submissionFields}
  `);
  const finishSubmission = db.prepare(`
    UPDATE submissions SET status = ?, passed = ?, duration_ms = ?
    WHERE id = ? AND status = 'running'
    RETURNING ${submissionFields}
  `);
  const accepted = db.prepare("SELECT 1 FROM submissions WHERE problem_id = ? AND status = 'accepted' LIMIT 1");
  const attempted = db.prepare("SELECT 1 FROM submissions WHERE problem_id = ? AND status IN ('wrong_answer', 'compile_error', 'runtime_error', 'timeout', 'output_limit') LIMIT 1");

  return {
    interviews,
    codebaseAttempts(problemId: string) {
      return listCodebaseAttempts.all(problemId) as unknown as CodebaseAttempt[];
    },
    addCodebaseAttempt(problemId: string, { id, revision, entryFile }: CodebaseAttempt) {
      insertCodebaseAttempt.run(id, problemId, revision, entryFile);
    },
    addProblem(problem: SeedProblem, companies: string[] = []) {
      if (problem.starterProject) validateStarterProject(problem.starterProject);
      db.exec('BEGIN IMMEDIATE');
      try {
        addProblem.run(problem.id, JSON.stringify(problem));
        if (companies.length) saveCompanies.run(problem.id, JSON.stringify(companies));
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    companies(id: string): string[] {
      const row = findCompanies.get(id);
      return row ? JSON.parse(String(row.companies)) as string[] : [];
    },
    setCompanies(id: string, companies: string[]) {
      if (companies.length) saveCompanies.run(id, JSON.stringify(companies));
      else removeCompanies.run(id);
    },
    approveExamples(id: string) {
      approveExamples.run(id);
    },
    getProblem(id: string): SeedProblem | undefined {
      const row = getProblem.get(id);
      return row && JSON.parse(String(row.definition)) as SeedProblem;
    },
    isDeletedSeed(id: string) {
      return Boolean(deletedSeed.get(id));
    },
    deleteProblem(id: string, seeded: boolean) {
      db.exec('BEGIN IMMEDIATE');
      try {
        if (seeded) removeSeed.run(id);
        else removeImport.run(id);
        interviews.remove(id);
        removeCompanies.run(id);
        removeDrafts.run(id);
        removeSubmissions.run(id);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    problemCount() { return Number(countProblems.get()?.total ?? 0); },
    problems(): SeedProblem[] {
      return listProblems.all().map((row) => JSON.parse(String(row.definition)) as SeedProblem);
    },
    getDraft(id: string, language: Language): string | null {
      const row = findDraft.get(id, language);
      return row ? String(row.source) : null;
    },
    saveDraft(id: string, language: Language, source: string) {
      saveDraft.run(id, language, source, now());
    },
    progress(id: string): ProblemProgress {
      if (accepted.get(id)) return 'Solved';
      if (attempted.get(id)) return 'Attempted';
      if (hasDraft.get(id)) return 'In progress';
      return 'Unattempted';
    },
    submissions(id: string, language: Language): Submission[] {
      return listSubmissions.all(id, language) as unknown as Submission[];
    },
    begin(id: string, language: Language, source: string, total: number): Submission {
      return insertSubmission.get(id, language, source, total, now()) as unknown as Submission;
    },
    finish(id: number, status: Exclude<Verdict, 'running' | 'interrupted'>, passed: number, durationMs: number): Submission {
      const row = finishSubmission.get(status, passed, durationMs, id);
      if (!row) throw new Error('Submission is no longer running');
      return row as unknown as Submission;
    },
    interruptPending() {
      db.exec("UPDATE submissions SET status = 'interrupted' WHERE status = 'running'");
    },
    close() { db.close(); },
  };
}
