import { DatabaseSync } from 'node:sqlite';
import type { ProblemProgress, Submission, Verdict } from '../domain.ts';

export function openStore(path: string) {
  const db = new DatabaseSync(path, { timeout: 5000 });
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS drafts (
      problem_id TEXT PRIMARY KEY,
      source TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS submissions (
      id INTEGER PRIMARY KEY,
      problem_id TEXT NOT NULL,
      source TEXT NOT NULL,
      status TEXT NOT NULL,
      passed INTEGER NOT NULL DEFAULT 0,
      total INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      duration_ms INTEGER
    );
    CREATE INDEX IF NOT EXISTS submissions_by_problem ON submissions(problem_id, id DESC);
  `);

  const now = () => new Date().toISOString();
  const findDraft = db.prepare('SELECT source FROM drafts WHERE problem_id = ?');
  const saveDraft = db.prepare(`
    INSERT INTO drafts (problem_id, source, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(problem_id) DO UPDATE SET source = excluded.source, updated_at = excluded.updated_at
  `);
  const listSubmissions = db.prepare(`
    SELECT id, status, passed, total, created_at AS createdAt, duration_ms AS durationMs
    FROM submissions WHERE problem_id = ? ORDER BY id DESC LIMIT 25
  `);
  const insertSubmission = db.prepare(`
    INSERT INTO submissions (problem_id, source, status, total, created_at)
    VALUES (?, ?, 'running', ?, ?) RETURNING id, status, passed, total, created_at AS createdAt, duration_ms AS durationMs
  `);
  const finishSubmission = db.prepare(`
    UPDATE submissions SET status = ?, passed = ?, duration_ms = ?
    WHERE id = ? AND status = 'running'
    RETURNING id, status, passed, total, created_at AS createdAt, duration_ms AS durationMs
  `);
  const accepted = db.prepare("SELECT 1 FROM submissions WHERE problem_id = ? AND status = 'accepted' LIMIT 1");
  const attempted = db.prepare("SELECT 1 FROM submissions WHERE problem_id = ? AND status IN ('wrong_answer', 'runtime_error', 'timeout', 'output_limit') LIMIT 1");

  return {
    getDraft(id: string): string | null {
      const row = findDraft.get(id);
      return row ? String(row.source) : null;
    },
    saveDraft(id: string, source: string) {
      saveDraft.run(id, source, now());
    },
    progress(id: string): ProblemProgress {
      if (accepted.get(id)) return 'Solved';
      if (findDraft.get(id) || attempted.get(id)) return 'In progress';
      return 'Unattempted';
    },
    submissions(id: string): Submission[] {
      return listSubmissions.all(id) as unknown as Submission[];
    },
    begin(id: string, source: string, total: number): Submission {
      return insertSubmission.get(id, source, total, now()) as unknown as Submission;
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
