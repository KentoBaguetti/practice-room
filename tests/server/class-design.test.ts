import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ClassSequence, ClassSignature, RunResult } from '../../src/domain.ts';
import { createApp } from '../../src/server/app.ts';
import { classSequence } from '../../src/server/class-values.ts';

const host = '127.0.0.1:4174';
const headers = { host, origin: 'http://' + host };
const url = '/api/problems/min-stack';

test('validates class constructor and method arguments with the shared parameter types', () => {
  const signature: ClassSignature = {
    name: 'Tracker',
    constructorParameters: [{ name: 'initial', type: 'int[]' }],
    methods: [{ name: 'record', parameters: [{ name: 'enabled', type: 'bool' }], returnType: 'void' }],
  };
  const sequence = { constructorArgs: [[1]], calls: [{ method: 'record', args: [true] }] };
  assert.deepEqual(classSequence(JSON.stringify(sequence), signature, 'python'), sequence);
  for (const input of [
    'invalid json',
    '[]',
    '{"constructorArgs":[],"calls":[]}',
    '{"constructorArgs":[["1"]],"calls":[]}',
    '{"constructorArgs":[[1]],"calls":null}',
    '{"constructorArgs":[[1]],"calls":[{"method":"__init__","args":[]}]}',
    '{"constructorArgs":[[1]],"calls":[{"method":"record","args":[1]}]}',
  ]) {
    assert.equal(classSequence(input, signature, 'python'), undefined);
  }
});

test('runs visible call sequences, judges hidden cases, and limits Min Stack to Python and JavaScript', async (t) => {
  const inputs: string[] = [];
  const { app } = createApp({
    databasePath: ':memory:',
    run: async (language, source, input, options) => {
      assert.ok(language === 'python' || language === 'javascript');
      assert.equal(options?.classSignature?.name, 'MinStack');
      assert.equal(options?.signature, undefined);
      inputs.push(input);
      const { calls } = JSON.parse(input) as ClassSequence;
      const stack: number[] = [];
      const outputs = calls.map(({ method, args }) => {
        switch (method) {
          case 'push':
            stack.push(Number(args[0]));
            return source === 'invalid return' ? 1 : null;
          case 'pop':
            stack.pop();
            return null;
          case 'top':
            return stack.at(-1);
          case 'getMin':
            return source === 'wrong answer' && stack.some((item) => item < 0) ? stack.at(-1) : Math.min(...stack);
          default:
            assert.fail('An undeclared method reached the runner');
        }
      });
      const result: RunResult = { status: 'completed', stdout: '', stderr: '', durationMs: 15, returnValue: outputs };
      return result;
    },
  });
  t.after(() => app.close());

  const post = (action: string, source: string, input?: string) => app.inject({
    method: 'POST', url: url + '/' + action, headers, payload: { source, input },
  });
  const library = await app.inject({ url: '/api/problems', headers });
  assert.equal(library.json().find(({ id }: { id: string }) => id === 'min-stack').format, 'class');
  const javascript = (await app.inject({ url: url + '?language=javascript', headers })).json();
  assert.equal(javascript.language, undefined);
  assert.deepEqual(javascript.problem.supportedLanguages, ['python', 'javascript']);
  assert.match(javascript.problem.starter, /^class MinStack \{/);
  const opened = (await app.inject({ url: url + '?language=cpp', headers })).json();
  assert.equal(opened.language, 'python');
  assert.deepEqual(opened.problem.supportedLanguages, ['python', 'javascript']);
  assert.match(opened.problem.starter, /^class MinStack:/);
  assert.equal(opened.problem.hidden, undefined);
  const denied = await post('run-all?language=cpp', 'solution');
  assert.equal(denied.statusCode, 400);
  assert.match(denied.json().message, /Python, JavaScript/);
  const invalid = await post('run', 'solution', '{"constructorArgs":[],"calls":[{"method":"constructor","args":[]}]}');
  assert.equal(invalid.statusCode, 400);
  assert.deepEqual(inputs, []);

  const example = opened.problem.examples[0];
  const custom = await post('run', 'solution', '{"constructorArgs":[],"calls":[{"method":"push","args":[-2]},{"method":"top","args":[]}]}');
  assert.equal(custom.statusCode, 200);
  assert.deepEqual(custom.json().returnValue, [null, -2]);
  const result = await post('run', 'solution', example.input);
  assert.deepEqual(result.json().returnValue, JSON.parse(example.output));
  const badReturn = (await post('run', 'invalid return', example.input)).json();
  assert.equal(badReturn.status, 'runtime_error');
  assert.equal(badReturn.failedStep, 1);
  assert.match(badReturn.message, /push\(\) must return None/);

  const visible = (await post('run-all?language=javascript', 'wrong answer')).json();
  assert.deepEqual(visible.cases.map(({ passed }: { passed: boolean }) => passed), [true, true]);
  assert.deepEqual(inputs.slice(-2), opened.problem.examples.map(({ input }: { input: string }) => input));
  const rejected = (await post('submit', 'wrong answer')).json();
  assert.equal(rejected.status, 'wrong_answer');
  assert.equal(rejected.passed, 2);
  assert.equal(rejected.total, 4);
  assert.equal(rejected.returnValue, undefined);

  const accepted = (await post('submit', 'solution')).json();
  assert.equal(accepted.status, 'accepted');
  assert.equal(accepted.passed, 4);
  const completed = (await app.inject({ url, headers })).json();
  assert.equal(completed.problem.progress, 'Solved');
  assert.equal(completed.submissions[0].status, 'accepted');
});
