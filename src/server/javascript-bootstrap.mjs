import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { closeSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const solutionFile = '/tmp/solution.cjs';
const inputFile = '/tmp/input';

class TreeNode {
  constructor(val = 0, left = null, right = null) {
    this.val = val;
    this.left = left;
    this.right = right;
  }
}

class ListNode {
  constructor(val = 0, next = null) {
    this.val = val;
    this.next = next;
  }
}

function treeFromLevelOrder(values) {
  if (!values?.length || values[0] === null) return null;
  const root = new TreeNode(values[0]);
  const parents = [root];
  let next = 1;
  for (let index = 0; index < parents.length && next < values.length; index++) {
    const parent = parents[index];
    for (const side of ['left', 'right']) {
      const value = values[next++];
      if (value == null) continue;
      parent[side] = new TreeNode(value);
      parents.push(parent[side]);
    }
  }
  return root;
}

function convertArgument(value, type) {
  if (type === 'TreeNode') return treeFromLevelOrder(value);
  if (type === 'ListNode') return (value ?? []).reduceRight((next, val) => new ListNode(val, next), null);
  return value;
}

function invoke(signature) {
  const { name, parameters, style } = signature;
  const parameterTypes = parameters.map(({ type }) => type);
  if (parameterTypes.includes('TreeNode')) globalThis.TreeNode = TreeNode;
  if (parameterTypes.includes('ListNode')) globalThis.ListNode = ListNode;
  const args = JSON.parse(readFileSync(0, 'utf8')).map((value, index) => convertArgument(value, parameterTypes[index]));
  const exported = createRequire(import.meta.url)(solutionFile);
  const methodStyle = style === 'solution';
  if (typeof exported !== 'function') {
    throw new TypeError(methodStyle ? 'Define the Solution class.' : 'Define the function ' + name + '.');
  }
  const instance = methodStyle ? new exported() : undefined;
  const method = methodStyle ? instance[name] : exported;
  if (typeof method !== 'function') throw new TypeError('Define the method Solution.' + name + '.');
  const value = JSON.stringify(method.apply(instance, args));
  if (value === undefined) throw new TypeError('Return a value from ' + name + '.');
  writeFileSync(3, value);
}

async function run() {
  const reader = createInterface({ input: process.stdin });
  const [line] = await once(reader, 'line');
  reader.close();
  process.stdin.pause();

  const { source, input, entrypoint, signature } = JSON.parse(line);
  const exportName = signature?.style === 'solution' ? 'Solution' : entrypoint;
  const exportFunction = exportName
    ? '\n;module.exports = typeof ' + exportName + ' === "function" ? ' + exportName + ' : undefined;\n'
    : '';
  writeFileSync(solutionFile, source + exportFunction);
  writeFileSync(inputFile, input);

  const stdin = openSync(inputFile, 'r');
  try {
    // In function mode fd 3 carries the return, and console output goes to stderr.
    const child = entrypoint
      ? spawnSync(process.execPath, [
        fileURLToPath(import.meta.url), '--invoke', JSON.stringify(signature),
      ], { stdio: [stdin, 2, 2, 1] })
      : spawnSync(process.execPath, [solutionFile], { stdio: [stdin, 'inherit', 'inherit'] });
    if (child.error) throw child.error;
    process.exitCode = child.status ?? 1;
  } finally {
    closeSync(stdin);
  }
}

if (process.argv[2] === '--invoke') invoke(JSON.parse(process.argv[3]));
else await run();
