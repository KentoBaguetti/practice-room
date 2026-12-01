import { createConnection } from 'node:net';
import type { ImportModel } from '../import-domain.ts';
import { InvalidImport } from './import-draft.ts';

export interface ImportAgent {
  provider: string;
  models?(): Promise<ImportModel[]>;
  complete(instructions: string, input: unknown, model?: string): Promise<unknown>;
}

export class ImportAgentError extends Error {}

interface BridgeReply {
  models?: ImportModel[];
  result?: unknown;
  invalidJson?: boolean;
  error?: string;
}

const MAX_RESPONSE_BYTES = 512 * 1024;

export function createImportAgent(env: NodeJS.ProcessEnv = process.env): ImportAgent | null {
  const host = env.PRACTICE_ROOM_CODEX_HOST;
  const port = Number(env.PRACTICE_ROOM_CODEX_PORT);
  const token = env.PRACTICE_ROOM_CODEX_TOKEN;
  if ((host !== '127.0.0.1' && host !== 'host.docker.internal') || !Number.isInteger(port)
      || port < 1 || port > 65535 || !token || !/^[0-9a-f]{64}$/.test(token)) return null;

  function request(message: object, timeout: number) {
    return new Promise<BridgeReply>((resolve, reject) => {
      const socket = createConnection({ host, port, signal: AbortSignal.timeout(timeout) });
      const chunks: Buffer[] = [];
      let bytes = 0;
      socket.once('connect', () => socket.end(JSON.stringify({ ...message, token })));
      socket.once('error', () => reject(new ImportAgentError('Could not reach Codex CLI. Restart Practice Room with Codex enabled.')));
      socket.on('data', (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > MAX_RESPONSE_BYTES) socket.destroy(new Error('Bridge response too large'));
        else chunks.push(chunk);
      });
      socket.once('end', () => {
        try {
          const response = JSON.parse(Buffer.concat(chunks).toString('utf8')) as BridgeReply;
          if (response.error) reject(new ImportAgentError(response.error));
          else resolve(response);
        } catch {
          reject(new ImportAgentError('Codex CLI returned an unreadable response.'));
        }
      });
    });
  }

  return {
    provider: 'Codex CLI',
    async models() {
      return (await request({ action: 'status' }, 2_000)).models ?? [];
    },
    async complete(instructions, input, model) {
      const response = await request({ action: 'complete', instructions, input, model }, 125_000);
      if (response.invalidJson) throw new InvalidImport('Codex CLI returned invalid JSON.');
      return response.result;
    },
  };
}
