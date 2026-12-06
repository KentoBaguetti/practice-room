import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { functionValueTypes, isFunctionParameterType, problemDifficulties, suppliedParameterGuide, suppliedTypes } from '../domain.ts';
import type { ClassSignature, FunctionParameter, FunctionSignature } from '../domain.ts';
import { MAX_CLASS_METHODS, MAX_IMPORT_BYTES, MAX_IMPORT_CASES, emptyClassSignature, emptyFunctionSignature } from '../import-domain.ts';
import type { ImportCase, ImportFormat, ImportSource, ProblemDraft } from '../import-domain.ts';
import { normalizeTopics } from '../problem-topics.ts';
import { matchesType, validArguments } from './function-values.ts';
import type { SeedProblem } from './problems.ts';
import { classSequence, invalidClassReturn } from './class-values.ts';
import { pythonClassStarter, solutionStarters } from './solution-starters.ts';

export class InvalidImport extends Error {}

export function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new InvalidImport('Expected a structured draft.');
  return value as Record<string, unknown>;
}

function stringField(value: unknown, name: string, limit: number, required = false): string {
  if (typeof value !== 'string' || Buffer.byteLength(value) > limit || (required && !value.trim())) {
    throw new InvalidImport(name + ' must be ' + (required ? 'nonempty text' : 'text') + ', up to ' + limit + ' bytes.');
  }
  return value;
}

function strings(value: unknown, name: string, count: number, limit: number): string[] {
  if (!Array.isArray(value) || value.length > count) throw new InvalidImport(name + ' can have up to ' + count + ' entries.');
  return [...new Set(value.map((entry) => stringField(entry, name, limit).trim()).filter(Boolean))];
}

export function parseCompanies(value: unknown): string[] {
  if (!Array.isArray(value)) throw new InvalidImport('Enter a list of company names.');
  const companies = new Map<string, string>();
  for (const entry of value) {
    if (typeof entry !== 'string') throw new InvalidImport('Company names must be text.');
    const name = entry.trim();
    if (Buffer.byteLength(name) > 100 || /[\r\n]/.test(name)) {
      throw new InvalidImport('Each company name must fit on one line and be up to 100 bytes.');
    }
    const key = name.toLowerCase();
    if (name && !companies.has(key)) companies.set(key, name);
  }
  if (companies.size > 20) throw new InvalidImport('Enter up to 20 company names.');
  return [...companies.values()];
}

function classValueType(value: unknown): 'int' | 'int[]' {
  if (value === 'int' || value === 'int[]') return value;
  throw new InvalidImport('Class methods must return int, int[], or void.');
}

const reserved = new Set(`
  False None True alignas alignof and and_eq arguments as asm assert async auto await bitand bitor bool
  break case catch char char8_t char16_t char32_t class co_await co_return co_yield compl concept const
  const_cast consteval constexpr constinit continue constructor debugger def del delete do double dynamic_cast elif else
  enum eval except explicit export exports extends extern false finally float for friend from function global
  globalThis goto if import in inline int is lambda let long main module mutable namespace new noexcept
  nonlocal not not_eq null nullptr operator or or_eq package pass private protected public raise register
  reinterpret_cast require requires return short TreeNode ListNode GraphNode Graph Solution signed sizeof static static_assert static_cast std struct super
  switch template this thread_local throw true try typedef typeid typename typeof union unsigned using var
  virtual void volatile wchar_t while with xor xor_eq yield
`.trim().split(/\s+/));

function identifier(value: unknown, label: string) {
  const name = stringField(value, label, 40, true).trim();
  if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(name) || reserved.has(name)) {
    throw new InvalidImport(label + ' must be a portable identifier.');
  }
  return name;
}

function parseParameters(value: unknown): FunctionParameter[] {
  if (!Array.isArray(value) || value.length > 6) throw new InvalidImport('Use up to six parameters per constructor or method.');
  const parameters = value.map((entry): FunctionParameter => {
    const parameter = record(entry);
    const type = parameter.type;
    if (!isFunctionParameterType(type)) {
      throw new InvalidImport('Choose a supported parameter type such as int, string, int[][], a supplied node or graph type, or json.');
    }
    const name = identifier(parameter.name, 'Parameter name');
    if (name === 'self') throw new InvalidImport('Choose a parameter name other than self, which is supplied in Python.');
    return { name, type };
  });
  if (new Set(parameters.map(({ name }) => name)).size !== parameters.length) {
    throw new InvalidImport('Use a different name for each parameter.');
  }
  return parameters;
}

function parseSignature(value: unknown): FunctionSignature {
  const input = record(value);
  const returnType = functionValueTypes.find((type) => type === input.returnType);
  if (!returnType) throw new InvalidImport('Choose a supported function return type.');
  return { name: identifier(input.name, 'Function name'), parameters: parseParameters(input.parameters), returnType };
}

