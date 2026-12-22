import { readFileSync } from 'node:fs';
import { MAX_CODEBASE_PROJECT_BYTES, PYTHON_UNITTEST } from '../codebase-domain.ts';
import type { CodebaseSubmission, RunResult } from '../domain.ts';
import type { ProjectTestFile } from './docker-runner.ts';
import { projectJob } from './project-runners.ts';
import type { runProject } from './runner.ts';
import type { SeedProblem } from './problems.ts';

// Pin checks to shipped problem IDs and revisions. Imports can reuse a starter directory.
const checks = new Map([
  'attendance-csv', 'duplicate-notifications', 'paginated-export', 'partial-fulfillment', 'retry-backoff',
].map((id) => [id, readFileSync(new URL('./project-checks/v1/' + id + '.py', import.meta.url), 'utf8')]));

export function authorChecks({ id, starterProject }: SeedProblem, revision = starterProject?.revision) {
  if (starterProject?.directory !== id || starterProject.testFramework !== PYTHON_UNITTEST || revision !== 'v1') return;
  const source = checks.get(id);
  if (source) return { path: 'tests/test_author.py', source };
}

// Only the verdict crosses the grading boundary. Even logs and error messages can contain case data.
function runnerIssue(result: RunResult): CodebaseSubmission['verdict'] | undefined {
  if (result.status === 'runner_error') return 'incomplete';
  if (result.status === 'timeout' || result.status === 'output_limit') return result.status;
}

export function submissionVerdict(result: RunResult): CodebaseSubmission['verdict'] {
  if (result.status !== 'completed') return runnerIssue(result) ?? 'failed';
  const tests = result.tests ?? [];
  const expected = ['test_author.AuthorChecks.test_contract', 'test_author.AuthorChecks.test_edges'];
  return tests.length === expected.length && expected.every((id) =>
    tests.some((test) => test.id === id && test.status === 'passed')) ? 'passed' : 'failed';
}

// Submit runs these tests separately from the private checks. A regression test
// must pass on the submitted parser and fail when the parser loses team quotes.
const dropTeamQuotes = `
_parse_original = parse_roster
def parse_roster(text):
    return [(key, team.replace('"', '')) for key, team in _parse_original(text)]
`;

export async function checkRosterTests(files: ProjectTestFile[], run: typeof runProject): Promise<CodebaseSubmission['verdict']> {
  const baseline = await run(files, undefined, PYTHON_UNITTEST);
  if (baseline.status !== 'completed') return runnerIssue(baseline) ?? 'failed';
  const passed = new Set(baseline.tests?.filter((test) => test.status === 'passed').map((test) => test.id));
  if (!passed.size) return 'failed';

  const broken = files.map((file) => file.path === 'attendance/roster.py'
    ? { ...file, source: file.source + dropTeamQuotes } : file);
  if (Buffer.byteLength(JSON.stringify(projectJob(PYTHON_UNITTEST, broken))) > MAX_CODEBASE_PROJECT_BYTES) return 'incomplete';
  const result = await run(broken, undefined, PYTHON_UNITTEST);
  if (result.status !== 'runtime_error') return runnerIssue(result) ?? 'failed';
  return result.tests?.some((test) => test.status === 'failed' && passed.has(test.id)) ? 'passed' : 'failed';
}
