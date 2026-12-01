import { createConnection } from 'node:net';

export class CodexBridgeError extends Error {}

const MAX_RESPONSE_BYTES = 512 * 1024;

export function connectCodex(env: NodeJS.ProcessEnv) {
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
      socket.once('error', () => reject(new CodexBridgeError('Could not reach Codex CLI. Restart Practice Room with Codex enabled.')));
      socket.on('data', (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > MAX_RESPONSE_BYTES) socket.destroy(new Error('Bridge response too large'));
        else chunks.push(chunk);
      });
      socket.once('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')) as T);
        } catch {
          reject(new CodexBridgeError('Codex CLI returned an unreadable response.'));
        }
      });
    });
  };
}
