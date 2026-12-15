import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { MAX_IMPORT_BYTES } from '../../src/import-domain.ts';
import type { ProblemDraft } from '../../src/import-domain.ts';
import { createApp } from '../../src/server/app.ts';
import { openStore } from '../../src/server/store.ts';

const host = '127.0.0.1:4174';
const headers = { host, origin: 'http://' + host };
const definition = {
  title: 'Double a number',
  statement: 'Return twice the given integer.',
  inputFormat: 'One integer.',
  outputFormat: 'The doubled integer.',
  difficulty: 'Easy',
  format: 'function',
  signature: { name: 'doubleIt', parameters: [{ name: 'value', type: 'int' }], returnType: 'int' },
  topics: ['Arithmetic'],
  constraints: [],
  examples: [{ input: '[2]', output: '4' }],
};
const source = { kind: 'file', name: 'double.md', content: '# Double a number\nWhen the input is 2, return 4.' };

test('retains source examples and generates unchecked tests only on explicit request', async (t) => {
  const calls: Array<{ instructions: string; input: unknown; model?: string }> = [];
  const { app } = createApp({
    databasePath: ':memory:',
    importAgent: {
      provider: 'Codex CLI',
      async models() { return [{ id: 'selected-model', name: 'Selected model' }]; },
      async complete(instructions, input, model) {
        calls.push({ instructions, input, model });
        if (instructions.startsWith('# Generate test cases')) return {
          cases: [{ input: '[0]', output: '0', approved: true, visibility: 'hidden' }],
        };
        return { ...definition, examples: [{ ...definition.examples[0], approved: true }] };
      },
    },
    run: async (_language, _code, input) => {
      const [value] = JSON.parse(input);
      return { status: 'completed', stdout: '', stderr: '', durationMs: 1, returnValue: value * 2 };
    },
  });
  t.after(() => app.close());
  const status = await app.inject({ url: '/api/import/status', headers });
  assert.deepEqual(status.json(), { provider: 'Codex CLI', models: [{ id: 'selected-model', name: 'Selected model' }] });
  const previewRoute = { method: 'POST' as const, url: '/api/import/preview', headers };
  const invalidModel = await app.inject({ ...previewRoute, payload: { source, model: '--invalid' } });
  assert.equal(invalidModel.statusCode, 400);
  assert.equal(calls.length, 0);
  const preview = await app.inject({ ...previewRoute, payload: { source, model: 'selected-model' } });
  assert.equal(preview.statusCode, 200, preview.body);
  const draft = preview.json<ProblemDraft>();
  assert.deepEqual(draft.cases, [{ input: '[2]', output: '4', origin: 'source', visibility: 'sample', approved: false }]);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].input, source);
  assert.equal(calls[0].model, 'selected-model');

  const noTests = await app.inject({ method: 'POST', url: '/api/import/problems', headers, payload: draft });
  assert.equal(noTests.statusCode, 201);
  const workspaceUrl = '/api/problems/' + noTests.json().id;
  const workspace = (await app.inject({ url: workspaceUrl, headers })).json();
  assert.equal(workspace.problem.testCount, 0);
  assert.deepEqual(workspace.problem.examples, definition.examples);
  const run = await app.inject({ method: 'POST', url: workspaceUrl + '/run', headers, payload: { source: '', input: '[6]' } });
  assert.equal(run.json().returnValue, 12);
  const submit = await app.inject({ method: 'POST', url: workspaceUrl + '/submit', headers, payload: { source: '' } });
  assert.equal(submit.statusCode, 422);
  assert.equal(calls.length, 1);

  const generated = await app.inject({ method: 'POST', url: '/api/import/tests', headers, payload: { ...draft, model: 'another-model' } });
  assert.equal(generated.statusCode, 200, generated.body);
  assert.deepEqual(generated.json().cases, [{ input: '[0]', output: '0', origin: 'generated', visibility: 'sample', approved: false }]);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].model, 'another-model');

  const generatedCase = generated.json().cases[0];
  const withExample = await app.inject({
    method: 'POST', url: '/api/import/problems', headers, payload: { ...draft, cases: [...draft.cases, generatedCase] },
  });
  assert.equal(withExample.statusCode, 201);
  const exampleUrl = '/api/problems/' + withExample.json().id;
  const exampleWorkspace = (await app.inject({ url: exampleUrl, headers })).json();
  assert.equal(exampleWorkspace.problem.testCount, 0);
  assert.deepEqual(exampleWorkspace.problem.examples, [...definition.examples, { input: '[0]', output: '0' }]);
  const approve = { method: 'POST' as const, url: exampleUrl + '/approve-examples', headers };
  assert.equal((await app.inject(approve)).json().testCount, 2);
  assert.equal((await app.inject(approve)).json().testCount, 2);
  assert.equal((await app.inject({ url: exampleUrl, headers })).json().problem.testCount, 2);
  const approvedSubmission = await app.inject({ method: 'POST', url: exampleUrl + '/submit', headers, payload: { source: '' } });
  assert.equal(approvedSubmission.json().status, 'accepted');
  assert.equal(approvedSubmission.json().passed, 2);

  draft.cases.push({ ...generatedCase, approved: true, visibility: 'hidden' });
  const saved = await app.inject({ method: 'POST', url: '/api/import/problems', headers, payload: draft });
  const savedUrl = '/api/problems/' + saved.json().id;
  const savedWorkspace = (await app.inject({ url: savedUrl, headers })).json();
  assert.equal(savedWorkspace.problem.testCount, 1);
  assert.deepEqual(savedWorkspace.problem.examples, definition.examples);
  assert.equal(savedWorkspace.problem.testCases, undefined);
  assert.equal(savedWorkspace.problem.hidden, undefined);
  const existingApproval = await app.inject({ ...approve, url: savedUrl + '/approve-examples' });
  assert.equal(existingApproval.json().testCount, 1);
  const judged = await app.inject({ method: 'POST', url: savedUrl + '/submit', headers, payload: { source: '' } });
  assert.equal(judged.json().status, 'accepted');
  assert.equal(judged.json().passed, 1);
});

