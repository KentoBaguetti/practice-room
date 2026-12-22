import { isProjectTestFramework } from './project-runners.ts';
import type { FastifyInstance } from 'fastify';
import { isLanguage, languages, suppliedParameterGuide, suppliedTypes } from '../domain.ts';
import type { FunctionSignature, Language, Problem, RunBatchResult } from '../domain.ts';
import type { SeedProblem } from './problems.ts';
import type { openStore } from './store.ts';
import { availableLanguages } from './problem-catalog.ts';
import type { createProblemCatalog } from './problem-catalog.ts';
import type { createJudge } from './judge.ts';
import type { runnerAvailability } from './runner.ts';
import { judgingCases } from './problem-cases.ts';
import { validArguments } from './function-values.ts';
import { classSequence } from './class-values.ts';
import { cppClassStarter, javascriptClassStarter } from './solution-starters.ts';
import { NotFoundError, RouteError, ValidationError } from './errors.ts';
import { fitsText } from './validation.ts';

type LanguageQuery = { language?: unknown };
type ProblemRoute = { Params: { id: string }; Querystring: LanguageQuery };

function classStarter(problem: SeedProblem, language: Language) {
  const signature = problem.classSignature;
  if (!signature) return;
  if (language === 'javascript') return javascriptClassStarter(signature);
  if (language === 'cpp') return cppClassStarter(signature);
}

function unsupported(options = Object.keys(languages).filter(isLanguage)): never {
  throw new ValidationError('Choose a supported language: ' + options.map((language) => languages[language].label).join(', ') + '.');
}

function getSignature(problem: SeedProblem, language: Language): FunctionSignature | undefined {
  if (!problem.signature) return undefined;
  const { names, ...signature } = problem.signature;
  return { name: names[language], ...signature };
}

