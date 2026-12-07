import type { DatabaseSync } from 'node:sqlite';
import type { CodebaseAttempt } from '../domain.ts';

export function prepareCodebaseStore(db: DatabaseSync) {
  const listCodebaseAttempts = db.prepare(`
    SELECT id, revision, entry_file AS entryFile FROM codebase_attempts WHERE problem_id = ? ORDER BY rowid DESC
  `);
  const insertCodebaseAttempt = db.prepare(
    'INSERT INTO codebase_attempts (id, problem_id, revision, entry_file) VALUES (?, ?, ?, ?)',
  );
  const removeCodebaseAttempts = db.prepare('DELETE FROM codebase_attempts WHERE problem_id = ?');
  return {
    list(problemId: string) {
      return listCodebaseAttempts.all(problemId) as unknown as CodebaseAttempt[];
    },
    add(problemId: string, { id, revision, entryFile }: CodebaseAttempt) {
      insertCodebaseAttempt.run(id, problemId, revision, entryFile);
    },
    remove(problemId: string) {
      removeCodebaseAttempts.run(problemId);
    },
  };
}