test('honors explicit Function signature for generated and manual drafts', async (t) => {
  const prompts: string[] = [];
  const { app } = createApp({
    databasePath: ':memory:',
    importAgent: {
      provider: 'Codex CLI',
      async complete(instructions) {
        prompts.push(instructions);
        return prompts.length === 1 ? { ...definition, format: 'class' } : definition;
      },
    },
  });
  t.after(() => app.close());

  for (const input of [source, { kind: 'statement', content: 'Return twice the integer.' },
    { kind: 'prompt', content: 'Create an exercise about doubling an integer.' }]) {
    for (const manual of [false, true]) {
      const preview = await app.inject({
        method: 'POST', url: '/api/import/preview', headers, payload: { source: input, format: 'function', manual },
      });
      assert.equal(preview.statusCode, 200, preview.body);
      const draft = preview.json<ProblemDraft>();
      assert.equal(draft.format, 'function');
      assert.ok(draft.signature);
      assert.equal(draft.classSignature, undefined);
      if (!manual) assert.deepEqual(draft.signature, definition.signature);
    }
  }
  assert.equal(prompts.length, 4);
  assert.match(prompts[0], /user selected Function signature/);
  assert.match(prompts[1], /Function signature was selected/);
});

test('retries a malformed prompt draft without publishing suggested examples', async (t) => {
  let attempts = 0;
  const { app } = createApp({
    databasePath: ':memory:',
    importAgent: {
      provider: 'model.local',
      async complete() { return ++attempts === 1 ? { invalid: true } : definition; },
    },
  });
  t.after(() => app.close());
  const result = await app.inject({
    method: 'POST', url: '/api/import/preview', headers, payload: { source: { kind: 'prompt', content: 'Write a problem.' } },
  });
  assert.equal(result.statusCode, 200);
  assert.equal(attempts, 2);
  assert.deepEqual(result.json().cases, []);
});

