import type { DatabaseSync } from 'node:sqlite';
import type { CodebaseAttempt, CodebaseTestRun, RunResult } from '../domain.ts';

export function prepareCodebaseStore(db: DatabaseSync) {
  const listCodebaseAttempts = db.prepare(`
    SELECT id, revision, entry_file AS entryFile FROM codebase_attempts WHERE problem_id = ? ORDER BY rowid DESC
  `);
  const insertCodebaseAttempt = db.prepare(
    'INSERT INTO codebase_attempts (id, problem_id, revision, entry_file) VALUES (?, ?, ?, ?)',
  );
  const removeCodebaseAttempts = db.prepare('DELETE FROM codebase_attempts WHERE problem_id = ?');
  const insertRun = db.prepare(`
    INSERT INTO codebase_test_runs (attempt_id, test_id, verdict, created_at, result) VALUES (?, ?, ?, ?, ?)
  `);
  const listRuns = db.prepare(`
    SELECT id, test_id AS testId, verdict, created_at AS createdAt, result
    FROM codebase_test_runs WHERE attempt_id = ? ORDER BY id DESC LIMIT 25
  `);
  const progress = db.prepare(`
    SELECT MAX(CASE WHEN runs.test_id IS NULL AND runs.verdict = 'passed' THEN 2 ELSE 1 END) AS level
    FROM codebase_test_runs runs JOIN codebase_attempts attempts ON attempts.id = runs.attempt_id
    WHERE attempts.problem_id = ? AND runs.verdict <> 'incomplete'
  `);
  return {
    list(problemId: string) {
      return listCodebaseAttempts.all(problemId) as unknown as CodebaseAttempt[];
    },
    add(problemId: string, { id, revision, entryFile }: CodebaseAttempt) {
      insertCodebaseAttempt.run(id, problemId, revision, entryFile);
    },
    recordRun(attemptId: string, testId: string | undefined, result: RunResult) {
      const tests = result.tests ?? [];
      let verdict: CodebaseTestRun['verdict'] = 'incomplete';
      if (result.status === 'runtime_error' || result.status === 'timeout' || result.status === 'output_limit' || result.status === 'compile_error') {
        verdict = 'failed';
      } else if (result.status === 'completed') {
        if (tests.some(({ status }) => status === 'failed' || status === 'error')) verdict = 'failed';
        else if (tests.some(({ status }) => status === 'passed')) verdict = 'passed';
      }
      insertRun.run(attemptId, testId ?? null, verdict, new Date().toISOString(), JSON.stringify(result));
      return verdict;
    },
    runs(attemptId: string): CodebaseTestRun[] {
      const rows = listRuns.all(attemptId) as unknown as (Omit<CodebaseTestRun, 'result'> & { result: string })[];
      return rows.map(({ result, ...run }) => ({ ...run, result: JSON.parse(result) as RunResult }));
    },
    progress(problemId: string) {
      return Number(progress.get(problemId)?.level ?? 0);
    },
    remove(problemId: string) {
      removeCodebaseAttempts.run(problemId);
    },
  };
}
