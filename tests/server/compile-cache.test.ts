import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ClassSignature, FunctionSignature } from '../../src/domain.ts';
import { cachedCompiler } from '../../src/server/compile-cache.ts';

const success = { ok: true, executable: 'binary', stderr: 'warning\n', durationMs: 124 } as const;

test('C++ cache keeps diagnostics, charges compilation once and distinguishes source and harnesses', async () => {
  let calls = 0;
  const compile = cachedCompiler(async () => ({ ...success, executable: String(++calls) }));
  const signature = { name: 'read', parameters: [], returnType: 'int' } satisfies FunctionSignature;
  const classSignature: ClassSignature = { name: 'Counter', constructorParameters: [], methods: [signature] };
  assert.deepEqual(await compile('image', 'source', signature), { ...success, executable: '1' });
  assert.deepEqual(await compile('image', 'source', { ...signature }), { ...success, executable: '1', durationMs: 0 });
  await compile('image', 'changed', signature);
  await compile('image', 'source');
  await compile('image', 'source', { ...signature, style: 'solution' });
  await compile('image', 'source', undefined, classSignature);
  await compile('image', 'source', undefined, { ...classSignature, methods: [{ ...signature, name: 'Counter' }] });
  await compile('image', 'source', undefined, { ...classSignature, constructorParameters: [{ name: 'n', type: 'int' }] });
  assert.equal(calls, 7);
});

test('failed compilations and results in flight during invalidation are never reused', async () => {
  let calls = 0;
  const compile = cachedCompiler(async () => {
    if (++calls === 1) return {
      ok: false, result: { status: 'compile_error', durationMs: 1, stdout: '', stderr: 'error' },
    };
    return success;
  });
  assert.equal((await compile('image', 'x')).ok, false);
  const pending = compile('image', 'x');
  compile.clear();
  await pending;
  await compile('image', 'x');
  await compile('image', 'x');
  assert.equal(calls, 3);
  compile.clear();
  await compile('image', 'x');
  assert.equal(calls, 4);
});

test('C++ cache evicts the least recently used entry at the count limit', async () => {
  const calls: string[] = [];
  const compile = cachedCompiler(async (_imageId, source) => {
    calls.push(source);
    return success;
  });
  for (let i = 0; i < 16; i++) await compile('image', String(i));
  for (const source of ['0', '16', '0', '1']) await compile('image', source);
  assert.deepEqual(calls.slice(16), ['16', '1']);
});

test('C++ cache counts executable and diagnostic bytes and skips oversized entries', async () => {
  const calls: string[] = [];
  const compile = cachedCompiler(async (_imageId, source) => {
    calls.push(source);
    const size = (source === 'oversized' ? 8 : 1) * 1024 * 1024;
    return { ...success, executable: 'A'.repeat(size - 1), stderr: 'é' };
  });
  for (let i = 0; i < 8; i++) await compile('image', String(i));
  for (const source of ['oversized', 'oversized', '1', '0']) await compile('image', source);
  assert.deepEqual(calls.slice(8), ['oversized', 'oversized', '0']);
});
