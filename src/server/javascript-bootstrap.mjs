import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { closeSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const solutionFile = '/tmp/solution.cjs';
const inputFile = '/tmp/input';

function invoke(entrypoint) {
  const args = JSON.parse(readFileSync(0, 'utf8'));
  const solution = createRequire(import.meta.url)(solutionFile);
  if (typeof solution !== 'function') throw new TypeError('Define the function ' + entrypoint + '.');
  const value = JSON.stringify(solution(...args));
  if (value === undefined) throw new TypeError('Return a value from ' + entrypoint + '.');
  writeFileSync(3, value);
}

async function run() {
  const reader = createInterface({ input: process.stdin });
  const [line] = await once(reader, 'line');
  reader.close();
  process.stdin.pause();

  const { source, input, entrypoint } = JSON.parse(line);
  const exportFunction = entrypoint
    ? '\n;module.exports = typeof ' + entrypoint + ' === "function" ? ' + entrypoint + ' : undefined;\n'
    : '';
  writeFileSync(solutionFile, source + exportFunction);
  writeFileSync(inputFile, input);

  const stdin = openSync(inputFile, 'r');
  try {
    // In function mode fd 3 carries the return, and console output goes to stderr.
    const child = entrypoint
      ? spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--invoke', entrypoint], { stdio: [stdin, 2, 2, 1] })
      : spawnSync(process.execPath, [solutionFile], { stdio: [stdin, 'inherit', 'inherit'] });
    if (child.error) throw child.error;
    process.exitCode = child.status ?? 1;
  } finally {
    closeSync(stdin);
  }
}

if (process.argv[2] === '--invoke') invoke(process.argv[3]);
else await run();
