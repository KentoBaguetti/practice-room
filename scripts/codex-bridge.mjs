import { spawn, spawnSync } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdtemp, open, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { CODEX_MODEL_ID } from '../src/import-domain.ts';
import { CODEX_SESSION_ID, MAX_INTERVIEW_MESSAGE_BYTES } from '../src/interview-domain.ts';
import { createCodexConcurrency } from './codex-concurrency.ts';
import { runInterview } from './codex-interview.mjs';

const mode = process.argv[2];
if (!['compose', 'start', 'dev'].includes(mode)) {
  throw new Error('Use npm run codex:compose, npm run codex:start, or npm run codex:dev.');
}

const host = '127.0.0.1';
const token = randomBytes(32);
const maxRequestBytes = 4 * 1024 * 1024;
const maxResponseBytes = 256 * 1024;
const cliEnv = {
  HOME: process.env.HOME,
  PATH: process.env.PATH,
  TMPDIR: process.env.TMPDIR,
  LANG: process.env.LANG,
  CODEX_HOME: process.env.CODEX_HOME,
};
// Keep authentication on the host and avoid inheriting API keys from the shell.
try {
  const { status, stdout, stderr } = spawnSync('codex', ['login', 'status'], {
    env: cliEnv, encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (status !== 0 || !/logged in using chatgpt/i.test(stdout + stderr)) throw new Error();
} catch {
  throw new Error('Install Codex CLI and run codex login with ChatGPT, then restart Practice Room.');
}

async function modelOptions() {
  try {
    const cachePath = join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'models_cache.json');
    const { models } = JSON.parse(await readFile(cachePath, 'utf8'));
    if (!Array.isArray(models)) return [];
    return models.flatMap(({ slug, display_name, visibility }) =>
      visibility === 'list' && typeof slug === 'string' && CODEX_MODEL_ID.test(slug)
        ? [{ id: slug, name: typeof display_name === 'string' ? display_name.slice(0, 100) : slug }]
        : [],
    ).slice(0, 50);
  } catch {
    return []; // The picker still accepts a Codex model ID when there is no cached catalog.
  }
}

function codexOptions(workspace, state, model) {
  return [
    '--ignore-user-config', '--ignore-rules', '--skip-git-repo-check',
    '--sandbox', 'read-only', '--cd', workspace,
    '--disable', 'shell_tool', '--disable', 'unified_exec', '--disable', 'apps',
    '--disable', 'multi_agent', '--disable', 'multi_agent_v2', '--disable', 'hooks',
    '--disable', 'browser_use', '--disable', 'in_app_browser', '--disable', 'skill_search',
    '-c', 'approval_policy="never"', '-c', 'web_search="disabled"',
    '-c', 'project_doc_max_bytes=0', '-c', 'mcp_servers={}', '-c', 'plugins={}',
    '-c', 'sqlite_home=' + JSON.stringify(state), '-c', 'log_dir=' + JSON.stringify(state),
    ...(model ? ['--model', model] : []),
  ];
}

async function runCodex({ instructions, input, model }, signal) {
  const directory = await mkdtemp(join(tmpdir(), 'practice-room-codex-'));
  try {
    const output = join(directory, 'answer.json');
    const args = ['exec', '--ephemeral', ...codexOptions(directory, directory, model), '--output-last-message', output, '-'];
    const child = spawn('codex', args, { cwd: directory, env: cliEnv, stdio: ['pipe', 'ignore', 'ignore'], signal });
    const exit = new Promise((resolve, reject) => {
      let spawnError;
      child.once('error', (error) => { spawnError = error; });
      child.once('close', (code) => {
        if (spawnError) reject(spawnError);
        else resolve(code);
      });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(instructions + '\n\nInput data (JSON):\n' + JSON.stringify(input));
    if (await exit !== 0) return { error: 'Codex CLI could not complete the request. Check your sign-in and model selection.' };
    const answer = await open(output, 'r');
    try {
      if ((await answer.stat()).size > maxResponseBytes) return { error: 'The Codex CLI response was too large.' };
      try {
        return { result: JSON.parse(await answer.readFile('utf8')) };
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        return { invalidJson: true };
      }
    } finally {
      await answer.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

const acquire = createCodexConcurrency();
async function handle(request, signal) {
  if (typeof request?.token !== 'string' || !/^[0-9a-f]{64}$/.test(request.token)
      || !timingSafeEqual(token, Buffer.from(request.token, 'hex'))) {
    return { error: 'Invalid bridge credentials.' };
  }
  if (request.action === 'status') return { models: await modelOptions() };
  const interview = request.action === 'interview';
  if ((!interview && (request.action !== 'complete' || typeof request.instructions !== 'string'))
      || (request.model !== undefined && (typeof request.model !== 'string' || !CODEX_MODEL_ID.test(request.model)))) {
    return { error: 'Invalid bridge request.' };
  }
  if (interview && (typeof request.message !== 'string' || !request.message.trim()
      || Buffer.byteLength(request.message) > MAX_INTERVIEW_MESSAGE_BYTES
      || (request.sessionId === undefined ? typeof request.instructions !== 'string'
        : typeof request.sessionId !== 'string' || !CODEX_SESSION_ID.test(request.sessionId)))) {
    return { error: 'Invalid interview request.' };
  }
  const release = acquire(interview, request.sessionId);
  if (!release) return { error: 'Codex CLI is already processing this session or has reached its concurrency limit. Try again when a request finishes.' };
  try {
    if (interview) {
      const data = mode === 'compose' ? process.env.PRACTICE_ROOM_DATA_DIR || 'data' : 'data';
      return await runInterview(request, {
        directory: resolve(data, 'codex-interviews'), env: cliEnv, options: codexOptions, signal,
      });
    }
    return await runCodex(request, signal);
  } catch {
    return { error: interview ? 'Codex CLI failed or timed out during the interview.' : 'Codex CLI failed or timed out. Try again or use a manual draft.' };
  } finally {
    release();
  }
}

const sockets = new Set();
const bridge = createServer({ allowHalfOpen: true }, (socket) => {
  sockets.add(socket);
  const disconnected = new AbortController();
  socket.once('close', () => {
    sockets.delete(socket);
    disconnected.abort();
  });
  socket.on('error', () => socket.destroy());
  socket.setTimeout(2_000, () => socket.destroy());
  const chunks = [];
  let bytes = 0;
  socket.on('data', (chunk) => {
    bytes += chunk.length;
    if (bytes > maxRequestBytes) socket.destroy();
    else chunks.push(chunk);
  });
  socket.once('end', async () => {
    socket.setTimeout(0);
    try {
      const request = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const signal = AbortSignal.any([disconnected.signal, AbortSignal.timeout(120_000)]);
      const response = await handle(request, signal);
      socket.end(JSON.stringify(response));
    } catch {
      socket.destroy();
    }
  });
});
bridge.maxConnections = 16;
await new Promise((resolve, reject) => {
  bridge.once('error', reject);
  bridge.listen(0, host, resolve);
});

const [command, ...args] = mode === 'compose'
  ? ['docker', 'compose', 'up', '--build']
  : [process.execPath, mode === 'dev' ? 'scripts/dev.mjs' : 'src/server/index.ts'];
const app = spawn(command, args, {
  env: {
    ...process.env,
    PRACTICE_ROOM_CODEX_HOST: mode === 'compose' ? 'host.docker.internal' : host,
    PRACTICE_ROOM_CODEX_PORT: String(bridge.address().port),
    PRACTICE_ROOM_CODEX_TOKEN: token.toString('hex'),
  },
  stdio: 'inherit',
});
function close() {
  bridge.close();
  for (const socket of sockets) socket.destroy();
}
app.once('error', (error) => {
  console.error(error.message);
  close();
  process.exitCode = 1;
});
app.once('exit', (code) => {
  close();
  process.exitCode = code ?? 1;
});
process.on('SIGINT', () => app.kill('SIGINT'));
process.on('SIGTERM', () => app.kill('SIGTERM'));
