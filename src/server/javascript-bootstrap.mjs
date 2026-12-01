import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { closeSync, openSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const reader = createInterface({ input: process.stdin });
const [line] = await once(reader, 'line');
reader.close();
process.stdin.pause();

const { source, input } = JSON.parse(line);
const solutionFile = '/tmp/solution.cjs';
const inputFile = '/tmp/input';
writeFileSync(solutionFile, source);
writeFileSync(inputFile, input);

const stdin = openSync(inputFile, 'r');
try {
  const child = spawnSync(process.execPath, [solutionFile], {
    stdio: [stdin, 'inherit', 'inherit'],
  });
  if (child.error) throw child.error;
  process.exitCode = child.status ?? 1;
} finally {
  closeSync(stdin);
}
