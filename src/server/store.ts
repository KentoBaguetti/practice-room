import { isLanguage, MAX_PROBLEM_CASES } from '../domain.ts';
import type { Example } from '../domain.ts';
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { prepareInterviews } from './interview-store.ts';
import { openQuestionBank, questionDirectory } from './question-bank.ts';
import { convertLegacySeedCase } from './legacy/legacy-seed-cases.ts';
import { migrate } from './migrations.ts';
import { prepareCodebaseStore } from './codebase-store.ts';
import { codebaseAttemptsDirectory } from './starter-projects.ts';
import { findProblem, problems } from './problems.ts';
import { prepareCodebaseDeletion } from './codebase-artifacts.ts';
import { recoverDeletion } from './fs-utils.ts';
import { judgingCases, problemCaseCount } from './problem-cases.ts';
import type { SeedProblem } from './problems.ts';
import type { Language, ProblemSummary, ProblemWorkspace, RedoTarget, Submission, Verdict } from '../domain.ts';
import { ConflictError } from './errors.ts';

function draftKey(language: Language, converted = false) {
  return converted ? 'function:' + language : language;
}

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
  const attemptsDirectory = codebaseAttemptsDirectory(path);
  const now = () => new Date().toISOString();
  const submissionFields = 'id, language, status, passed, total, created_at AS createdAt, duration_ms AS durationMs';
  const deletedSeed = db.prepare('SELECT 1 FROM deleted_seed_problems WHERE id = ?');
  const removeSeed = db.prepare('INSERT OR IGNORE INTO deleted_seed_problems (id) VALUES (?)');
  const removeDrafts = db.prepare('DELETE FROM drafts WHERE problem_id = ?');
  const queued = db.prepare('SELECT target FROM redo_queue WHERE problem_id = ?');
  const enqueue = db.prepare('INSERT OR REPLACE INTO redo_queue (problem_id, target) VALUES (?, ?)');
  const unqueue = db.prepare('DELETE FROM redo_queue WHERE problem_id = ?');
  const consume = db.prepare('DELETE FROM redo_queue WHERE problem_id = ? AND target = ?');
  const archiveDraft = db.prepare(`
    INSERT INTO previous_drafts (problem_id, language, source, saved_at)
      SELECT problem_id, language, source, updated_at FROM drafts WHERE problem_id = ? AND language = ?
  `);
  const clearDraft = db.prepare('DELETE FROM drafts WHERE problem_id = ? AND language = ?');
  const removePrevious = db.prepare('DELETE FROM previous_drafts WHERE problem_id = ?');
  const previous = db.prepare(`
    SELECT source, saved_at AS savedAt FROM previous_drafts WHERE problem_id = ? AND language = ? ORDER BY id DESC
  `);
  const removeSubmissions = db.prepare('DELETE FROM submissions WHERE problem_id = ?');
  const findDraft = db.prepare('SELECT source FROM drafts WHERE problem_id = ? AND language = ?');
  const removeActivity = db.prepare('DELETE FROM practice_activity WHERE problem_id = ?');
  const activity = db.prepare('SELECT language, attempt_id AS attemptId, updated_at AS updatedAt FROM practice_activity WHERE problem_id = ?');
  const recordActivity = db.prepare(`
    INSERT OR REPLACE INTO practice_activity (problem_id, language, attempt_id, updated_at) VALUES (?, ?, ?, ?)
  `);
  const saveDraft = db.prepare(`
    INSERT INTO drafts (problem_id, language, source, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(problem_id, language) DO UPDATE SET source = excluded.source, updated_at = excluded.updated_at
      WHERE drafts.source <> excluded.source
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
    RETURNING ${submissionFields}, problem_id AS problemId
  `);
  const accepted = db.prepare("SELECT 1 FROM submissions WHERE problem_id = ? AND status = 'accepted' LIMIT 1");
  const attempted = db.prepare("SELECT 1 FROM submissions WHERE problem_id = ? AND status IN ('wrong_answer', 'compile_error', 'runtime_error', 'timeout', 'output_limit') LIMIT 1");

  function resume(id: string, project: boolean, supported: Language[]): ProblemSummary['resume'] {
    const row = activity.get(id);
    if (!row || typeof row.updatedAt !== 'string') return;
    const { language, attemptId, updatedAt } = row;
    if (!project) {
      if (isLanguage(language) && supported.includes(language)) return { language, updatedAt };
      return;
    }
    if (typeof attemptId !== 'string' || !attemptsDirectory || !/^[0-9a-f-]{36}$/i.test(attemptId)) return;
    const attempts = codebases.list(id);
    const index = attempts.findIndex((attempt) => attempt.id === attemptId);
    if (index < 0 || !lstatSync(join(attemptsDirectory, attemptId), { throwIfNoEntry: false })?.isDirectory()) return;
    return { attemptId, attemptNumber: attempts.length - index, updatedAt };
  }

  return {
    interviews,
    codebaseAttempts: codebases.list,
    codebaseRuns: codebases.runs,
    codebaseSubmissions: codebases.submissions,
    recordCodebaseSubmission: codebases.recordSubmission,
    recordCodebaseRun: codebases.recordRun,
    recordCodebaseActivity(id: string, attemptId: string) {
      recordActivity.run(id, null, attemptId, now());
    },
    recordPracticeRun(id: string, language: Language) {
      recordActivity.run(id, language, null, now());
    },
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
        removePrevious.run(id);
        unqueue.run(id);
        removeSubmissions.run(id);
        removeActivity.run(id);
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
      const row = findDraft.get(id, draftKey(language, converted));
      return row ? String(row.source) : null;
    },
    saveDraft(id: string, language: Language, source: string, converted = false) {
      const time = now();
      const saved = saveDraft.run(id, draftKey(language, converted), source, time);
      if (saved.changes) recordActivity.run(id, language, null, time);
    },
    redoTarget(id: string) {
      return queued.get(id)?.target as RedoTarget | undefined;
    },
    setRedo(id: string, target?: RedoTarget) {
      if (target) enqueue.run(id, target);
      else unqueue.run(id);
    },
    previousDrafts(id: string, language: Language, converted = false) {
      return previous.all(id, draftKey(language, converted)) as unknown as ProblemWorkspace['previousDrafts'];
    },
    startRedo(problem: SeedProblem, target: RedoTarget, startAttempt: (id: string) => { id: string }) {
      const { id } = problem;
      db.exec('BEGIN IMMEDIATE');
      try {
        // A stale library tab must not restart a different language or consume a redo twice.
        if (!consume.run(id, target).changes) throw new ConflictError('Redo queue changed. Refresh the library.');
        let attemptId: string | undefined;
        if (target === 'codebase') {
          attemptId = startAttempt(id).id;
          recordActivity.run(id, null, attemptId, now());
        } else {
          const key = draftKey(target, problem.convertedFromStdio);
          archiveDraft.run(id, key);
          clearDraft.run(id, key);
          recordActivity.run(id, target, null, now());
        }
        db.exec('COMMIT');
        return { attemptId };
      } catch (error) {
        if (db.isTransaction) db.exec('ROLLBACK');
        throw error;
      }
    },
    practiceState(id: string, project: boolean, supported: Language[], graded: boolean): Pick<ProblemSummary, 'progress' | 'resume'> {
      const projectProgress = project ? codebases.progress(id, graded) : 0;
      if (projectProgress === 2 || accepted.get(id)) return { progress: 'Solved' };
      const target = resume(id, project, supported);
      const progress = projectProgress === 1 || attempted.get(id) ? 'Attempted' : target ? 'In progress' : 'Unattempted';
      return { progress, resume: target };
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
      const { problemId, ...submission } = row;
      if (status !== 'runner_error') recordActivity.run(problemId, submission.language, null, now());
      return submission as unknown as Submission;
    },
    interruptPending() {
      db.exec("UPDATE submissions SET status = 'interrupted' WHERE status = 'running'");
    },
    close() { db.close(); },
  };
}
