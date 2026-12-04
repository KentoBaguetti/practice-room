import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, open, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { CODEX_SESSION_ID, MAX_INTERVIEW_REPLY_BYTES } from '../src/interview-domain.ts';

export async function runInterview(request, { directory, env, options, signal }) {
  const workspace = join(directory, 'workspace');
  await mkdir(workspace, { recursive: true, mode: 0o700 });
  const scratch = await mkdtemp(join(tmpdir(), 'practice-room-interview-'));
  let sessionId = request.sessionId;
  const failed = () => ({
    sessionId,
    error: request.sessionId
      ? 'Codex could not resume this interview. Try again, or start a new interview if the session is missing.'
      : 'Codex could not complete the interview turn. Check the CLI connection and try again.',
  });

  try {
    const output = join(scratch, 'answer.txt');
    const args = [
      'exec', ...options(workspace, directory, request.model),
      '--json', '--output-last-message', output,
      ...(request.sessionId ? ['resume', request.sessionId] : []), '-',
    ];
    const candidate = {
      message: request.message,
      ...(request.code && { code: request.code }),
      ...(request.projectContext && { projectContext: request.projectContext }),
    };
    const material = request.sessionId ? candidate : { problem: request.problem, ...candidate };
    const data = JSON.stringify(material);
    const prompt = typeof request.instructions === 'string'
      ? request.instructions + '\n\nInterview material (JSON):\n' + data
      : data;

    const child = spawn('codex', args, { cwd: workspace, env, stdio: ['pipe', 'pipe', 'ignore'], signal });
    const exit = new Promise((resolve) => {
      let failed = false;
      child.once('error', () => { failed = true; });
      child.once('close', (code) => resolve(failed ? null : code));
    });
    let matching = true;
    const events = createInterface({ input: child.stdout });
    events.on('line', (line) => {
      try {
        const event = JSON.parse(line);
        if (event.type !== 'thread.started' || typeof event.thread_id !== 'string' || !CODEX_SESSION_ID.test(event.thread_id)) return;
        if (sessionId && sessionId !== event.thread_id) matching = false;
        else sessionId = event.thread_id;
      } catch {
        // Only thread announcements are needed from the event stream.
      }
    });
    child.stdin.on('error', () => {});
    child.stdin.end(prompt);
    if (await exit !== 0 || !matching || !sessionId) return failed();

    const answer = await open(output, 'r');
    try {
      if ((await answer.stat()).size > MAX_INTERVIEW_REPLY_BYTES) {
        return { sessionId, error: 'The interviewer reply was too large. Try asking for a shorter reply.' };
      }
      const text = (await answer.readFile('utf8')).trim();
      return text ? { sessionId, text } : failed();
    } finally {
      await answer.close();
    }
  } catch {
    return failed();
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}
