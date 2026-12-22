import { createHash } from 'node:crypto';
import { cppClassBinding } from '../domain.ts';
import type { CompileCpp } from './runner.ts';

const MAX_ENTRIES = 16;
const MAX_BYTES = 8 * 1024 * 1024;

interface Artifact {
  executable: string;
  stderr: string;
  bytes: number;
}

type ImageCompiler = (imageId: string, ...args: Parameters<CompileCpp>) => ReturnType<CompileCpp>;

export function cachedCompiler(compile: ImageCompiler) {
  const entries = new Map<string, Artifact>();
  let totalBytes = 0;
  let generation = 0;

  const cached: ImageCompiler = async (imageId, source, signature, classSignature) => {
    const binding = classSignature && cppClassBinding(classSignature);
    const key = createHash('sha256').update(JSON.stringify([imageId, source, signature, classSignature, binding])).digest('hex');
    const hit = entries.get(key);
    if (hit) {
      entries.delete(key);
      entries.set(key, hit);
      return { ok: true, executable: hit.executable, stderr: hit.stderr, durationMs: 0 };
    }

    const started = generation;
    const result = await compile(imageId, source, signature, classSignature);
    if (!result.ok || started !== generation || entries.has(key)) return result;
    const { executable, stderr } = result;
    const bytes = Buffer.byteLength(executable) + Buffer.byteLength(stderr);
    if (bytes > MAX_BYTES) return result;
    for (const [oldest, entry] of entries) {
      if (entries.size < MAX_ENTRIES && totalBytes + bytes <= MAX_BYTES) break;
      totalBytes -= entry.bytes;
      entries.delete(oldest);
    }
    entries.set(key, { executable, stderr, bytes });
    totalBytes += bytes;
    return result;
  };

  return Object.assign(cached, {
    clear() {
      // A compile already in flight must not repopulate an invalidated cache.
      generation++;
      entries.clear();
      totalBytes = 0;
    },
  });
}