test('supports manual import without a provider and validates files and return values', async (t) => {
  const { app } = createApp({ databasePath: ':memory:', importAgent: null });
  t.after(() => app.close());
  const request = { method: 'POST' as const, url: '/api/import/preview', headers };
  assert.equal((await app.inject({ ...request, payload: { source } })).statusCode, 503);
  const manual = await app.inject({ ...request, payload: { source, manual: true } });
  assert.equal(manual.statusCode, 200);
  assert.equal(manual.json().title, 'double');
  const previewTitle = async (content: string) => (await app.inject({
    ...request, payload: { source: { kind: 'statement', content }, manual: true },
  })).json().title;
  const sentence = 'Return the first even number in a list.';
  assert.equal(await previewTitle(sentence), sentence);
  assert.equal(await previewTitle('word '.repeat(23) + 'longword'), 'word '.repeat(23).trimEnd());
  assert.equal(await previewTitle('🌍'.repeat(31)), '🌍'.repeat(30));
  assert.equal(manual.json().format, 'function');
  assert.equal(manual.json().signature.name, 'solve');
  assert.match(manual.json().statement, /When the input is 2, return 4/);
  for (const file of [{ ...source, name: 'double.pdf' }, { ...source, content: 'x'.repeat(MAX_IMPORT_BYTES + 1) }]) {
    assert.equal((await app.inject({ ...request, payload: { source: file, manual: true } })).statusCode, 400);
  }
  const invalid = await app.inject({
    method: 'POST', url: '/api/import/problems', headers,
    payload: { ...definition, cases: [{ input: '[2]', output: '[4]', origin: 'manual', visibility: 'sample', approved: true }] },
  });
  assert.equal(invalid.statusCode, 400);
  assert.match(invalid.json().message, /expected return value of type int/);
});

test('imports persist after restart and a v1 database retains its existing draft', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'practice-import-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const databasePath = join(dir, 'practice.sqlite');
  const legacy = new DatabaseSync(databasePath);
  legacy.exec(`
    CREATE TABLE drafts (problem_id TEXT, language TEXT, source TEXT, updated_at TEXT, PRIMARY KEY (problem_id, language));
    CREATE TABLE submissions (
      id INTEGER PRIMARY KEY, problem_id TEXT, language TEXT, source TEXT, status TEXT,
      passed INTEGER DEFAULT 0, total INTEGER, created_at TEXT, duration_ms INTEGER
    );
    INSERT INTO drafts VALUES ('pair-sum', 'python', '# existing draft', '2026-11-30T00:00:00Z');
    PRAGMA user_version = 1;
  `);
  legacy.close();
  const { app } = createApp({ databasePath, importAgent: null });
  let id = '';
  try {
    const saved = await app.inject({
      method: 'POST', url: '/api/import/problems', headers, payload: { ...definition, cases: [] },
    });
    assert.equal(saved.statusCode, 201, saved.body);
    assert.equal((await app.inject({ url: '/api/problems/pair-sum', headers })).json().legacyDraft, '# existing draft');
    id = saved.json().id;
  } finally {
    await app.close();
  }
  const reopened = createApp({ databasePath, importAgent: null }).app;
  try {
    const all = await reopened.inject({ url: '/api/problems', headers });
    assert(all.json().some((problem: { id: string }) => problem.id === id));
    const cpp = (await reopened.inject({ url: '/api/problems/' + id + '?language=cpp', headers })).json();
    assert.equal(cpp.problem.title, definition.title);
    assert.match(cpp.problem.starter, /int doubleIt\(int value\)/);
  } finally {
    await reopened.close();
  }
});

