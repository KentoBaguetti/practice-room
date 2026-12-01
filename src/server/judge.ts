import { isDeepStrictEqual } from 'node:util';
import type { Example, FunctionSignature, Language, RunResult, Verdict } from '../domain.ts';
import { matchesType } from './function-values.ts';
import type { compileCpp, runSolution } from './runner.ts';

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

function verdict(result: RunResult, example: Example, signature?: FunctionSignature): JudgedVerdict {
  if (result.status !== 'completed') return result.status;
  const matches = signature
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

export function createJudge(run: typeof runSolution, compile: typeof compileCpp) {
  async function runCase(language: Language, source: string, input: string, signature?: FunctionSignature, executable?: string) {
    try {
      const result = await run(language, source, input, { signature, executable });
      if (signature && result.status === 'completed' && !matchesType(result.returnValue, signature.returnType, language)) {
        return { ...result, status: 'runtime_error', message: 'Return a value of type ' + signature.returnType + '.' } as const;
      }
      return result;
    } catch {
      return runnerFailure();
    }
  }

  async function evaluateCases({
    language, source, signature, examples, stopOnFailure,
  }: {
    language: Language;
    source: string;
    signature?: FunctionSignature;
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
      const result = await runCase(language, source, example.input, signature, compilation?.executable);
      const outcome = verdict(result, example, signature);
      cases.push({ result, verdict: outcome });
      durationMs += result.durationMs;
      if (stopOnFailure && outcome !== 'accepted') break;
    }
    return { cases, durationMs };
  }

  return { runCase, evaluateCases };
}
