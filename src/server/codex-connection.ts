import { createConnection } from 'node:net';

import { CODEX_SESSION_ID, MAX_INTERVIEW_REPLY_BYTES } from '../interview-domain.ts';
import type { ImportModel } from '../import-domain.ts';
import type { ImportAgent } from './import-agent.ts';
import type { InterviewAgent, InterviewReply } from './interview-agent.ts';
import { ProviderError } from './errors.ts';
import { InvalidImport } from './validation.ts';

export interface AiProvider extends ImportAgent, InterviewAgent {
  models(): Promise<ImportModel[]>;
}

const MAX_RESPONSE_BYTES = 512 * 1024;

function connectCodex(env: NodeJS.ProcessEnv) {
  const host = env.PRACTICE_ROOM_CODEX_HOST;
  const port = Number(env.PRACTICE_ROOM_CODEX_PORT);
  const token = env.PRACTICE_ROOM_CODEX_TOKEN;
  if ((host !== '127.0.0.1' && host !== 'host.docker.internal') || !Number.isInteger(port)
      || port < 1 || port > 65535 || !token || !/^[0-9a-f]{64}$/.test(token)) return null;

  return function request<T>(message: object, timeout: number) {
    return new Promise<T>((resolve, reject) => {
      const socket = createConnection({ host, port, signal: AbortSignal.timeout(timeout) });
      const chunks: Buffer[] = [];
      let bytes = 0;
      socket.once('connect', () => socket.end(JSON.stringify({ ...message, token })));
      socket.once('error', () => reject(new ProviderError('Could not reach Codex CLI. Restart Practice Room with Codex enabled.')));
      socket.on('data', (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > MAX_RESPONSE_BYTES) socket.destroy(new Error('Bridge response too large'));
        else chunks.push(chunk);
      });
      socket.once('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')) as T);
        } catch {
          reject(new ProviderError('Codex CLI returned an unreadable response.'));
        }
      });
    });
  };
}

interface BridgeReply {
  models?: ImportModel[];
  result?: unknown;
  invalidJson?: boolean;
  error?: string;
}

export function createCodexProvider(env: NodeJS.ProcessEnv = process.env): AiProvider | null {
  const request = connectCodex(env);
  if (!request) return null;

  const invoke = <T>(message: object) => request<T>(message, 125_000);

  return {
    provider: 'Codex CLI',
    async models() {
      const response = await request<BridgeReply>({ action: 'status' }, 2_000);
      if (response.error) throw new ProviderError(response.error);
      return response.models ?? [];
    },
    async complete(instructions, input, model) {
      const response = await invoke<BridgeReply>({ action: 'complete', instructions, input, model });
      if (response.error) throw new ProviderError(response.error);
      if (response.invalidJson) throw new InvalidImport('Codex CLI returned invalid JSON.');
      return response.result;
    },
    async turn(input) {
      const reply = await invoke<InterviewReply>({ action: 'interview', ...input });
      const sessionId = typeof reply.sessionId === 'string' && CODEX_SESSION_ID.test(reply.sessionId) ? reply.sessionId : undefined;
      if (typeof reply.error === 'string') return { sessionId, error: reply.error };
      if (!sessionId || typeof reply.text !== 'string' || !reply.text.trim() || Buffer.byteLength(reply.text) > MAX_INTERVIEW_REPLY_BYTES) {
        throw new ProviderError('Codex CLI returned an incomplete interview response.');
      }
      return { sessionId, text: reply.text };
    },
  };
}
