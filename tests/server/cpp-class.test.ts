import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ClassSignature } from '../../src/domain.ts';
import { createApp } from '../../src/server/app.ts';
import { openStore } from '../../src/server/store.ts';

const host = '127.0.0.1:4174';
const headers = { host, origin: 'http://' + host };
const minStack = '/api/problems/min-stack';

test('passes class metadata to one C++ compilation per batch and surfaces compiler errors', async (t) => {
  let compilations = 0;
  let runs = 0;
  const { app } = createApp({
    databasePath: ':memory:',
    importAgent: null,
    compile: async (source, signature, classSignature) => {
      compilations++;
      assert.equal(signature, undefined);
      assert.equal(classSignature?.name, 'MinStack');
      if (source === 'invalid') return {
        ok: false, result: { status: 'compile_error', stdout: '', stderr: 'method has the wrong return type', durationMs: 1 },
      };
      return { ok: true, executable: 'compiled class', stderr: '', durationMs: 2 };
    },
    run: async (language, _source, input, options) => {
      runs++;
      assert.equal(language, 'cpp');
      assert.equal(options?.executable, 'compiled class');
      assert.equal(options.classSignature?.name, 'MinStack');
      const { calls } = JSON.parse(input);
      const stack: number[] = [];
      const values = calls.map(({ method, args }: { method: string; args: number[] }) => {
        if (method === 'push') stack.push(args[0]);
        if (method === 'pop') stack.pop();
        if (method === 'top') return stack.at(-1);
        if (method === 'getMin') return Math.min(...stack);
        return null;
      });
      return { status: 'completed', stdout: '', stderr: '', returnValue: values, durationMs: 3 };
    },
  });
  t.after(() => app.close());
  const post = (action: string, source: string, input?: string) => app.inject({
    method: 'POST', url: minStack + '/' + action + '?language=cpp', headers, payload: { source, input },
  });
  const workspace = (await app.inject({ url: minStack + '?language=cpp', headers })).json();
  assert.equal(workspace.language, undefined);
  assert.match(workspace.problem.starter, /class MinStack \{[\s\S]+void push\(int val\)/);
  const invalidInput = JSON.stringify({ constructorArgs: [], calls: [{ method: 'push', args: [2147483648] }] });
  const invalid = await post('run', 'correct', invalidInput);
  assert.equal(invalid.statusCode, 400);
  assert.match(invalid.json().message, /32 bits/);
  assert.equal(compilations, 0);
  assert.equal(runs, 0);

  const compileError = (await post('run-all', 'invalid')).json();
  assert.equal(compileError.compileError.status, 'compile_error');
  assert.deepEqual(compileError.cases, []);
  assert.equal(compilations, 1);
  assert.equal(runs, 0);

  const batch = (await post('run-all', 'correct')).json();
  assert.deepEqual(batch.cases.map(({ passed }: { passed: boolean }) => passed), [true, true]);
  assert.equal(compilations, 2);
  assert.equal(runs, 2);
  const submitted = (await post('submit', 'correct')).json();
  assert.equal(submitted.language, 'cpp');
  assert.equal(submitted.status, 'accepted');
  assert.equal(submitted.passed, 4);
  assert.equal(compilations, 3);
  assert.equal(runs, 6);
});

test('preserves old class imports with larger integers in Python and JavaScript', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'practice-cpp-class-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const databasePath = join(directory, 'practice.sqlite');
  const classSignature: ClassSignature = {
    name: 'Counter', constructorParameters: [{ name: 'initial', type: 'int' }],
    methods: [{ name: 'read', parameters: [], returnType: 'int' }],
  };
  const example = {
    input: '{"constructorArgs":[2147483648],"calls":[{"method":"read","args":[]}]}',
    output: '[2147483648]',
  };
  const store = openStore(databasePath);
  store.addProblem({
    id: 'legacy-counter', title: 'Counter', statement: 'Store a count.', classSignature,
    inputFormat: '', outputFormat: '', difficulty: 'Easy', topics: [], constraints: [],
    starters: { python: 'class Counter: pass' }, examples: [], testCases: [example], hidden: [],
  });
  store.close();
  const { app } = createApp({ databasePath, importAgent: null });
  try {
    const url = '/api/problems/legacy-counter';
    const opened = (await app.inject({ url: url + '?language=cpp', headers })).json();
    assert.equal(opened.language, 'python');
    assert.deepEqual(opened.problem.supportedLanguages, ['python', 'javascript']);
    assert.equal(opened.problem.hidden, undefined);
    const unsupported = await app.inject({
      method: 'POST', url: url + '/submit?language=cpp', headers, payload: { source: '' },
    });
    assert.equal(unsupported.statusCode, 400);
    const imported = await app.inject({
      method: 'POST', url: '/api/import/problems', headers,
      payload: {
        title: 'Counter', statement: 'Store a count.', format: 'class', classSignature,
        inputFormat: '', outputFormat: '', difficulty: 'Easy', topics: [], constraints: [],
        cases: [{ ...example, approved: true, origin: 'manual', visibility: 'sample' }],
      },
    });
    assert.equal(imported.statusCode, 400);
    assert.match(imported.json().message, /32 bits/);
  } finally {
    await app.close();
  }
});
