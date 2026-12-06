import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ClassSequence, ClassSignature } from '../../src/domain.ts';
import type { ProblemDraft } from '../../src/import-domain.ts';
import { createApp } from '../../src/server/app.ts';

const host = '127.0.0.1:4174';
const headers = { host, origin: 'http://' + host };
const classSignature: ClassSignature = {
  name: 'NumberBuffer',
  constructorParameters: [{ name: 'initial', type: 'int[]' }],
  methods: [
    { name: 'append', parameters: [{ name: 'value', type: 'int' }], returnType: 'void' },
    { name: 'values', parameters: [], returnType: 'int[]' },
  ],
};
const sequence: ClassSequence = {
  constructorArgs: [[1]],
  calls: [{ method: 'append', args: [4] }, { method: 'values', args: [] }],
};
const example = { input: JSON.stringify(sequence), output: '[null,[1,4]]' };
const generated = {
  input: JSON.stringify({ ...sequence, constructorArgs: [[]] }), output: '[null,[4]]',
};
const definition = {
  title: 'Number Buffer',
  statement: 'Track a list of integers and return its contents when requested.',
  inputFormat: 'Create the buffer and call the methods in order.',
  outputFormat: 'Return the current buffer from values().',
  difficulty: 'Easy',
  format: 'class',
  classSignature,
  topics: ['Arrays'],
  constraints: [],
  examples: [example],
};

