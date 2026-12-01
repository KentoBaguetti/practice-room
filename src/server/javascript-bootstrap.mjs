import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createInterface } from 'node:readline';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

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

class GraphNode {
  constructor(val = 0, neighbors = []) {
    this.val = val;
    this.neighbors = neighbors;
  }
}

class Graph {
  constructor(adjacency = []) {
    this.adjacency = adjacency;
  }
}

function graphNodeFromAdjacency(value) {
  if (value === null) return null;
  const nodes = value.values.map((val) => new GraphNode(val));
  value.adjacency.forEach((indices, index) => {
    nodes[index].neighbors = indices.map((neighbor) => nodes[neighbor]);
  });
  return nodes[value.root];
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
  if (type === 'GraphNode') return graphNodeFromAdjacency(value);
  if (type === 'Graph') return new Graph(value.adjacency);
  return value;
}

function provideTypes(parameters) {
  const parameterTypes = new Set(parameters.map(({ type }) => type));
  for (const [type, definition] of Object.entries({ TreeNode, ListNode, GraphNode, Graph })) {
    if (parameterTypes.has(type)) globalThis[type] = definition;
  }
}

function convertArguments(values, parameters) {
  return values.map((value, index) => convertArgument(value, parameters[index].type));
}

function invoke(solutionFile, signature) {
  const { name, parameters, style } = signature;
  provideTypes(parameters);
  const args = convertArguments(JSON.parse(readFileSync(0, 'utf8')), parameters);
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

function snapshot(value, { name, returnType }) {
  if (returnType === 'void' && (value === undefined || value === null)) return null;
  if (returnType === 'int' && Number.isSafeInteger(value)) return value;
  if (returnType === 'int[]' && Array.isArray(value)) {
    const copy = [...value];
    if (copy.every(Number.isSafeInteger)) return copy;
  }
  throw new TypeError(returnType === 'void'
    ? name + '() must not return a value.'
    : name + '() must return a value of type ' + returnType + '.');
}

function invokeClass(solutionFile, { name, constructorParameters, methods }) {
  const { constructorArgs, calls } = JSON.parse(readFileSync(0, 'utf8'));
  provideTypes([...constructorParameters, ...methods.flatMap(({ parameters }) => parameters)]);
  const declaredMethods = new Map(methods.map((method) => [method.name, method]));
  const outputs = [];
  let step = 0;

  try {
    const Class = createRequire(import.meta.url)(solutionFile);
    if (typeof Class !== 'function') throw new TypeError('Define the ' + name + ' class.');
    const instance = new Class(...convertArguments(constructorArgs, constructorParameters));
    for (const { method, args } of calls) {
      step++;
      const declaration = declaredMethods.get(method);
      if (!declaration) throw new TypeError('Undeclared method ' + method + '.');
      const operation = instance[method];
      if (typeof operation !== 'function') throw new TypeError('Define the method ' + name + '.' + method + '.');
      const returned = operation.apply(instance, convertArguments(args, declaration.parameters));
      outputs.push(snapshot(returned, declaration));
    }
  } catch (error) {
    console.error(error);
    writeFileSync(3, JSON.stringify({ outputs, failedStep: step }));
    return;
  }
  writeFileSync(3, JSON.stringify({ outputs }));
}

async function run() {
  const reader = createInterface({ input: process.stdin });
  const [line] = await once(reader, 'line');
  reader.close();
  process.stdin.pause();

  const { source, input, entrypoint, signature, classSignature, classBinding } = JSON.parse(line);
  const exportName = classBinding ?? classSignature?.name ?? (signature?.style === 'solution' ? 'Solution' : entrypoint);
  const exportSolution = exportName
    ? '\n;module.exports = typeof ' + exportName + ' === "function" ? ' + exportName + ' : undefined;\n'
    : '';
  const directory = mkdtempSync(join(tmpdir(), 'practice-room-js-'));
  try {
    const solutionFile = join(directory, 'solution.cjs');
    const inputFile = join(directory, 'input');
    writeFileSync(solutionFile, source + exportSolution);
    writeFileSync(inputFile, input);

    const stdin = openSync(inputFile, 'r');
    try {
      // Structured runs use fd 3 for return values and send console output to stderr.
      const child = exportName
        ? spawnSync(process.execPath, [
          fileURLToPath(import.meta.url), classSignature ? '--invoke-class' : '--invoke',
          solutionFile, JSON.stringify(classSignature ?? signature),
        ], { stdio: [stdin, 2, 2, 1] })
        : spawnSync(process.execPath, [solutionFile], { stdio: [stdin, 'inherit', 'inherit'] });
      if (child.error) throw child.error;
      process.exitCode = child.status ?? 1;
    } finally {
      closeSync(stdin);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

if (process.argv[2] === '--invoke-class') invokeClass(process.argv[3], JSON.parse(process.argv[4]));
else if (process.argv[2] === '--invoke') invoke(process.argv[3], JSON.parse(process.argv[4]));
else await run();
