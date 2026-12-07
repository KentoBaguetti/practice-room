import { linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { MAX_PROBLEM_CASES, functionValueTypes, isFunctionParameterType, isLanguage, problemDifficulties } from '../domain.ts';
import { isStarterRevision } from '../codebase-domain.ts';
import type { Example } from '../domain.ts';
import { problemCaseCount } from './problem-cases.ts';
import { findProblem } from './problems.ts';
import type { SeedProblem, StarterProject } from './problems.ts';

export function isRelativeProjectPath(path: string) {
  return !/[\\:\x00-\x1f\x7f]/.test(path)
    && path.split('/').every((segment) => segment.trim() && segment !== '.' && segment !== '..');
}

export function validateStarterProject({ directory, revision, entryFile }: StarterProject) {
  if (!isRelativeProjectPath(directory)) {
    throw new Error('Starter project directory must be a relative path under the question bank’s starter-projects folder.');
  }
  if (!isStarterRevision(revision)) {
    throw new Error('Starter project revision must be a portable directory name.');
  }
  if (entryFile !== undefined && !isRelativeProjectPath(entryFile)) {
    throw new Error('Starter project entry file must be relative to the project directory.');
  }
}

export interface QuestionFile {
  version: 1;
  id: string;
  companies: string[];
  problem?: SeedProblem;
  createdAt?: string;
  generatedExamples?: Array<Example & { approved: boolean }>;
}

const problemId = /^[a-z0-9][a-z0-9-]*$/;

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function textList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function cases(value: unknown) {
  return Array.isArray(value) && value.every((item) =>
    record(item) && typeof item.input === 'string' && typeof item.output === 'string');
}

function parameters(value: unknown) {
  return Array.isArray(value) && value.every((item) =>
    record(item) && typeof item.name === 'string' && isFunctionParameterType(item.type));
}

function returns(value: unknown) {
  return value === 'int' || value === 'int[]';
}

function validProblem(problem: unknown, id: string) {
  if (!record(problem) || problem.id !== id ||
    (problem.convertedFromStdio !== undefined && problem.convertedFromStdio !== true) ||
    !['title', 'statement', 'inputFormat', 'outputFormat'].every((field) => typeof problem[field] === 'string') ||
    !problemDifficulties.some((difficulty) => difficulty === problem.difficulty) ||
    !textList(problem.topics) || !textList(problem.constraints) || !cases(problem.examples) || !cases(problem.hidden) ||
    (problem.testCases !== undefined && !cases(problem.testCases)) ||
    !record(problem.starters) || !Object.entries(problem.starters).every(([language, code]) => isLanguage(language) && typeof code === 'string')) {
    return false;
  }

  const { signature, classSignature, starterProject } = problem;
  if ([signature, classSignature, starterProject].filter((part) => part !== undefined).length > 1) return false;
  if (signature !== undefined) {
    return record(signature) && record(signature.names) &&
      typeof signature.names.python === 'string' && typeof signature.names.javascript === 'string' &&
      typeof signature.names.cpp === 'string' && parameters(signature.parameters) && functionValueTypes.some((type) => type === signature.returnType) &&
      (signature.style === undefined || signature.style === 'solution');
  }
  if (classSignature !== undefined) {
    return record(classSignature) && typeof classSignature.name === 'string' &&
      parameters(classSignature.constructorParameters) && Array.isArray(classSignature.methods) &&
      classSignature.methods.every((method) => record(method) && typeof method.name === 'string' &&
        parameters(method.parameters) && (returns(method.returnType) || method.returnType === 'void'));
  }
  if (starterProject !== undefined) {
    if (!record(starterProject) || typeof starterProject.directory !== 'string' || typeof starterProject.revision !== 'string' ||
      (starterProject.entryFile !== undefined && typeof starterProject.entryFile !== 'string') ||
      (starterProject.aiAssisted !== undefined && typeof starterProject.aiAssisted !== 'boolean') ||
      (starterProject.testFramework !== undefined && starterProject.testFramework !== 'python-unittest')) return false;
    validateStarterProject(starterProject as unknown as StarterProject);
  }
  return true;
}

function validate(value: unknown, id: string, source: string): QuestionFile {
  if (!record(value) || !problemId.test(id) || value.version !== 1 || value.id !== id || !textList(value.companies) ||
    (value.createdAt !== undefined && (typeof value.createdAt !== 'string' || !Number.isFinite(Date.parse(value.createdAt)))) ||
    (value.problem === undefined ? !findProblem(id) : Boolean(findProblem(id)) || !validProblem(value.problem, id))) {
    throw new Error('Invalid question file: ' + source);
  }
  const file = value as unknown as QuestionFile;
  const base = file.problem ?? findProblem(id);
  const generated = file.generatedExamples ?? [];
  if ((value.generatedExamples !== undefined && (!Array.isArray(value.generatedExamples) ||
    !value.generatedExamples.every((entry) => record(entry) && typeof entry.input === 'string' &&
      typeof entry.output === 'string' && typeof entry.approved === 'boolean'))) ||
    (base && (problemCaseCount(base) + generated.length > MAX_PROBLEM_CASES || (base.starterProject && generated.length)))) {
    throw new Error('Invalid generated examples or too many cases in question file: ' + source);
  }
  return file;
}

export function questionDirectory(databasePath: string) {
  return join(dirname(databasePath), 'question-bank');
}

export function relocateLegacyQuestionFiles(databasePath: string, bank: ReturnType<typeof openQuestionBank>) {
  const legacyDirectory = join(dirname(databasePath), 'questions');
  if (!lstatSync(legacyDirectory, { throwIfNoEntry: false })) return;

  const destination = questionDirectory(databasePath);
  const files = openQuestionBank(legacyDirectory).all().map((file) => {
    const existing = bank.get(file.id);
    if (existing && !isDeepStrictEqual(file, existing)) {
      throw new Error('Question files differ for ' + file.id + ' in ' + legacyDirectory + ' and ' +
        destination + '. Reconcile the two files before restarting.');
    }
    return { name: file.id + '.json', alreadyMoved: Boolean(existing) };
  });
  for (const { name, alreadyMoved } of files) {
    const source = join(legacyDirectory, name);
    if (!alreadyMoved) linkSync(source, join(destination, name));
    unlinkSync(source);
  }
}

export function openQuestionBank(directory?: string) {
  const memory = new Map<string, string>();
  if (directory) mkdirSync(directory, { recursive: true });

  function get(id: string): QuestionFile | undefined {
    if (!problemId.test(id)) return;
    const path = directory ? join(directory, id + '.json') : id;
    let json: string | undefined;
    if (directory) {
      const stat = lstatSync(path, { throwIfNoEntry: false });
      if (!stat) return;
      if (!stat.isFile()) throw new Error('Expected a regular question file: ' + path);
      json = readFileSync(path, 'utf8');
    } else {
      json = memory.get(id);
    }
    if (json === undefined) return;
    let value: unknown;
    try {
      value = JSON.parse(json);
    } catch (error) {
      throw new Error('Could not parse question file: ' + path, { cause: error });
    }
    return validate(value, id, path);
  }

  function write(file: QuestionFile, replace = false) {
    const { id } = file;
    validate(file, id, id + '.json');
    const json = JSON.stringify(file, null, 2) + '\n';
    if (!directory) {
      if (!replace && memory.has(id)) throw new Error('Question already exists: ' + id);
      memory.set(id, json);
      return;
    }
    const destination = join(directory, id + '.json');
    const temporary = mkdtempSync(join(directory, '.write-'));
    try {
      const path = join(temporary, 'question.json');
      writeFileSync(path, json, { flag: 'wx' });
      if (replace) renameSync(path, destination);
      else linkSync(path, destination);
    } finally {
      rmSync(temporary, { recursive: true, force: true });
    }
  }

  function all() {
    const ids = directory
      ? readdirSync(directory).filter((name) => name.endsWith('.json')).map((name) => name.slice(0, -5))
      : [...memory.keys()];
    return ids.map((id) => {
      if (!problemId.test(id)) throw new Error('Invalid question filename: ' + id + '.json');
      return get(id);
    }).filter((file) => file !== undefined)
      .sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? '') || a.id.localeCompare(b.id));
  }

  function remove(id: string) {
    if (!problemId.test(id)) throw new Error('Invalid question ID: ' + id);
    if (directory) unlinkSync(join(directory, id + '.json'));
    else memory.delete(id);
  }

  function migrate(files: QuestionFile[]) {
    const pending: Array<{ file: QuestionFile; replace: boolean }> = [];
    for (const file of files) {
      validate(file, file.id, file.id + '.json');
      const existing = get(file.id);
      if (!existing) {
        pending.push({ file, replace: false });
        continue;
      }
      if (isDeepStrictEqual(existing.companies, file.companies)) {
        if (isDeepStrictEqual(existing.problem, file.problem)) continue;
        // The legacy approval action can turn an empty test list into the visible examples.
        // Keep that approval when it is the only difference between the two definitions.
        const older = file.problem;
        const newer = existing.problem;
        if (older && newer && isDeepStrictEqual(
          { ...older, testCases: undefined }, { ...newer, testCases: undefined },
        )) {
          if (older.testCases?.length === 0 && isDeepStrictEqual(newer.testCases, newer.examples)) continue;
          if (newer.testCases?.length === 0 && isDeepStrictEqual(older.testCases, older.examples)) {
            pending.push({ file: { ...existing, problem: older }, replace: true });
            continue;
          }
        }
      }
      throw new Error('The legacy question bank and JSON differ for ' + file.id +
        '. Back up questions.sqlite and reconcile this question before restarting.');
    }
    for (const { file, replace } of pending) write(file, replace);
  }

  return { get, all, write, remove, migrate };
}
