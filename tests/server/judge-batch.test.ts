import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ClassSignature, RunResult } from '../../src/domain.ts';
import { createJudge } from '../../src/server/judge.ts';

const completed: RunResult = { status: 'completed', stdout: 'ok\r\n', stderr: '', durationMs: 5 };
const examples = ['first', 'second', 'third'].map((input) => ({ input, output: 'ok' }));
const unexpected = (): never => assert.fail('Unexpected runner path');

test('Submit compiles once and closes the batch before sending any input beyond the first failure', async () => {
  const events: string[] = [];
  const judge = createJudge(unexpected, async (source) => {
    events.push('compile ' + source);
    return { ok: true, executable: 'compiled', durationMs: 13, stderr: '' };
  }, (language) => {
    events.push('open ' + language);
    return {
      async run(language, source, input, options) {
        events.push([language, source, input, options?.executable].join(' '));
        return input === 'first' ? completed : { ...completed, stdout: 'wrong' };
      },
      close() { events.push('close'); },
    };
  });
  const result = await judge.evaluateCases({ language: 'cpp', source: 'code', examples, stopOnFailure: true });
  assert.deepEqual(events, ['compile code', 'open cpp', 'cpp code first compiled', 'cpp code second compiled', 'close']);
  assert.deepEqual(result.cases.map(({ verdict }) => verdict), ['accepted', 'wrong_answer']);
  assert.equal(result.durationMs, 23);
});

test('Run all advances after case failures and disposes the runner between batches', async () => {
  let opened = 0;
  let closed = 0;
  const judge = createJudge(unexpected, unexpected, () => {
    opened++;
    return {
      async run(_language, _source, input) {
        if (input === 'first') return { ...completed, status: 'timeout' };
        if (input === 'second') return { ...completed, status: 'runtime_error', message: 'The run exceeded its memory limit.' };
        if (input === 'disconnect') throw new Error('socket lost');
        return completed;
      },
      close() { closed++; },
    };
  });
  const batch = [...examples.slice(0, 2), { input: 'disconnect', output: '' }, examples[2]];
  for (let i = 1; i <= 2; i++) {
    const result = await judge.evaluateCases({ language: 'python', source: '', examples: batch, stopOnFailure: false });
    assert.deepEqual(result.cases.map(({ verdict }) => verdict), ['timeout', 'runtime_error', 'runner_error', 'accepted']);
    assert.equal(result.cases[1].result.message, 'The run exceeded its memory limit.');
    assert.equal(opened, i);
    assert.equal(closed, i);
  }
});

test('structured batch answers receive class validation before the next input is sent', async () => {
  const classSignature: ClassSignature = {
    name: 'Counter', constructorParameters: [], methods: [{ name: 'value', parameters: [], returnType: 'int' }],
  };
  const example = { input: '{"constructorArgs":[],"calls":[{"method":"value","args":[]}]}', output: '[2]' };
  const events: string[] = [];
  const judge = createJudge(unexpected, unexpected, () => ({
    async run(_language, _source, _input, options) {
      events.push(options?.classSignature?.name ?? '');
      return { ...completed, returnValue: [false] };
    },
    close() { events.push('close'); },
  }));
  const batch = await judge.evaluateCases({
    language: 'javascript', source: '', classSignature, examples: [example, example], stopOnFailure: true,
  });
  assert.deepEqual(events, ['Counter', 'close']);
  assert.equal(batch.cases[0].verdict, 'runtime_error');
  assert.equal(batch.cases[0].result.failedStep, 1);
});

test('a single example or a failed compile skips the batch entirely', async () => {
  const judge = createJudge(async () => completed, async () => ({
    ok: false, result: { ...completed, status: 'compile_error' },
  }), unexpected);
  const result = await judge.evaluateCases({ language: 'python', source: '', examples: [examples[0]], stopOnFailure: false });
  assert.equal(result.cases[0].verdict, 'accepted');
  const failed = await judge.evaluateCases({ language: 'cpp', source: '', examples, stopOnFailure: true });
  assert.deepEqual(failed.cases, []);
  assert.equal(failed.compileError?.status, 'compile_error');
});
