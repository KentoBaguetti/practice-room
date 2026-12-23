import { Agent, request as httpRequest } from 'node:http';
import type { Duplex } from 'node:stream';

const RESPONSE_LIMIT = 2 * 1024 * 1024;
const OUTPUT_LIMIT = 64 * 1024;

export class DockerHttpError extends Error {
  readonly statusCode: number;

  constructor(statusCode: number) {
    super('Docker Engine returned HTTP ' + statusCode);
    this.statusCode = statusCode;
  }
}

interface Output {
  stdout: string;
  stderr: string;
  failure?: 'timeout' | 'output_limit';
}

// Non-TTY attach carries a sequence of 8-byte headers and raw payloads. Socket
// reads may split either part, even in the middle of a UTF-8 character.
function outputReader(stdoutLimit?: number) {
  const header = Buffer.alloc(8);
  const stdout = { bytes: Buffer.allocUnsafe(stdoutLimit ?? OUTPUT_LIMIT), used: 0 };
  const stderr = { bytes: Buffer.allocUnsafe(OUTPUT_LIMIT), used: 0 };
  let filled = 0;
  let remaining = 0;
  let target = stdout;

  function accept(chunk: Buffer) {
    let offset = 0;
    while (offset < chunk.length) {
      if (!remaining) {
        const count = chunk.copy(header, filled, offset);
        offset += count;
        filled += count;
        if (filled < 8) continue;
        filled = 0;
        if ((header[0] !== 1 && header[0] !== 2) || header[1] || header[2] || header[3]) {
          throw new Error('Invalid Docker attach frame');
        }
        target = header[0] === 1 ? stdout : stderr;
        remaining = header.readUInt32BE(4);
        continue;
      }
      const size = Math.min(remaining, chunk.length - offset);
      // Compiler artifacts and project reports have a separate stdout budget.
      const available = stdoutLimit === undefined ? OUTPUT_LIMIT - stdout.used - stderr.used
        : target.bytes.length - target.used;
      target.used += chunk.copy(target.bytes, target.used, offset, offset + Math.min(size, available));
      if (size > available) return false;
      offset += size;
      remaining -= size;
    }
    return true;
  }

  function result(failure?: Output['failure']): Output {
    if (!failure && (remaining || filled)) throw new Error('Truncated Docker attach frame');
    return {
      stdout: stdout.bytes.toString('utf8', 0, stdout.used),
      stderr: stderr.bytes.toString('utf8', 0, stderr.used),
      ...(failure && { failure }),
    };
  }
  return { accept, result };
}

function attachment(stream: Duplex, head: Buffer, timeoutMs: number) {
  let timedOut = false;
  let used = false;
  const timer = setTimeout(() => {
    timedOut = true;
    stream.destroy();
  }, timeoutMs);
  stream.once('close', () => clearTimeout(timer));
  // The daemon can disconnect between attach and start, before exchange reads.
  stream.on('error', () => {});
  if (head.length) stream.unshift(head);
  return {
    async exchange(input: string, stdoutLimit?: number): Promise<Output> {
      if (used) throw new Error('Docker attachment already used');
      used = true;
      const output = outputReader(stdoutLimit);
      try {
        if (stream.destroyed) throw new Error('Docker attachment closed before start');
        stream.end(input); // Half-close stdin and keep reading stdout and stderr.
        for await (const chunk of stream as AsyncIterable<Buffer>) {
          if (!output.accept(chunk)) return output.result('output_limit');
        }
        return output.result();
      } catch (error) {
        if (timedOut) return output.result('timeout');
        throw error;
      } finally {
        stream.destroy();
      }
    },
    destroy() { stream.destroy(); },
  };
}

export function createDockerEngine(socketPath: string) {
  const agent = new Agent({ keepAlive: true, maxSockets: 8, maxFreeSockets: 4 });
  const upgraded = new Set<Duplex>();
  const shutdown = new AbortController();

  function deadline(timeoutMs: number) {
    if (shutdown.signal.aborted) throw new Error('Docker Engine client closed');
    return AbortSignal.any([shutdown.signal, AbortSignal.timeout(timeoutMs)]);
  }

  function request<T>(method: 'GET' | 'POST' | 'DELETE', path: string, timeoutMs: number, body?: unknown) {
    return new Promise<T>((resolve, reject) => {
      const data = body === undefined ? undefined : JSON.stringify(body);
      const req = httpRequest({
        agent, socketPath, path, method, signal: deadline(timeoutMs),
        headers: data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {},
      }, (res) => {
        const status = res.statusCode ?? 0;
        if (status < 200 || status >= 300) {
          reject(new DockerHttpError(status));
          res.destroy();
          return;
        }
        const chunks: Buffer[] = [];
        let bytes = 0;
        res.on('data', (part: Buffer) => {
          bytes += part.length;
          if (bytes > RESPONSE_LIMIT) res.destroy(new Error('Docker Engine response too large'));
          else chunks.push(part);
        });
        res.on('error', reject);
        res.once('end', () => {
          try {
            resolve(bytes ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : undefined);
          } catch {
            reject(new Error('Invalid Docker Engine JSON'));
          }
        });
      });
      req.on('error', reject);
      req.end(data);
    });
  }

  function attach(path: string, timeoutMs: number) {
    return new Promise<ReturnType<typeof attachment>>((resolve, reject) => {
      const expires = performance.now() + timeoutMs;
      const req = httpRequest({
        agent, socketPath, path, method: 'POST', signal: deadline(timeoutMs),
        headers: { Connection: 'Upgrade', Upgrade: 'tcp', 'Content-Length': 0 },
      });
      req.on('error', reject);
      req.once('response', (res) => {
        reject(new DockerHttpError(res.statusCode ?? 0));
        res.destroy();
      });
      req.once('upgrade', (res, stream, head) => {
        if (shutdown.signal.aborted || res.statusCode !== 101 || res.headers.upgrade?.toLowerCase() !== 'tcp') {
          stream.destroy();
          reject(new Error('Docker Engine refused attachment'));
          return;
        }
        // Upgraded sockets are no longer owned by the keep-alive agent.
        upgraded.add(stream);
        stream.once('close', () => upgraded.delete(stream));
        resolve(attachment(stream, head, expires - performance.now()));
      });
      req.end();
    });
  }

  function close() {
    shutdown.abort(); // Cancel any requests still waiting for an agent socket.
    agent.destroy();
    for (const stream of upgraded) stream.destroy();
  }

  return { request, attach, close };
}