function parseClassSignature(value: unknown): ClassSignature {
  const input = record(value);
  if (!Array.isArray(input.methods) || !input.methods.length || input.methods.length > MAX_CLASS_METHODS) {
    throw new InvalidImport('Declare between 1 and ' + MAX_CLASS_METHODS + ' class methods.');
  }
  const methods = input.methods.map((entry) => {
    const method = record(entry);
    return {
      name: identifier(method.name, 'Method name'),
      parameters: parseParameters(method.parameters),
      returnType: method.returnType === 'void' ? 'void' as const : classValueType(method.returnType),
    };
  });
  if (new Set(methods.map(({ name }) => name)).size !== methods.length) {
    throw new InvalidImport('Use a different name for each class method.');
  }
  return { name: identifier(input.name, 'Class name'), constructorParameters: parseParameters(input.constructorParameters), methods };
}

export function parseImportFormat(value: unknown): ImportFormat {
  if (value === undefined || value === 'auto') return 'auto';
  if (value === 'class' || value === 'function') return value;
  throw new InvalidImport('Choose Auto-detect, Function signature, or Class design.');
}

export function parseImportSource(value: unknown): ImportSource {
  const source = record(value);
  const content = stringField(source.content, 'Source', MAX_IMPORT_BYTES, true).replace(/^\uFEFF/, '');
  if (content.includes('\u0000')) throw new InvalidImport('Upload a UTF-8 text file.');
  if (source.kind === 'prompt' || source.kind === 'statement') return { kind: source.kind, content };
  if (source.kind !== 'file') throw new InvalidImport('Choose a file, problem statement, or prompt.');
  const name = stringField(source.name, 'Filename', 512, true);
  if (!/\.(md|txt)$/i.test(name)) throw new InvalidImport('Choose a Markdown (.md) or plain-text (.txt) file.');
  return { kind: 'file', name, content };
}

function parseCase(value: unknown, index: number, { signature, classSignature }: Pick<ProblemDraft, 'signature' | 'classSignature'>): ImportCase {
  const entry = record(value);
  const label = 'Case ' + (index + 1);
  const input = stringField(entry.input, label + ' input', 12 * 1024);
  const output = stringField(entry.output, label + ' expected result', 16 * 1024);
  if (signature) {
    if (!validArguments(input, signature, 'cpp')) {
      const hints = suppliedTypes(signature).map((type) => type + '. ' + suppliedParameterGuide[type].input);
      throw new InvalidImport([label + ' needs a JSON array matching the declared argument types in signature order.', ...hints].join(' '));
    }
    let returned: unknown;
    try { returned = JSON.parse(output); } catch {
      throw new InvalidImport(label + ' needs a JSON return value.');
    }
    if (!matchesType(returned, signature.returnType, 'cpp')) {
      throw new InvalidImport(label + ' needs an expected return value of type ' + signature.returnType + '.');
    }
  }
  if (classSignature) {
    const sequence = classSequence(input, classSignature, 'cpp');
    if (!sequence) throw new InvalidImport(label + ' needs valid constructorArgs and calls matching the declared class API. Integers must fit in 32 bits.');
    let returned: unknown;
    try { returned = JSON.parse(output); } catch {
      throw new InvalidImport(label + ' needs a JSON array of expected method results.');
    }
    if (!Array.isArray(returned) || returned.length !== sequence.calls.length) {
      throw new InvalidImport(label + ' needs one expected result per method call, excluding the constructor.');
    }
    const invalid = invalidClassReturn(sequence.calls, returned, classSignature, 'cpp');
    if (invalid >= 0) {
      const { method } = sequence.calls[invalid];
      const type = classSignature.methods.find(({ name }) => name === method)?.returnType;
      throw new InvalidImport(label + ' call ' + (invalid + 1) + ' (' + method + ') needs ' + (type === 'void' ? 'a null result.' : 'a result of type ' + type + '.'));
    }
  }
  const { origin, visibility, approved } = entry;
  if ((origin !== 'source' && origin !== 'generated' && origin !== 'manual')
      || (visibility !== 'sample' && visibility !== 'hidden') || typeof approved !== 'boolean') {
    throw new InvalidImport(label + ' needs a valid source, visibility, and approval status.');
  }
  return { input, output, origin, visibility, approved };
}

