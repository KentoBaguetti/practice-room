import { MAX_PROBLEM_CASES } from '../domain.ts';
import type { CodebaseAttempt, Example } from '../domain.ts';
import { DatabaseSync } from 'node:sqlite';
import { prepareInterviews } from './interview-store.ts';
import { openQuestionBank, questionDirectory, relocateLegacyQuestionFiles } from './question-bank.ts';
import { convertLegacySeedCase } from './legacy-seed-cases.ts';
import { legacyQuestions } from './legacy-question-bank.ts';
import { findProblem } from './problems.ts';
import { judgingCases, problemCaseCount } from './problem-cases.ts';
import type { SeedProblem } from './problems.ts';
import type { Language, ProblemProgress, Submission, Verdict } from '../domain.ts';

function migrate(db: DatabaseSync, path: string, bank: ReturnType<typeof openQuestionBank>) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const schema = Number(db.prepare('PRAGMA user_version').get()?.user_version);
    if (schema > 10) throw new Error('This database was created by a newer version of Practice room.');
    if (path !== ':memory:') relocateLegacyQuestionFiles(path, bank);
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
    if (schema < 9) {
      bank.migrate(legacyQuestions(path, schema < 6 ? db : undefined));
      if (schema < 6) db.exec('DROP TABLE imported_problems; DROP TABLE problem_companies;');
      db.exec('PRAGMA user_version = 9');
    }
    if (schema < 10) {
      if (!db.prepare('PRAGMA table_info(interviews)').all().some((column) => column.name === 'shared_files')) {
        db.exec('ALTER TABLE interviews ADD COLUMN shared_files TEXT');
      }
      db.exec('PRAGMA user_version = 10');
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function openStore(path: string) {
  const bank = openQuestionBank(path === ':memory:' ? undefined : questionDirectory(path));
  const db = new DatabaseSync(path, { timeout: 5000 });
  try {
    db.exec('PRAGMA journal_mode = DELETE;');
    migrate(db, path, bank);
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
  const deletedSeed = db.prepare('SELECT 1 FROM deleted_seed_problems WHERE id = ?');
  const removeSeed = db.prepare('INSERT OR IGNORE INTO deleted_seed_problems (id) VALUES (?)');
  const removeDrafts = db.prepare('DELETE FROM drafts WHERE problem_id = ?');
  const removeSubmissions = db.prepare('DELETE FROM submissions WHERE problem_id = ?');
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
      bank.write({ version: 1, id: problem.id, problem, companies, createdAt: now() });
    },
    companies(id: string): string[] {
      return bank.get(id)?.companies ?? [];
    },
    setCompanies(id: string, companies: string[]) {
      const file = bank.get(id);
      if (file) bank.write({ ...file, companies }, true);
      else if (companies.length) bank.write({ version: 1, id, companies });
    },
    approveExamples(id: string) {
      const file = bank.get(id);
      if (!file) return;
      const { problem, generatedExamples } = file;
      const approveOriginal = problem?.examples.length && problem.testCases?.length === 0;
      if (!approveOriginal && !generatedExamples?.some(({ approved }) => !approved)) return;
      bank.write({
        ...file,
        ...(approveOriginal && { problem: { ...problem, testCases: problem.examples } }),
        ...(generatedExamples && { generatedExamples: generatedExamples.map((example) => ({ ...example, approved: true })) }),
      }, true);
    },
    addGeneratedExamples(id: string, examples: Example[]) {
      const file = bank.get(id);
      const problem = file?.problem ?? findProblem(id);
      if (!problem || problem.starterProject) return false;
      const generated = file?.generatedExamples ?? [];
      if (problemCaseCount(problem) + generated.length + examples.length > MAX_PROBLEM_CASES) return false;
      bank.write({
        ...(file ?? { version: 1, id, companies: [] }),
        generatedExamples: [...generated, ...examples.map(({ input, output }) => ({ input, output, approved: false }))],
      }, Boolean(file));
      return true;
    },
    unapprovedGeneratedCount(id: string) {
      return bank.get(id)?.generatedExamples?.filter(({ approved }) => !approved).length ?? 0;
    },
    getProblem(id: string): SeedProblem | undefined {
      const file = bank.get(id);
      const problem = file?.problem ?? findProblem(id);
      if (!problem || !file?.generatedExamples?.length) return problem;
      const examples = file.generatedExamples.map(({ input, output }) => convertLegacySeedCase(problem, { input, output }));
      return {
        ...problem,
        examples: [...problem.examples, ...examples],
        testCases: [...judgingCases(problem), ...examples.filter((_, i) => file.generatedExamples?.[i].approved)],
      };
    },
    isDeletedSeed(id: string) {
      return Boolean(deletedSeed.get(id));
    },
    deleteProblem(id: string, seeded: boolean) {
      const file = bank.get(id);
      let removed = false;
      db.exec('BEGIN IMMEDIATE');
      try {
        if (seeded) removeSeed.run(id);
        interviews.remove(id);
        removeDrafts.run(id);
        removeSubmissions.run(id);
        if (file) {
          bank.remove(id);
          removed = true;
        }
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        if (removed && file) bank.write(file);
        throw error;
      }
    },
    problems(): SeedProblem[] {
      return bank.all().flatMap(({ problem }) => problem ? [problem] : []);
    },
    getDraft(id: string, language: Language, converted = false): string | null {
      const row = findDraft.get(id, converted ? 'function:' + language : language);
      return row ? String(row.source) : null;
    },
    saveDraft(id: string, language: Language, source: string, converted = false) {
      saveDraft.run(id, converted ? 'function:' + language : language, source, now());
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
