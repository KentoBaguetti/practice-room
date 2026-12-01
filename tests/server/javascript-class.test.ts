import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { javascriptClassBinding } from '../../src/domain.ts';
import { javascriptClassStarter } from '../../src/server/solution-starters.ts';
import type { ClassSequence, ClassSignature } from '../../src/domain.ts';

const bootstrap = fileURLToPath(new URL('../../src/server/javascript-bootstrap.mjs', import.meta.url));
const classSignature: ClassSignature = {
  name: 'Buffer',
  constructorParameters: [{ name: 'root', type: 'TreeNode' }],
  methods: [
    { name: 'append', parameters: [{ name: 'list', type: 'ListNode' }], returnType: 'void' },
    { name: 'values', parameters: [], returnType: 'int[]' },
  ],
};
const sequence: ClassSequence = {
  constructorArgs: [[4, 2]],
  calls: [{ method: 'values', args: [] }, { method: 'append', args: [[1, 3]] }, { method: 'values', args: [] }],
};
const source = `class Buffer {
  constructor(root) {
    if (!(root instanceof TreeNode)) throw new Error('missing TreeNode');
    this.items = [root.val, root.left.val];
  }
  append(list) {
    if (!(list instanceof ListNode)) throw new Error('missing ListNode');
    console.log('appending', list.val);
    while (list) {
      this.items.push(list.val);
      list = list.next;
    }
  }
  values() { return this.items; }
}`;

function execute(code: string, input = sequence, signature = classSignature) {
  const directory = mkdtempSync(join(tmpdir(), 'practice-js-test-'));
  try {
    const result = spawnSync(process.execPath, [bootstrap], {
      input: JSON.stringify({ source: code, input: JSON.stringify(input), classSignature: signature, classBinding: javascriptClassBinding(signature.name) }) + '\n',
      env: { ...process.env, TMPDIR: directory },
      encoding: 'utf8',
      timeout: 5000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    return { outcome: JSON.parse(result.stdout), console: result.stderr };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test('JavaScript calls share an instance and snapshot returned arrays at each step', () => {
  const first = execute(source);
  assert.deepEqual(first.outcome, { outputs: [[4, 2], null, [4, 2, 1, 3]] });
  assert.match(first.console, /appending 1/);
  assert.deepEqual(execute(source).outcome, first.outcome);
});

test('JavaScript reports constructor failures, method failures, and invalid returns at their step', () => {
  const constructor = execute(source.replace('this.items = [root.val, root.left.val];', 'throw new Error("constructor failed");'));
  assert.deepEqual(constructor.outcome, { outputs: [], failedStep: 0 });
  assert.match(constructor.console, /constructor failed/);

  for (const implementation of ['throw new Error("method failed");', 'return NaN;', 'return [];']) {
    const method = execute(source.replace('console.log(\'appending\', list.val);', implementation));
    assert.deepEqual(method.outcome, { outputs: [[4, 2]], failedStep: 2 });
    assert.match(method.console, /method failed|must not return a value/);
  }
  const invalidArray = execute(source.replace('return this.items;', 'return [, 1];'));
  assert.deepEqual(invalidArray.outcome, { outputs: [], failedStep: 1 });
  assert.match(invalidArray.console, /must return a value of type int\[\]/);
});

test('JavaScript starters handle class and parameter names reserved by JavaScript', () => {
  const signature: ClassSignature = {
    name: 'interface',
    constructorParameters: [{ name: 'implements', type: 'int' }],
    methods: [{ name: 'interface', parameters: [], returnType: 'int' }],
  };
  const starter = javascriptClassStarter(signature);
  assert.match(starter, /class _interface \{[\s\S]*constructor\(_implements\)/);
  const result = execute(starter, { constructorArgs: [2], calls: [] }, signature);
  assert.deepEqual(result.outcome, { outputs: [] });
});