test('previews class design from each source and generates validated cases on request', async (t) => {
  let previews = 0;
  let generations = 0;
  const { app } = createApp({
    databasePath: ':memory:',
    importAgent: {
      provider: 'Codex CLI',
      async complete(instructions, input) {
        assert.match(instructions, /## Class case encoding/);
        if (instructions.startsWith('# Generate test cases')) {
          generations++;
          assert.deepEqual((input as { draft: ProblemDraft }).draft.classSignature, classSignature);
          if (generations === 1) return { cases: [{ ...generated, output: '[null,null,[4]]' }] };
          assert.match(instructions, /one expected result per method call/);
          return {
            cases: [{ ...example, input: JSON.stringify(sequence, null, 2) }, generated],
          };
        }
        previews++;
        if (previews === 1) {
          assert.match(instructions, /user selected Class design/);
          return { ...definition, format: 'stdio' };
        }
        if (previews === 2) assert.match(instructions, /Class design was selected/);
        return definition;
      },
    },
  });
  t.after(() => app.close());
  const post = (action: string, payload: object) => app.inject({
    method: 'POST', url: '/api/import/' + action, headers, payload,
  });
  const prompt = { kind: 'prompt', content: 'Create a NumberBuffer class-design problem.' };
  assert.equal((await post('preview', { source: prompt, format: 'codebase' })).statusCode, 400);
  const created = await post('preview', { source: prompt, format: 'class' });
  assert.equal(created.statusCode, 200, created.body);
  assert.deepEqual(created.json().cases, []);

  for (const source of [
    { kind: 'statement', content: 'Design NumberBuffer. After appending 4 to [1], values() returns [1,4].' },
    { kind: 'file', name: 'buffer.md', content: '# Number Buffer\nAppend 4 to [1] and values() returns [1,4].' },
  ]) {
    for (const format of ['class', 'auto']) {
      const result = await post('preview', { source, format });
      assert.equal(result.statusCode, 200, result.body);
      assert.deepEqual(result.json().classSignature, classSignature);
      assert.deepEqual(result.json().cases, [{ ...example, origin: 'source', visibility: 'sample', approved: false }]);
    }
  }
  assert.equal(previews, 6);
  assert.equal(generations, 0);

  const preview = await post('preview', { source: { kind: 'statement', content: 'Design NumberBuffer.' }, format: 'class' });
  const generatedResult = await post('tests', preview.json());
  assert.equal(generatedResult.statusCode, 200, generatedResult.body);
  assert.deepEqual(generatedResult.json().cases, [{ ...generated, origin: 'generated', visibility: 'sample', approved: false }]);
  assert.equal(generations, 2);
});

test('validates manual class drafts and persists Python workspaces with optional approved tests', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'practice-class-import-'));
  const databasePath = join(directory, 'practice.sqlite');
  const options: Parameters<typeof createApp>[0] = {
    databasePath, importAgent: null,
    run: async (language, _source, input, options) => {
      assert.ok(language === 'python' || language === 'javascript');
      assert.deepEqual(options?.classSignature, classSignature);
      const { constructorArgs, calls } = JSON.parse(input) as ClassSequence;
      const values = [...(constructorArgs[0] as number[])];
      const returnValue = calls.map(({ method, args }) => {
        if (method === 'values') return [...values];
        values.push(Number(args[0]));
        return null;
      });
      return { status: 'completed', durationMs: 1, stdout: '', stderr: '', returnValue };
    },
  };
  const { app } = createApp(options);
  let savedUrl = '';
  try {
    const post = (url: string, payload: object) => app.inject({ method: 'POST', url, headers, payload });
    const manual = await post('/api/import/preview', {
      source: { kind: 'statement', content: 'Design NumberBuffer.' }, format: 'class', manual: true,
    });
    assert.equal(manual.statusCode, 200);
    assert.equal(manual.json().format, 'class');
    assert.equal(manual.json().classSignature.methods.length, 1);
    assert.deepEqual(manual.json().cases, []);
    const base = { ...definition, cases: [] };
    const save = (payload: object) => post('/api/import/problems', payload);
    const newProblem = await save(base);
    assert.equal(newProblem.statusCode, 201, newProblem.body);
    const emptyUrl = '/api/problems/' + newProblem.json().id;
    const empty = await app.inject({ url: emptyUrl, headers });
    assert.equal(empty.json().problem.testCount, 0);
    assert.equal((await post(emptyUrl + '/submit', { source: '' })).statusCode, 422);
    assert.deepEqual((await post(emptyUrl + '/run', { source: '', input: example.input })).json().returnValue, [null, [1, 4]]);

    assert.equal((await save({
      ...base, classSignature: { ...classSignature, methods: Array(2).fill(classSignature.methods[0]) },
    })).statusCode, 400);
    const manualCase = { ...example, origin: 'manual', visibility: 'hidden', approved: true };
    for (const amendment of [
      { input: JSON.stringify({ ...sequence, constructorArgs: [1] }) },
      { input: example.input.replace('append', '__init__') },
      { output: '[null,null,[1,4]]' },
      { output: '[3,[1,4]]' },
      { output: '[null,4]' },
    ]) {
      const invalid = await save({ ...base, cases: [{ ...manualCase, ...amendment }] });
      assert.equal(invalid.statusCode, 400, invalid.body);
    }
    const saved = await save({
      ...base, cases: [{ ...manualCase, approved: false, visibility: 'sample' }, { ...manualCase, ...generated }],
    });
    assert.equal(saved.statusCode, 201, saved.body);
    savedUrl = '/api/problems/' + saved.json().id;
  } finally {
    await app.close();
    t.after(() => rmSync(directory, { recursive: true, force: true }));
  }
  const reopened = createApp(options).app;
  t.after(() => reopened.close());
  const workspace = (await reopened.inject({ url: savedUrl + '?language=python', headers })).json();
  assert.equal(workspace.problem.supportedLanguages, undefined);
  assert.equal(workspace.problem.format, 'class');
  assert.deepEqual(workspace.problem.classSignature, classSignature);
  assert.match(workspace.problem.starter, /class NumberBuffer:[\s\S]+__init__\(self, initial: list\[int\]\)[\s\S]+append\(self, value: int\) -> None/);
  assert.deepEqual(workspace.problem.examples, [example]);
  assert.equal(workspace.problem.testCount, 1);
  const javascript = (await reopened.inject({ url: savedUrl + '?language=javascript', headers })).json();
  assert.equal(javascript.language, undefined);
  assert.match(javascript.problem.starter, /class NumberBuffer \{[\s\S]+constructor\(initial\)[\s\S]+append\(value\)/);
  const cpp = (await reopened.inject({ url: savedUrl + '?language=cpp', headers })).json();
  assert.match(cpp.problem.starter, /class NumberBuffer \{[\s\S]+NumberBuffer\(const std::vector<int>& initial\)/);
  const submit = await reopened.inject({ method: 'POST', url: savedUrl + '/submit?language=javascript', headers, payload: { source: '' } });
  assert.equal(submit.json().language, 'javascript');
  assert.equal(submit.json().status, 'accepted');
  assert.equal(submit.json().passed, 1);
});