export function parseProblemDraft(value: unknown): ProblemDraft {
  const draft = record(value);
  const { format } = draft;
  const difficulty = problemDifficulties.find((option) => option === draft.difficulty);
  if (format !== 'function' && format !== 'class') throw new InvalidImport('Use a function signature for algorithms, or choose Class design for a stateful API.');
  if (!difficulty) throw new InvalidImport('Choose Easy, Medium, or Hard.');
  const signature = format === 'function' ? parseSignature(draft.signature) : undefined;
  const classSignature = format === 'class' ? parseClassSignature(draft.classSignature) : undefined;
  if (!Array.isArray(draft.cases) || draft.cases.length > MAX_IMPORT_CASES) {
    throw new InvalidImport('Use up to ' + MAX_IMPORT_CASES + ' cases per problem.');
  }
  return {
    title: stringField(draft.title, 'Title', 120, true).trim(),
    statement: stringField(draft.statement, 'Statement', MAX_IMPORT_BYTES, true).trim(),
    inputFormat: stringField(draft.inputFormat, 'Input description', 4096).trim(),
    outputFormat: stringField(draft.outputFormat, 'Output description', 4096).trim(),
    difficulty, format, signature, classSignature,
    companies: draft.companies === undefined ? [] : parseCompanies(draft.companies),
    topics: normalizeTopics(strings(draft.topics, 'Topics', 8, 48)),
    constraints: strings(draft.constraints, 'Constraints', 12, 300),
    cases: draft.cases.map((entry, index) => parseCase(entry, index, { signature, classSignature })),
  };
}

export function manualDraft(source: ImportSource, format: ImportFormat): ProblemDraft {
  const statement = source.kind === 'prompt' ? '' : source.content.trim();
  const lines = statement.split(/\r?\n/);
  const firstLine = lines[0].replace(/^#{1,6}\s+/, '').trim();
  const title = source.kind === 'file' ? source.name.replace(/\.(md|txt)$/i, '') : firstLine;
  // Keep the original text together so hand-written examples are visible during review.
  return {
    title: [...title].slice(0, 30).join(''), statement, inputFormat: '', outputFormat: '',
    difficulty: 'Easy', topics: [], companies: [], constraints: [], format: format === 'class' ? 'class' : 'function', cases: [],
    ...(format === 'class' ? { classSignature: emptyClassSignature() } : { signature: emptyFunctionSignature() }),
  };
}

export function importedProblem(draft: ProblemDraft): SeedProblem {
  const { title, statement, inputFormat, outputFormat, difficulty, topics, constraints, signature, classSignature, cases } = draft;
  const metadata = { id: 'imported-' + randomUUID(), title, statement, inputFormat, outputFormat, difficulty, topics, constraints };
  const examples = cases.filter(({ visibility }) => visibility === 'sample').map(({ input, output }) => ({ input, output }));
  const testCases = cases.filter(({ approved }) => approved).map(({ input, output }) => ({ input, output }));
  const base = { ...metadata, examples, testCases, hidden: [] };
  if (classSignature) return { ...base, classSignature, starters: { python: pythonClassStarter(classSignature) } };
  if (!signature) throw new InvalidImport('Add a function signature.');
  const { name, parameters, returnType } = signature;
  return {
    ...base,
    signature: { names: { python: name, javascript: name, cpp: name }, parameters, returnType, style: 'solution' },
    starters: solutionStarters(signature),
  };
}

export function draftFromAgent(response: unknown, source: ImportSource, format: ImportFormat): ProblemDraft {
  const draft = record(response);
  if (format === 'class' && draft.format !== 'class') {
    throw new InvalidImport('Class design was selected. Return format "class" and a classSignature.');
  }
  if (format === 'function' && draft.format !== 'function') {
    throw new InvalidImport('Function signature was selected. Return format "function" and a signature.');
  }
  const examples = source.kind === 'prompt' ? [] : draft.examples;
  if (!Array.isArray(examples)) throw new InvalidImport('The model did not return source examples in the expected format.');
  return parseProblemDraft({
    ...draft,
    companies: [],
    cases: examples.map((example) => ({ ...record(example), origin: 'source', visibility: 'sample', approved: false })),
  });
}

export function casesFromAgent(response: unknown, draft: Pick<ProblemDraft, 'signature' | 'classSignature'> & { cases: { input: string }[] }, limit: number): ImportCase[] {
  const { cases } = record(response);
  if (!Array.isArray(cases) || !cases.length || cases.length > limit) {
    throw new InvalidImport('The model did not return a usable batch of test cases.');
  }
  function inputValue(input: string): unknown {
    if (draft.classSignature) return classSequence(input, draft.classSignature, 'python') ?? input;
    if (draft.signature) {
      try { return JSON.parse(input); } catch { return input; }
    }
    return input.replace(/\r\n/g, '\n');
  }
  const seenInputs = draft.cases.map(({ input }) => inputValue(input));
  const distinct: ImportCase[] = [];
  for (const [index, entry] of cases.entries()) {
    const candidate = parseCase(
      { ...record(entry), origin: 'generated', visibility: 'sample', approved: false }, index, draft,
    );
    const input = inputValue(candidate.input);
    if (seenInputs.some((seen) => isDeepStrictEqual(seen, input))) continue;
    seenInputs.push(input);
    distinct.push(candidate);
  }
  if (!distinct.length) throw new InvalidImport('All generated inputs duplicate existing cases. Generate different inputs.');
  return distinct;
}
