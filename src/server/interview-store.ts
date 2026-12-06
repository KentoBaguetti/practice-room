import type { DatabaseSync } from 'node:sqlite';
import type { Interview, InterviewMessage } from '../interview-domain.ts';

interface InterviewSession {
  id: number;
  model: string | null;
  sessionId: string | null;
  sharedFiles: Record<string, string> | null;
}

function parseSharedFiles(raw: unknown): Record<string, string> | null {
  if (typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const entries: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'string') entries[key] = value;
    }
    return entries;
  } catch {
    return null;
  }
}

export function prepareInterviews(db: DatabaseSync) {
  const latest = db.prepare(`
    SELECT id, model, codex_session_id AS sessionId, shared_files AS sharedFiles FROM interviews
    WHERE problem_id = ? AND attempt_id = ? ORDER BY id DESC LIMIT 1
  `);
  const create = db.prepare('INSERT INTO interviews (problem_id, model, attempt_id) VALUES (?, ?, ?) RETURNING id, model');
  const messages = db.prepare(`
    SELECT id, role, text, shared_code AS sharedCode FROM interview_messages
    WHERE interview_id = ? ORDER BY id
  `);
  const bind = db.prepare('UPDATE interviews SET codex_session_id = ? WHERE id = ? AND codex_session_id IS NULL');
  const setModel = db.prepare('UPDATE interviews SET model = ? WHERE id = ?');
  const setSharedFiles = db.prepare('UPDATE interviews SET shared_files = ? WHERE id = ?');
  const append = db.prepare('INSERT INTO interview_messages (interview_id, role, text, shared_code) VALUES (?, ?, ?, ?)');
  const remove = db.prepare('DELETE FROM interviews WHERE problem_id = ?');

  function active(problemId: string, attemptId = ''): InterviewSession | null {
    const row = latest.get(problemId, attemptId) as unknown as {
      id: number; model: string | null; sessionId: string | null; sharedFiles: string | null;
    } | undefined;
    if (!row) return null;
    return { id: row.id, model: row.model, sessionId: row.sessionId, sharedFiles: parseSharedFiles(row.sharedFiles) };
  }

  function view(session: Pick<InterviewSession, 'id' | 'model'>): Interview {
    return {
      id: session.id,
      model: session.model,
      messages: messages.all(session.id).map((message) => ({
        ...message, sharedCode: Boolean(message.sharedCode),
      })) as InterviewMessage[],
    };
  }

  return {
    active,
    view,
    create(problemId: string, model: string | null, attemptId = ''): InterviewSession {
      const created = create.get(problemId, model, attemptId) as unknown as { id: number; model: string | null };
      return { ...created, sessionId: null, sharedFiles: null };
    },
    bind(id: number, sessionId: string) { bind.run(sessionId, id); },
    clearSharedFiles(id: number) { setSharedFiles.run(null, id); },
    finish(
      session: InterviewSession,
      sessionId: string,
      candidate: string,
      reply: string,
      sharedCode: boolean,
      model = session.model,
      sharedFiles?: Record<string, string>,
    ) {
      db.exec('BEGIN IMMEDIATE');
      try {
        if (!session.sessionId) bind.run(sessionId, session.id);
        if (model !== session.model) setModel.run(model, session.id);
        if (sharedFiles !== undefined) setSharedFiles.run(JSON.stringify(sharedFiles), session.id);
        append.run(session.id, 'candidate', candidate, Number(sharedCode));
        append.run(session.id, 'interviewer', reply, 0);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      return view({ ...session, model });
    },
    remove(problemId: string) { remove.run(problemId); },
  };
}
