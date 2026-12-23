import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Problem } from '../../src/domain.ts';
import { caseError, checkSavedCase, runSavedCases } from '../../src/client/saved-cases.ts';

const result = { status: 'completed', durationMs: 1, stdout: '', stderr: '' } as const;

test('saved functions validate arguments and typed returns for the active language', () => {
  const problem: Pick<Problem, 'id' | 'format' | 'signature'> = {
    id: 'answer', format: 'function', signature: {
      name: 'answer', parameters: [{ name: 'value', type: 'int' }], returnType: 'int[]',
    },
  };
  const check = (input: string, output: string, language: 'python' | 'cpp' = 'python') =>
    caseError(problem, language, { input, output });
  assert.match(check('["1"]', '[]')!, /arguments/);
  for (const output of ['', ' ', 'bad JSON', '[true]', 'null', '42', '[1.1]']) assert.ok(check('[1]', output));
  assert.equal(check('[1]', '[2147483648]'), undefined);
  assert.ok(check('[1]', '[2147483648]', 'cpp'));
  assert.ok(check('[2147483648]', '[]', 'cpp'));
  const example = { input: '[1]', output: '[1, 2]' };
  assert.equal(checkSavedCase({ ...result, returnValue: [1, 2] }, example, true).passed, true);
  assert.equal(checkSavedCase({ ...result, returnValue: [2, 1] }, example, true).passed, false);
  assert.equal(checkSavedCase({ ...result, status: 'timeout' }, example, true).passed, undefined);
});

test('saved class cases require a typed result per call and null for void', () => {
  const check = (output: string, method = 'get') => caseError({
    id: 'store', format: 'class', classSignature: {
      name: 'Store', constructorParameters: [], methods: [
        { name: 'reset', parameters: [], returnType: 'void' }, { name: 'get', parameters: [], returnType: 'int' },
      ],
    },
  }, 'javascript', {
    input: JSON.stringify({ constructorArgs: [], calls: [{ method: 'reset', args: [] }, { method, args: [] }] }),
    output,
  });
  assert.equal(check('[null, 1]'), undefined);
  for (const output of ['[]', '[null,null,1]', '[0,1]', '[null,"1"]']) assert.ok(check(output));
  assert.ok(check('[null,1]', 'unknown'));
});

test('saved standard input respects byte limits and compares line endings without trimming spaces', () => {
  const check = (input: string, output: string) => caseError({ id: 'echo', format: 'stdio' }, 'cpp', { input, output });
  assert.equal(check('', 'abc'), undefined);
  assert.ok(check('é'.repeat(6145), 'abc'));
  assert.ok(check('', 'é'.repeat(8193)));
  assert.ok(check('abc', ''));
  const example = { input: '', output: 'a\nb' };
  assert.equal(checkSavedCase({ ...result, stdout: 'a\r\nb\r\n' }, example, false).passed, true);
  assert.equal(checkSavedCase({ ...result, stdout: 'a\nb ' }, example, false).passed, false);
});

const cases = ['a', 'b', 'c'].map(input => ({ input, output: input }));

test('saved runs continue after a mismatch and keep independent progress snapshots', async () => {
  const snapshots: boolean[][] = [];
  const results = await runSavedCases(cases, false, new AbortController().signal,
    async input => ({ ...result, stdout: input === 'b' ? 'wrong' : input }),
    items => snapshots.push(items.map(item => item.passed)));
  assert.deepEqual(snapshots, [[true], [true, false], [true, false, true]]);
  assert.deepEqual(results.map(item => item.result.stdout), ['a', 'wrong', 'c']);
});

test('saved runs stop on compiler, runner and connection errors without losing earlier results', async () => {
  for (const status of ['compile_error', 'runner_error', 'offline'] as const) {
    const results = await runSavedCases(cases, false, new AbortController().signal, async input => {
      if (input === 'a') return { ...result, stdout: input };
      if (status === 'offline') throw new Error('offline');
      return { ...result, status };
    }, () => {});
    assert.deepEqual(results.map(item => item.result.status), ['completed', status === 'offline' ? 'runner_error' : status]);
    assert.ok(results[0].passed);
  }
});

test('cancellation lets the active saved case finish without sending another input', async () => {
  const controller = new AbortController();
  const results = await runSavedCases(cases, false, controller.signal, async input => {
    controller.abort();
    return { ...result, stdout: input };
  }, () => {});
  assert.deepEqual(results.map(item => item.passed), [true]);
});
