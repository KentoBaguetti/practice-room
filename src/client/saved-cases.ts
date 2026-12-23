import type { Example, Language, Problem, RunBatchResult, RunResult } from '../domain.ts';
import { classSequence, invalidClassReturn } from '../server/class-values.ts';
import { matchesType, validArguments } from '../server/function-values.ts';
import { errorText } from './api.ts';

type Exercise = Pick<Problem, 'id' | 'format' | 'signature' | 'classSignature'>;

const encoder = new TextEncoder();

export function caseError({ signature, classSignature }: Exercise, language: Language, { input, output }: Example) {
  if (encoder.encode(input).length > 12 * 1024) return 'Input must fit in 12 KiB.';
  if (encoder.encode(output).length > 16 * 1024) return 'Expected output must fit in 16 KiB.';
  const range = language === 'cpp' ? ' C++ integers must fit in 32 bits.' : '';
  if (signature && !validArguments(input, signature, language)) {
    return 'Enter a JSON array matching the function arguments.' + range;
  }
  const sequence = classSignature && classSequence(input, classSignature, language);
  if (classSignature && !sequence) return 'Check the constructor arguments and method calls.' + range;
  if (!output.trim()) return 'Enter the expected output.';
  if (!signature && !classSignature) return;

  let value: unknown;
  try { value = JSON.parse(output); }
  catch { return 'Enter the expected output as JSON.'; }
  if (signature && !matchesType(value, signature.returnType, language)) {
    return 'Expected output must have type ' + signature.returnType + '.' + range;
  }
  if (sequence && classSignature) {
    if (!Array.isArray(value) || value.length !== sequence.calls.length) {
      return 'Enter one result per method call, excluding the constructor.';
    }
    const index = invalidClassReturn(sequence.calls, value, classSignature, language);
    if (index >= 0) {
      const { method } = sequence.calls[index];
      const type = classSignature.methods.find((item) => item.name === method)?.returnType;
      return 'Call ' + (index + 1) + ' (' + method + ') needs ' + (type === 'void' ? 'null.' : type + '.' + range);
    }
  }
}

function key(problem: Exercise) {
  return 'practice-room.saved-cases.' + problem.format + '.' + problem.id;
}

function readCases(problem: Exercise): Example[] {
  const raw = window.localStorage.getItem(key(problem));
  if (!raw) return [];
  let entries: unknown;
  try { entries = JSON.parse(raw); } catch { return []; }
  return Array.isArray(entries)
    ? entries.filter((item) => typeof item?.input === 'string' && typeof item.output === 'string')
    : [];
}

export function loadCases(problem: Exercise, language: Language) {
  try {
    return readCases(problem).filter((item) => !caseError(problem, language, item));
  } catch {
    return [];
  }
}

// Re-read before writing so cases from other tabs or outside the current
// language's integer range survive a save. Never update the UI on a failed write.
export function changeCases(problem: Exercise, language: Language, item: Example, action: 'save' | 'remove') {
  const cases = readCases(problem);
  const match = ({ input, output }: Example) => input === item.input && output === item.output;
  const index = cases.findIndex(match);
  if (action === 'remove') {
    if (index >= 0) cases.splice(index, 1);
  } else if (index < 0) {
    cases.push(item);
  }
  window.localStorage.setItem(key(problem), JSON.stringify(cases));
  const visible = cases.filter((entry) => !caseError(problem, language, entry));
  return { cases: visible, selected: visible.findIndex(match) };
}

function normalize(output: string) {
  return output.replaceAll('\r\n', '\n').replace(/\n$/, '');
}

export function checkSavedCase(result: RunResult, expected: Example, structured: boolean): RunResult {
  if (result.status !== 'completed') return result;
  // Supported return types are JSON scalars and ordered arrays of scalars.
  const passed = structured
    ? JSON.stringify(result.returnValue) === JSON.stringify(JSON.parse(expected.output))
    : normalize(result.stdout) === normalize(expected.output);
  return { ...result, passed };
}

// The server receives only one input at a time. Let an in-flight request
// finish on cancellation so the next run does not race the runner's job lock.
export async function runSavedCases(
  cases: Example[], structured: boolean, signal: AbortSignal,
  run: (input: string) => Promise<RunResult>,
  progress: (results: RunBatchResult['cases']) => void,
) {
  const results: RunBatchResult['cases'] = [];
  for (const example of cases) {
    if (signal.aborted) break;
    let result: RunResult;
    try {
      result = checkSavedCase(await run(example.input), example, structured);
    } catch (error) {
      result = { status: 'runner_error', message: errorText(error), durationMs: 0, stdout: '', stderr: '' };
    }
    results.push({ result, passed: result.passed === true });
    progress(results.slice());
    if (result.status === 'runner_error' || result.status === 'compile_error') break;
  }
  return results;
}
