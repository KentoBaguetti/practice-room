import type { ProjectTestCaseResult, RunResult } from '../domain.ts';

export const verdicts = {
  running: 'Running', accepted: 'Accepted', wrong_answer: 'Wrong answer',
  compile_error: 'Compile error', runtime_error: 'Runtime error', timeout: 'Time limit', output_limit: 'Output limit',
  runner_error: 'Runner error', interrupted: 'Interrupted', completed: 'Completed',
} as const;

export function caseFeedback(result: Pick<RunResult, 'status' | 'passed'>, passed = result.passed) {
  if (result.status !== 'completed') return { label: verdicts[result.status], tone: 'bad' };
  if (passed === undefined) return { label: verdicts.completed, tone: 'quiet' };
  return passed ? { label: 'Passed', tone: 'good' } : { label: verdicts.wrong_answer, tone: 'bad' };
}

const MAX_TEST_OUTPUT_BYTES = 16 * 1024;

const statusLabels: Record<RunResult['status'], string> = {
  completed: 'Tests passed',
  runtime_error: 'Tests failed',
  compile_error: 'Build failed',
  timeout: 'Tests timed out',
  output_limit: 'Test output limit reached',
  runner_error: 'Runner unavailable',
};

const encoder = new TextEncoder();

function byteLength(text: string): number {
  return encoder.encode(text).length;
}

function truncateTailUtf8(text: string, maxBytes: number): string {
  if (byteLength(text) <= maxBytes) return text;
  const prefix = '…(truncated)\n';
  const budget = Math.max(0, maxBytes - byteLength(prefix));
  if (budget === 0) return '';
  let kept = '';
  let used = 0;
  const chars = Array.from(text);
  for (let i = chars.length - 1; i >= 0; i--) {
    const size = byteLength(chars[i]);
    if (used + size > budget) break;
    used += size;
    kept = chars[i] + kept;
  }
  return prefix + kept;
}

function truncateHeadUtf8(text: string, maxBytes: number): string {
  if (byteLength(text) <= maxBytes) return text;
  const suffix = '\n…(truncated)';
  const budget = Math.max(0, maxBytes - byteLength(suffix));
  if (budget === 0) return '';
  let kept = '';
  let used = 0;
  for (const char of text) {
    const size = byteLength(char);
    if (used + size > budget) break;
    used += size;
    kept += char;
  }
  return kept + suffix;
}

function summarizeTests(tests: ProjectTestCaseResult[]): string[] {
  const counts = { passed: 0, failed: 0, error: 0, skipped: 0 };
  for (const item of tests) counts[item.status]++;

  const summaryParts = [
    counts.passed && `${counts.passed} passed`,
    counts.failed && `${counts.failed} failed`,
    counts.error && `${counts.error} error`,
    counts.skipped && `${counts.skipped} skipped`,
  ].filter(Boolean);

  const lines = [`Summary: ${summaryParts.join(', ') || '0 tests'}`];
  const problems = tests.filter((item) => item.status !== 'passed');
  for (const item of problems) {
    lines.push(`- ${item.status.toUpperCase()} ${item.id}`);
    if (item.details?.trim()) {
      lines.push(item.details.trim());
    }
  }
  const passed = tests.filter((item) => item.status === 'passed').map((item) => item.id);
  if (passed.length > 0) {
    lines.push(`Passed: ${passed.join(', ')}`);
  }
  return lines;
}

export function formatProjectTestOutput(result: RunResult, stale = false): string {
  const header = `Status: ${statusLabels[result.status]} (${result.durationMs} ms)`
    + (stale ? ' — from previous run before later edits' : '');
  const sections: string[] = [header];

  if (result.message) sections.push(result.message);
  if (result.tests && result.tests.length > 0) {
    sections.push(summarizeTests(result.tests).join('\n'));
  }

  const rawLogs = [result.stdout, result.stderr].filter(Boolean).join('\n').trim();
  const base = sections.join('\n\n');
  if (byteLength(base) >= MAX_TEST_OUTPUT_BYTES) {
    return truncateHeadUtf8(base, MAX_TEST_OUTPUT_BYTES);
  }

  if (rawLogs) {
    const label = result.tests && result.tests.length > 0 ? '\n\nConsole output (tail):\n' : '\n\n';
    const remaining = MAX_TEST_OUTPUT_BYTES - byteLength(base) - byteLength(label);
    if (remaining > 64) {
      return base + label + truncateTailUtf8(rawLogs, remaining);
    }
  }
  return base;
}

// A single changed range keeps large outputs linear and avoids splitting
// surrogate pairs in strings with non-BMP characters.
export function changedText(value: string, other: string) {
  const chars = Array.from(value);
  const reference = Array.from(other);
  const length = Math.min(chars.length, reference.length);
  let start = 0;
  while (start < length && chars[start] === reference[start]) start++;
  let end = chars.length;
  let right = reference.length;
  while (end > start && right > start && chars[end - 1] === reference[right - 1]) {
    end--;
    right--;
  }
  return {
    before: chars.slice(0, start).join(''),
    changed: chars.slice(start, end).join(''),
    after: chars.slice(end).join(''),
  };
}