export function registerProblemRoutes(
  app: FastifyInstance,
  store: ReturnType<typeof openStore>,
  { findProblem, caseState, summary }: ReturnType<typeof createProblemCatalog>,
  judge: ReturnType<typeof createJudge>,
  availability: typeof runnerAvailability,
  withRunner: <T>(task: () => Promise<T>) => Promise<T>,
) {
  app.get<{ Querystring: LanguageQuery }>('/api/health', async (request) => {
    const language = request.query.language ?? 'python';
    if (!isLanguage(language)) unsupported();
    return availability(language);
  });
  function details(problem: SeedProblem, language: Language, starter: string): Problem {
    const { statement, inputFormat, outputFormat, constraints, classSignature } = problem;
    return {
      ...summary(problem), ...caseState(problem), statement, inputFormat, outputFormat, constraints,
      starter, signature: getSignature(problem, language), classSignature,
    };
  }

  app.get<ProblemRoute>('/api/problems/:id', async (request) => {
    const problem = findProblem(request.params.id);
    if (!problem) throw new NotFoundError('Problem not found.');
    if (problem.starterProject) {
      return {
        problem: {
          ...summary(problem),
          statement: problem.statement,
          ...(problem.inputFormat && { inputFormat: problem.inputFormat }),
          ...(problem.outputFormat && { outputFormat: problem.outputFormat }),
          ...(problem.constraints.length > 0 && { constraints: problem.constraints }),
          canRunTests: isProjectTestFramework(problem.starterProject.testFramework),
        },
        attempts: store.codebaseAttempts(problem.id),
      };
    }
    const language = request.query.language ?? 'python';
    if (!isLanguage(language)) unsupported();
    const supported = availableLanguages(problem);
    const selected = supported.includes(language) ? language : supported[0];
    const starter = problem.starters[selected] ?? classStarter(problem, selected);
    if (starter === undefined) unsupported(supported);
    return {
      problem: details(problem, selected, starter),
      draft: store.getDraft(problem.id, selected, problem.convertedFromStdio),
      previousDrafts: store.previousDrafts(problem.id, selected, problem.convertedFromStdio),
      ...(problem.convertedFromStdio && { legacyDraft: store.getDraft(problem.id, selected) ?? undefined }),
      submissions: store.submissions(problem.id, selected),
      ...(selected !== language && { language: selected }),
    };
  });

  app.put<ProblemRoute & { Body: { source?: unknown } }>('/api/problems/:id/draft', async (request) => {
    const problem = findProblem(request.params.id);
    if (!problem) throw new NotFoundError('Problem not found.');
    const language = request.query.language ?? 'python';
    const supported = availableLanguages(problem);
    if (!isLanguage(language) || !supported.includes(language)) unsupported(supported);
    const source = request.body?.source;
    if (!fitsText(source, 16 * 1024)) throw new ValidationError('Send up to 16 KiB of code and 12 KiB of input.');
    store.saveDraft(problem.id, language, source, problem.convertedFromStdio);
    return { saved: true };
  });

  app.post<ProblemRoute & { Body: { source?: unknown; input?: unknown; exampleIndex?: unknown } }>('/api/problems/:id/run', async (request) => {
    const problem = findProblem(request.params.id);
    if (!problem) throw new NotFoundError('Problem not found.');
    const language = request.query.language ?? 'python';
    const supported = availableLanguages(problem);
    if (!isLanguage(language) || !supported.includes(language)) unsupported(supported);
    const { source, input, exampleIndex } = request.body ?? {};
    if (!fitsText(source, 16 * 1024) || !fitsText(input, 12 * 1024)) throw new ValidationError('Send up to 16 KiB of code and 12 KiB of input.');
    const example = typeof exampleIndex === 'number' && Number.isInteger(exampleIndex) ? problem.examples[exampleIndex] : undefined;
    if (exampleIndex !== undefined && example?.input !== input) {
      throw new ValidationError('Select a visible example matching this input.');
    }
    const signature = getSignature(problem, language);
    if (signature && !validArguments(input, signature, language)) {
      const parameters = signature.parameters.map(({ name, type }) => name + ': ' + type).join(', ');
      const range = language === 'cpp' ? ' C++ integers must fit in 32 bits.' : '';
      const hints = suppliedTypes(signature).map((type) => type + '. ' + suppliedParameterGuide[type].input);
      const message = ['Enter a JSON array of arguments in order (' + parameters + ').' + range, ...hints].join(' ');
      throw new ValidationError(message);
    }
    const classSignature = problem.classSignature;
    if (classSignature && !classSequence(input, classSignature, language)) {
      throw new ValidationError('Enter a JSON object with constructorArgs and calls. Each call needs a declared method and its arguments in args.'
        + (language === 'cpp' ? ' C++ integers must fit in 32 bits.' : ''));
    }
    return withRunner(async () => {
      const options = { signature, classSignature };
      const outcome = example ? await judge.runExample(language, source, example, options) : undefined;
      const result = outcome?.result ?? await judge.runCase(language, source, input, options);
      if (result.status !== 'runner_error') store.recordPracticeRun(problem.id, language);
      return outcome ? { ...result, passed: outcome.verdict === 'accepted' } : result;
    });
  });

  app.post<ProblemRoute & { Body: { source?: unknown } }>('/api/problems/:id/run-all', async (request): Promise<RunBatchResult> => {
    const problem = findProblem(request.params.id);
    if (!problem) throw new NotFoundError('Problem not found.');
    const language = request.query.language ?? 'python';
    const supported = availableLanguages(problem);
    if (!isLanguage(language) || !supported.includes(language)) unsupported(supported);
    const source = request.body?.source;
    if (!fitsText(source, 16 * 1024)) throw new ValidationError('Send up to 16 KiB of code and 12 KiB of input.');
    if (!problem.examples.length) throw new RouteError(422, 'This problem has no visible examples to run.');
    return withRunner(async () => {
      const signature = getSignature(problem, language);
      const batch = await judge.evaluateCases({ language, source, signature, classSignature: problem.classSignature, examples: problem.examples, stopOnFailure: false });
      if (batch.compileError?.status !== 'runner_error' && batch.cases.every(({ verdict }) => verdict !== 'runner_error')) {
        store.recordPracticeRun(problem.id, language);
      }
      return {
        cases: batch.cases.map(({ result, verdict }) => ({ result, passed: verdict === 'accepted' })),
        ...(batch.compileError && { compileError: batch.compileError }),
      };
    });
  });

  app.post<ProblemRoute>('/api/problems/:id/approve-examples', async (request) => {
    const { id } = request.params;
    const problem = findProblem(id);
    if (!problem || problem.starterProject) throw new NotFoundError('Problem not found.');
    if (!problem.examples.length) throw new RouteError(422, 'This problem has no visible examples to approve.');
    store.approveExamples(id);
    return caseState(findProblem(id) ?? problem);
  });

  app.post<ProblemRoute & { Body: { source?: unknown } }>('/api/problems/:id/submit', async (request) => {
    const problem = findProblem(request.params.id);
    if (!problem) throw new NotFoundError('Problem not found.');
    const language = request.query.language ?? 'python';
    const supported = availableLanguages(problem);
    if (!isLanguage(language) || !supported.includes(language)) unsupported(supported);
    const source = request.body?.source;
    if (!fitsText(source, 16 * 1024)) throw new ValidationError('Send up to 16 KiB of code and 12 KiB of input.');
    const cases = judgingCases(problem);
    if (!cases.length) throw new RouteError(422, 'This problem has no approved test cases. Use Run to try your code.');
    return withRunner(async () => {
      const signature = getSignature(problem, language);
      const submission = store.begin(problem.id, language, source, cases.length);
      let batch;
      try {
        batch = await judge.evaluateCases({ language, source, signature, classSignature: problem.classSignature, examples: cases, stopOnFailure: true });
      } catch {
        return store.finish(submission.id, 'runner_error', 0, 0);
      }
      if (batch.compileError) {
        const error = batch.compileError;
        const failure = store.finish(submission.id, error.status, 0, batch.durationMs);
        const diagnostics = [error.message, error.stderr].filter(Boolean).join('\n');
        return { ...failure, diagnostics };
      }
      const failure = batch.cases.find((item) => item.verdict !== 'accepted');
      const passed = batch.cases.length - Number(Boolean(failure));
      const summary = store.finish(submission.id, failure?.verdict ?? 'accepted', passed, batch.durationMs);
      if (!failure || failure.verdict === 'runner_error') return summary;
      // The approved set can interleave visible and hidden tests. Only return
      // diagnostics (including stdout) for a known visible input and answer.
      const failed = cases[passed];
      const example = problem.examples.find(({ input, output }) => input === failed.input && output === failed.output);
      return example ? { ...summary, failedExample: { example, result: failure.result } } : summary;
    });
  });

}