test('deleting a library problem removes its history and stays deleted after restart', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'practice-delete-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const databasePath = join(dir, 'practice.sqlite');
  const options = {
    databasePath, importAgent: null,
    run: async () => ({ status: 'completed' as const, stdout: '', stderr: '', durationMs: 1, returnValue: 4 }),
  };
  const { app } = createApp(options);
  const request = { headers };
  const post = { ...request, method: 'POST' as const };
  const source = { source: 'def doubleIt(value): return value * 2' };
  let importedId: string;
  try {
    const created = await app.inject({
      ...post, url: '/api/import/problems',
      payload: { ...definition, cases: [{ ...definition.examples[0], origin: 'manual', visibility: 'sample', approved: true }] },
    });
    assert.equal(created.statusCode, 201, created.body);
    importedId = created.json().id;
    const imported = '/api/problems/' + importedId;
    for (const id of [imported, '/api/problems/pair-sum']) {
      const saved = await app.inject({ ...request, method: 'PUT', url: id + '/draft?language=javascript', payload: source });
      assert.equal(saved.statusCode, 200, saved.body);
      const submitted = await app.inject({ ...post, url: id + '/submit', payload: source });
      assert.equal(submitted.statusCode, 200, submitted.body);
      const rejected = await app.inject({ method: 'DELETE', url: id, headers: { host, origin: 'https://example.org' } });
      assert.equal(rejected.statusCode, 403);
      assert.equal((await app.inject({ ...request, url: id })).statusCode, 200);
      assert.equal((await app.inject({ ...request, url: id, method: 'DELETE' })).statusCode, 200);
      assert.equal((await app.inject({ ...request, url: id })).statusCode, 404);
      assert.equal((await app.inject({ ...request, method: 'PUT', url: id + '/draft', payload: source })).statusCode, 404);
    }
  } finally {
    await app.close();
  }

  const reopened = createApp(options).app;
  try {
    const remaining = (await reopened.inject({ ...request, url: '/api/problems' })).json();
    assert.ok(remaining.some((problem: { id: string }) => problem.id === 'two-sum'));
    assert.ok(!remaining.some((problem: { id: string }) => problem.id === importedId || problem.id === 'pair-sum'));
    assert.equal((await reopened.inject({ ...request, url: '/api/problems/pair-sum' })).statusCode, 404);
  } finally {
    await reopened.close();
  }

  const db = new DatabaseSync(databasePath);
  try {
    assert.deepEqual(readdirSync(join(dir, 'question-bank')), []);
    assert.equal(db.prepare('SELECT count(*) AS n FROM drafts').get()?.n, 0);
    assert.equal(db.prepare('SELECT count(*) AS n FROM submissions').get()?.n, 0);
  } finally {
    db.close();
  }
});

