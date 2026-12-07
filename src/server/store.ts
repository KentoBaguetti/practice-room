import { MAX_PROBLEM_CASES } from '../domain.ts';
import type { Example } from '../domain.ts';
import { DatabaseSync } from 'node:sqlite';
import { prepareInterviews } from './interview-store.ts';
import { openQuestionBank, questionDirectory } from './question-bank.ts';
import { convertLegacySeedCase } from './legacy/legacy-seed-cases.ts';
import { migrate } from './migrations.ts';
import { prepareCodebaseStore } from './codebase-store.ts';
import { findProblem, problems } from './problems.ts';
import { prepareCodebaseDeletion } from './codebase-artifacts.ts';
import { recoverDeletion } from './fs-utils.ts';
import { judgingCases, problemCaseCount } from './problem-cases.ts';
import type { SeedProblem } from './problems.ts';
import type { Language, ProblemProgress, Submission, Verdict } from '../domain.ts';

export function openStore(path: string) {
  const bank = openQuestionBank(path === ':memory:' ? undefined : questionDirectory(path));
  const db = new DatabaseSync(path, { timeout: 5000, enableForeignKeyConstraints: true });
  try {
    db.exec('PRAGMA journal_mode = DELETE;');
    migrate(db, path, bank);
  } catch (error) {
    db.close();
    throw error;
  }

  const interviews = prepareInterviews(db);
  const codebases = prepareCodebaseStore(db);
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
    codebaseAttempts: codebases.list,
    codebaseRuns: codebases.runs,
    recordCodebaseRun: codebases.recordRun,
    addCodebaseAttempt: codebases.add,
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
      const artifacts = prepareCodebaseDeletion(path, id, file?.problem?.starterProject?.directory, () => [
        ...problems,
        ...bank.all().flatMap(({ problem }) => problem ? [problem] : []),
      ]);
      let removed = false;
      db.exec('BEGIN IMMEDIATE');
      try {
        artifacts.stage(codebases.list(id));
        if (seeded) removeSeed.run(id);
        interviews.remove(id);
        removeDrafts.run(id);
        removeSubmissions.run(id);
        codebases.remove(id);
        if (file) {
          bank.remove(id);
          removed = true;
        }
        db.exec('COMMIT');
      } catch (error) {
        if (db.isTransaction) recoverDeletion(() => db.exec('ROLLBACK'), 'roll back problem deletion for ' + id);
        artifacts.restore();
        if (removed && file) recoverDeletion(() => bank.write(file), 'restore the question file for ' + id);
        throw error;
      }
      artifacts.discard();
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
      const projectProgress = codebases.progress(id);
      if (projectProgress === 2) return 'Solved';
      if (projectProgress === 1) return 'Attempted';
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
