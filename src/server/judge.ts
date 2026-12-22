import { isDeepStrictEqual } from 'node:util';
import type { ClassSequence, ClassSignature, Example, FunctionSignature, Language, RunResult, Verdict } from '../domain.ts';
import { invalidClassReturn } from './class-values.ts';
import { matchesType } from './function-values.ts';
import type { RunOptions, CompileCpp, RunSolution } from './runner.ts';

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

  const failedIndex = invalidClassReturn(calls, values, signature, language);
  if (failedIndex === -1) return result;

  const method = calls[failedIndex].method;
  const expected = signature.methods.find(({ name }) => name === method)?.returnType;
  return {
    ...result, status: 'runtime_error', failedStep: failedIndex + 1,
    message: expected === 'void'
      ? method + (language === 'python' ? '() must return None.' : '() must not return a value.')
      : method + '() must return a value of type ' + expected + '.',
  };
}

function caseJudge(run: RunSolution) {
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

  async function runExample(language: Language, source: string, example: Example, options: RunOptions): Promise<JudgedCase> {
    const result = await runCase(language, source, example.input, options);
    return { result, verdict: verdict(result, example, Boolean(options.signature || options.classSignature)) };
  }

  return { runCase, runExample };
}

type BatchRunner = { run: RunSolution; close: () => void };

export function createJudge(run: RunSolution, compile: CompileCpp, openBatch?: (language: Language) => BatchRunner) {
  const single = caseJudge(run);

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
      ? await compile(source, signature, classSignature).catch(() => ({ ok: false as const, result: runnerFailure() }))
      : undefined;
    if (compilation && !compilation.ok) {
      return { cases, durationMs: compilation.result.durationMs, compileError: compilation.result };
    }

    let durationMs = compilation?.durationMs ?? 0;
    let batch: BatchRunner | undefined;
    const judge = examples.length > 1 && openBatch
      ? caseJudge((...args) => (batch ??= openBatch(language)).run(...args))
      : single;
    try {
      // Judge each answer on the host before exposing another input to the sandbox.
      for (const example of examples) {
        const item = await judge.runExample(language, source, example, { signature, classSignature, executable: compilation?.executable });
        cases.push(item);
        durationMs += item.result.durationMs;
        if (stopOnFailure && item.verdict !== 'accepted') break;
      }
      return { cases, durationMs };
    } finally {
      batch?.close();
    }
  }

  return { ...single, evaluateCases };
}
