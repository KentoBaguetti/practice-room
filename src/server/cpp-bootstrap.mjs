import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { closeSync, openSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const solutionFile = '/tmp/solution.cpp';
const harnessFile = '/tmp/harness.cpp';
const executableFile = '/tmp/solution';
const inputFile = '/tmp/input';

// The signature comes from the saved problem, and only the two supported types reach this template.
function harness(signature) {
  const args = signature.parameters.map((_, i) => 'arg' + i);
  const readers = signature.parameters.map(({ type }, i) => type === 'int'
    ? `int arg${i}; if (!(std::cin >> arg${i})) return 1;`
    : `std::size_t size${i}; if (!(std::cin >> size${i})) return 1;
       std::vector<int> arg${i}(size${i});
       for (auto& value : arg${i}) if (!(std::cin >> value)) return 1;`);
  const returnType = signature.returnType === 'int[]' ? 'std::vector<int>' : 'int';
  const writer = signature.returnType === 'int[]'
    ? `std::fputc('[', output);
       bool first = true;
       for (int value : result) {
         if (!first) std::fputc(',', output);
         std::fprintf(output, "%d", value);
         first = false;
       }
       std::fputc(']', output);`
    : 'std::fprintf(output, "%d", result);';

  return `
#include <cstdio>
#include <iostream>
#include <type_traits>
#include <vector>
#include "${solutionFile}"

int main() {
  ${readers.join('\n  ')}
  auto result = ${signature.name}(${args.join(', ')});
  static_assert(std::is_same_v<decltype(result), ${returnType}>, "Return ${returnType} from ${signature.name}.");
  std::FILE* output = ::fdopen(3, "w");
  if (!output) return 1;
  ${writer}
  return std::fclose(output) == 0 ? 0 : 1;
}
`;
}

function compile({ source, signature, artifactLimit }) {
  writeFileSync(solutionFile, source);
  if (signature) writeFileSync(harnessFile, harness(signature));
  const compiler = spawnSync('/usr/bin/g++', [
    '-std=c++20', '-O2', '-pipe', signature ? harnessFile : solutionFile, '-o', executableFile,
  ], { stdio: ['ignore', 2, 2] });
  if (compiler.error) throw compiler.error;
  if (compiler.status !== 0) return 65;
  if (statSync(executableFile).size > artifactLimit) return 66;
  process.stdout.write(readFileSync(executableFile).toString('base64'));
  return 0;
}

function run({ executable, input, signature }) {
  const stdinText = signature
    ? JSON.parse(input).map((arg) => Array.isArray(arg) ? [arg.length, ...arg].join(' ') : String(arg)).join('\n') + '\n'
    : input;
  writeFileSync(executableFile, Buffer.from(executable, 'base64'), { mode: 0o700 });
  writeFileSync(inputFile, stdinText);
  const stdin = openSync(inputFile, 'r');
  try {
    // Function results use fd 3. The solution's stdout and stderr carry console output.
    const child = spawnSync(executableFile, [], { stdio: signature ? [stdin, 2, 2, 1] : [stdin, 'inherit', 'inherit'] });
    if (child.error) throw child.error;
    return child.status ?? 1;
  } finally {
    closeSync(stdin);
  }
}

const reader = createInterface({ input: process.stdin });
const [line] = await once(reader, 'line');
reader.close();
process.stdin.pause();
const job = JSON.parse(line);
process.exitCode = job.phase === 'compile' ? compile(job) : run(job);
