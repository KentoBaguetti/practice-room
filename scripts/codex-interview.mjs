import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, open, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { CODEX_SESSION_ID, MAX_INTERVIEW_REPLY_BYTES } from '../src/interview-domain.ts';

function numberLines(source) {
  if (!source) return '(empty file)';
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  if (lines.at(-1) === '') lines.pop();
  return lines.map((line, index) => `${index + 1}| ${line}`).join('\n');
}

function formatProblemSection(problem) {
  if (!problem || typeof problem !== 'object') return '';
  const lines = ['## Problem'];
  if (problem.title) lines.push(`Title: ${problem.title}`);
  if (problem.difficulty) lines.push(`Difficulty: ${problem.difficulty}`);
  if (problem.statement) lines.push('', problem.statement);
  if (problem.inputFormat) lines.push('', `Input contract: ${problem.inputFormat}`);
  if (problem.outputFormat) lines.push('', `Output contract: ${problem.outputFormat}`);
  if (Array.isArray(problem.constraints) && problem.constraints.length > 0) {
    lines.push('', 'Constraints:', ...problem.constraints.map((item) => `- ${item}`));
  }
  return lines.join('\n');
}

export function formatInterviewPrompt(request) {
  if (request.projectContext) {
    const context = request.projectContext;
    const files = Array.isArray(context.files) ? context.files : [];
    const changed = files.filter((file) => typeof file.diff === 'string');
    const sections = [];

    if (typeof request.instructions === 'string') sections.push(request.instructions);
    if (!request.sessionId && request.problem) {
      const brief = formatProblemSection(request.problem);
      if (brief) sections.push(brief);
    }

    const summary = [
      '## Workspace Snapshot',
      `Active file: ${context.activeFile ?? 'none'}`,
      `Changed files: ${changed.length ? changed.map(({ path }) => path).join(', ') : 'none'}`,
      `Included files: ${files.length}${context.omittedFiles ? ` (${context.omittedFiles} omitted)` : ''}`,
    ];
    if (Array.isArray(context.unchangedFiles) && context.unchangedFiles.length > 0) {
      summary.push(`Unchanged files already shared earlier: ${context.unchangedFiles.join(', ')}`);
    }
    sections.push(summary.join('\n'));

    if (context.testOutput) {
      sections.push('## Latest Test Run\n' + context.testOutput);
    }

    if (changed.length > 0) {
      const diffs = changed.map(({ path, diff }) => `### ${path}\n${diff}`);
      sections.push('## Diffs vs Starter\n' + diffs.join('\n\n'));
    }

    if (files.length > 0) {
      const blocks = files.map(({ path, source }) => {
        const label = path === context.activeFile ? `${path} (active)` : path;
        return `### ${label}\n${numberLines(source)}`;
      });
      sections.push('## Files (1-based line numbers)\n' + blocks.join('\n\n'));
    }

    if (Array.isArray(context.helperTranscript) && context.helperTranscript.length > 0) {
      const entries = context.helperTranscript.map(({ role, text }) =>
        `${role === 'candidate' ? 'Candidate' : 'AI Helper'}: ${text}`);
      sections.push('## Recent AI Helper Conversation\n' + entries.join('\n\n'));
    }

    sections.push('## Candidate Message\n' + request.message);
    return sections.join('\n\n');
  }

  const candidate = {
    message: request.message,
    ...(request.code && { code: request.code }),
  };
  const material = request.sessionId ? candidate : { problem: request.problem, ...candidate };
  const data = JSON.stringify(material);
  return typeof request.instructions === 'string'
    ? request.instructions + '\n\nInterview material (JSON):\n' + data
    : data;
}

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
    const prompt = formatInterviewPrompt(request);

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