test('imports and runs node and structured arguments without treating them as integer arrays', async (t) => {
  const parameters = [
    { name: 'root', type: 'TreeNode' },
    { name: 'head', type: 'ListNode' },
    { name: 'words', type: 'string[][]' },
    { name: 'enabled', type: 'bool' },
    { name: 'weight', type: 'number' },
    { name: 'options', type: 'json' },
  ];
  const signature = { name: 'inspectInput', parameters, returnType: 'int' };
  const input: unknown[] = [[1, null, 2, 3], [4, 5], [['café'], []], true, 0.5, { edges: [[0, 1]], label: null }];
  const { app } = createApp({
    databasePath: ':memory:',
    importAgent: {
      provider: 'Codex CLI',
      async complete(instructions) {
        if (instructions.startsWith('# Generate test cases')) return { cases: [{ input: JSON.stringify(input), output: '7' }] };
        assert.match(instructions, /^# Practice Room problem import/);
        assert.match(instructions, /TreeNode.*binary tree/s);
        assert.match(instructions, /Do not generate class definitions, starter code, or solution code/);
        return { ...definition, signature };
      },
    },
    run: async (_language, _source, serialized, options) => {
      assert.deepEqual(JSON.parse(serialized), input);
      assert.deepEqual(options?.signature, { ...signature, style: 'solution' });
      return { status: 'completed', stdout: '', stderr: '', durationMs: 1, returnValue: 7 };
    },
  });
  t.after(() => app.close());
  const post = { method: 'POST' as const, headers };
  const preview = await app.inject({
    ...post, url: '/api/import/preview',
    payload: { source: { kind: 'prompt', content: 'Create a tree and linked list exercise with structured arguments.' } },
  });
  assert.equal(preview.statusCode, 200, preview.body);
  const draft = preview.json<ProblemDraft>();
  assert.deepEqual(draft.signature, signature);
  const tests = await app.inject({ ...post, url: '/api/import/tests', payload: draft });
  assert.equal(tests.statusCode, 200, tests.body);
  const saved = await app.inject({
    ...post, url: '/api/import/problems', payload: { ...draft, cases: tests.json().cases },
  });
  assert.equal(saved.statusCode, 201, saved.body);
  const workspace = '/api/problems/' + saved.json().id;
  const details = await app.inject({ url: workspace + '?language=cpp', headers });
  assert.match(details.json().problem.starter, /struct TreeNode.*struct ListNode.*class Solution/s);
  assert.match(details.json().problem.starter, /TreeNode\* root, ListNode\* head, const std::vector<std::vector<std::string>>& words/);
  const python = await app.inject({ url: workspace, headers });
  assert.match(python.json().problem.starter, /# class TreeNode:.*class Solution:.*def inspectInput\(self, root: TreeNode/s);
  const javascript = await app.inject({ url: workspace + '?language=javascript', headers });
  assert.match(javascript.json().problem.starter, /class Solution.*@param \{TreeNode \| null\} root/s);
  const run = (value: unknown) => app.inject({
    ...post, url: workspace + '/run?language=cpp', payload: { source: '', input: JSON.stringify(value) },
  });
  assert.equal((await run(input)).json().returnValue, 7);
  assert.equal((await run([[1, null, null, 2], ...input.slice(1)])).statusCode, 400);
  assert.equal((await run([[2147483648], ...input.slice(1)])).statusCode, 400);
  const invalidList = input.with(1, [1, null]);
  assert.equal((await run(invalidList)).statusCode, 400);
  assert.equal((await run(input.with(2, [[42]]))).statusCode, 400);
  assert.equal((await run(input.with(3, 1))).statusCode, 400);
});

test('imports graph nodes and whole graphs with distinct input contracts', async (t) => {
  const root = { values: [10, 20], adjacency: [[1, 1], [0]], root: 0 };
  const graph = { adjacency: [[1], [0], []] };
  const args = JSON.stringify([root, graph]);
  const signature = {
    name: 'countVertices', returnType: 'int',
    parameters: [{ name: 'root', type: 'GraphNode' }, { name: 'graph', type: 'Graph' }],
  };
  const { app } = createApp({
    databasePath: ':memory:',
    importAgent: {
      provider: 'Codex CLI',
      async complete(instructions) {
        assert.match(instructions, /GraphNode.*Graph/);
        return { ...definition, signature, examples: [{ input: args, output: '3' }] };
      },
    },
    run: async (_language, _source, input) => {
      assert.equal(input, args);
      return { status: 'completed', stdout: '', stderr: '', durationMs: 1, returnValue: 3 };
    },
  });
  t.after(() => app.close());
  const post = { method: 'POST' as const, headers };
  const preview = await app.inject({ ...post, url: '/api/import/preview', payload: { source } });
  assert.equal(preview.statusCode, 200, preview.body);
  const draft = preview.json<ProblemDraft>();
  const saved = await app.inject({ ...post, url: '/api/import/problems', payload: draft });
  assert.equal(saved.statusCode, 201, saved.body);
  const path = '/api/problems/' + saved.json().id;
  const details = await app.inject({ url: path + '?language=cpp', headers });
  assert.match(details.json().problem.starter, /struct GraphNode.*struct Graph.*countVertices\(GraphNode\* root, Graph graph\)/s);
  const run = (input: string) => app.inject({ ...post, url: path + '/run', payload: { source: '', input } });
  assert.equal((await run(args)).json().returnValue, 3);
  for (const values of [
    [{ ...root, root: -1 }, graph],
    [{ ...root, adjacency: [[2], []] }, graph],
    [{ ...root, values: [10] }, graph],
    [root, { adjacency: [[1]] }],
    [root, { adjacency: [[]], weights: [2] }],
  ]) {
    assert.equal((await run(JSON.stringify(values))).statusCode, 400);
  }
});

test('retries an all-duplicate batch and drops duplicates within fresh generated cases', async (t) => {
  let attempts = 0;
  const { app } = createApp({
    databasePath: ':memory:',
    importAgent: {
      provider: 'Codex CLI',
      async complete(instructions) {
        assert.match(instructions, /^# Generate test cases/);
        assert.match(instructions, /## Function case encoding/);
        attempts++;
        if (attempts === 1) return { cases: [{ input: '[ 2 ]', output: '4' }] };
        assert.match(instructions, /duplicate existing cases/);
        return { cases: [
          { input: '[2]', output: '4' }, { input: '[3]', output: '6' }, { input: '[ 3 ]', output: '6' },
        ] };
      },
    },
  });
  t.after(() => app.close());
  const response = await app.inject({
    method: 'POST', url: '/api/import/tests', headers,
    payload: {
      ...definition,
      cases: [{ ...definition.examples[0], origin: 'source', visibility: 'sample', approved: false }],
    },
  });
  assert.equal(response.statusCode, 200, response.body);
  assert.deepEqual(response.json().cases, [
    { input: '[3]', output: '6', origin: 'generated', visibility: 'sample', approved: false },
  ]);
  assert.equal(attempts, 2);
});

test('publishes canonical topics for legacy problems and new imports', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'practice-topics-'));
  const databasePath = join(directory, 'practice.sqlite');
  const rawTopics = ['Array', 'Arrays', 'hash table', 'Hash Map', 'Two Pointers', 'two pointers'];
  const normalized = ['Arrays', 'Hash maps', 'Two Pointers'];
  const store = openStore(databasePath);
  store.addProblem({
    id: 'legacy-topics', title: 'Legacy topics', difficulty: 'Easy', statement: 'Try this.',
    topics: rawTopics, inputFormat: '', outputFormat: '', constraints: [], examples: [], hidden: [],
    starters: { python: '' },
  });
  store.close();

  const { app } = createApp({ databasePath, importAgent: null });
  t.after(async () => {
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const { examples, ...fields } = definition;
  const created = await app.inject({
    method: 'POST', url: '/api/import/problems', headers,
    payload: { ...fields, topics: rawTopics, cases: [] },
  });
  assert.equal(created.statusCode, 201, created.body);

  const library = (await app.inject({ url: '/api/problems', headers })).json();
  for (const id of ['legacy-topics', created.json().id]) {
    assert.deepEqual(library.find((problem: { id: string }) => problem.id === id)?.topics, normalized);
    const workspace = await app.inject({ url: '/api/problems/' + id, headers });
    assert.equal(workspace.statusCode, 200, workspace.body);
    assert.deepEqual(workspace.json().problem.topics, normalized);
  }
});

test('rejects standard-input drafts from Codex and direct saves', async (t) => {
  let calls = 0;
  const legacy = { ...definition, format: 'stdio', signature: null, examples: [] };
  const { app } = createApp({
    databasePath: ':memory:',
    importAgent: { provider: 'Codex CLI', async complete() { calls++; return legacy; } },
  });
  t.after(() => app.close());
  const preview = await app.inject({
    method: 'POST', url: '/api/import/preview', headers,
    payload: { source: { kind: 'prompt', content: 'Write a number exercise.' } },
  });
  assert.equal(preview.statusCode, 502);
  assert.equal(calls, 2);
  const save = await app.inject({
    method: 'POST', url: '/api/import/problems', headers, payload: { ...legacy, cases: [] },
  });
  assert.equal(save.statusCode, 400);
  assert.match(save.json().message, /function signature/);
});

test('imports nested integer array returns with typed starters in all languages', async (t) => {
  const { app } = createApp({ databasePath: ':memory:', importAgent: null });
  t.after(() => app.close());
  const payload = {
    ...definition, title: 'Triplets',
    signature: { name: 'triplets', parameters: [{ name: 'nums', type: 'int[]' }], returnType: 'int[][]' },
    cases: [{ input: '[[0,0,0]]', output: '[[0,0,0]]', origin: 'manual', visibility: 'sample', approved: true }],
  };
  const saved = await app.inject({ method: 'POST', url: '/api/import/problems', headers, payload });
  assert.equal(saved.statusCode, 201, saved.body);
  for (const [language, type] of [['python', /list\[list\[int\]\]/], ['javascript', /number\[\]\[\]/], ['cpp', /std::vector<std::vector<int>>/]] as const) {
    const result = await app.inject({ url: '/api/problems/' + saved.json().id + '?language=' + language, headers });
    assert.equal(result.statusCode, 200, result.body);
    assert.equal(result.json().problem.signature.returnType, 'int[][]');
    assert.match(result.json().problem.starter, type);
  }
  payload.cases[0].output = '[0,0,0]';
  const invalid = await app.inject({ method: 'POST', url: '/api/import/problems', headers, payload });
  assert.equal(invalid.statusCode, 400);
});
