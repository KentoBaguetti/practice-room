import type { Example } from '../../domain.ts';
import { matchesType, validArguments } from '../function-values.ts';
import type { SeedProblem } from '../problems.ts';

export function convertLegacySeedCase(problem: SeedProblem, example: Example): Example {
  const { signature } = problem;
  if (!problem.convertedFromStdio || !signature) return example;
  const contract = { ...signature, name: signature.names.python };
  if (validArguments(example.input, contract, 'cpp')) {
    try {
      if (matchesType(JSON.parse(example.output), signature.returnType, 'cpp')) return example;
    } catch { /* Older cases can contain plain-text output. */ }
  }

  const input = example.input.trim();
  const output = example.output.trim();
  if (problem.id === 'balanced-brackets' && (output === 'YES' || output === 'NO')) {
    return { input: JSON.stringify([input]), output: JSON.stringify(output === 'YES') };
  }

  const [header, ...rows] = input.split(/\r?\n/);
  const [n, second] = header.trim().split(/\s+/).map(Number);
  if (problem.id === 'pair-sum' && rows.length === 1) {
    const nums = rows[0].trim().split(/\s+/).map(Number);
    return { input: JSON.stringify([nums, second]), output: JSON.stringify(output.split(/\s+/).map(Number)) };
  }
  if (problem.id === 'shortest-route') {
    const edges = rows.map((row) => row.trim().split(/\s+/).map(Number));
    return { input: JSON.stringify([n, edges]), output: JSON.stringify(Number(output)) };
  }
  return example;
}
