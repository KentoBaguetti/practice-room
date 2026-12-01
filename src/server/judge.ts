import { isDeepStrictEqual } from 'node:util';
import type { ClassSequence, ClassSignature, Example, FunctionSignature, Language, RunResult, Verdict } from '../domain.ts';
import { matchesType } from './function-values.ts';
import type { RunOptions, compileCpp, runSolution } from './runner.ts';

type JudgedVerdict = Exclude<Verdict, 'running' | 'interrupted'>;

interface JudgedCase {
  result: RunResult;
  verdict: JudgedVerdict;
}

interface JudgedBatch {
  cases: JudgedCase[];
  durationMs: number;
  compileError?: RunResult & { status: Exclude<RunResult['status'], 'completed'> };
}

function normalize(output: string): string {
  return output.replaceAll('\r\n', '\n').replace(/\n$/, '');
}

function verdict(result: RunResult, example: Example, structured: boolean): JudgedVerdict {
  if (result.status !== 'completed') return result.status;
  const matches = structured
    ? isDeepStrictEqual(result.returnValue, JSON.parse(example.output))
    : normalize(result.stdout) === normalize(example.output);
  return matches ? 'accepted' : 'wrong_answer';
}

function runnerFailure() {
  return {
    status: 'runner_error' as const, stdout: '', stderr: '', durationMs: 0,
    message: 'The solution runner failed. Check the runner and try again.',
  };
}

function checkClassReturns(result: RunResult, input: string, signature: ClassSignature, language: Language): RunResult {
  const { calls } = JSON.parse(input) as ClassSequence;
  const values = result.returnValue;
  if (!Array.isArray(values) || values.length !== calls.length) return runnerFailure();

  const methods = new Map(signature.methods.map(({ name, returnType }) => [name, returnType]));
  const failedIndex = calls.findIndex(({ method }, index) => {
    const expected = methods.get(method);
    if (expected === 'void') return values[index] !== null;
    return !expected || !matchesType(values[index], expected, language);
  });
  if (failedIndex === -1) return result;

  const method = calls[failedIndex].method;
  const expected = methods.get(method);
  return {
    ...result, status: 'runtime_error', failedStep: failedIndex + 1,
    message: method + '() must return ' + (expected === 'void' ? 'None.' : 'a value of type ' + expected + '.'),
  };
}

export function createJudge(run: typeof runSolution, compile: typeof compileCpp) {
  async function runCase(language: Language, source: string, input: string, options: RunOptions) {
    try {
      const { signature, classSignature } = options;
      const result = await run(language, source, input, options);
      if (result.status !== 'completed') return result;
      if (classSignature) return checkClassReturns(result, input, classSignature, language);
      if (signature && !matchesType(result.returnValue, signature.returnType, language)) {
        return { ...result, status: 'runtime_error', message: 'Return a value of type ' + signature.returnType + '.' } as const;
      }
      return result;
    } catch {
      return runnerFailure();
    }
  }

  async function evaluateCases({
    language, source, signature, classSignature, examples, stopOnFailure,
  }: {
    language: Language;
    source: string;
    signature?: FunctionSignature;
    classSignature?: ClassSignature;
    examples: Example[];
    stopOnFailure: boolean;
  }): Promise<JudgedBatch> {
    const cases: JudgedCase[] = [];
    const compilation = language === 'cpp'
      ? await compile(source, signature).catch(() => ({ ok: false as const, result: runnerFailure() }))
      : undefined;
    if (compilation && !compilation.ok) {
      return { cases, durationMs: compilation.result.durationMs, compileError: compilation.result };
    }

    let durationMs = compilation?.durationMs ?? 0;
    for (const example of examples) {
      const result = await runCase(language, source, example.input, { signature, classSignature, executable: compilation?.executable });
      const outcome = verdict(result, example, Boolean(signature || classSignature));
      cases.push({ result, verdict: outcome });
      durationMs += result.durationMs;
      if (stopOnFailure && outcome !== 'accepted') break;
    }
    return { cases, durationMs };
  }

  return { runCase, evaluateCases };
}
