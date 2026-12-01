import { randomUUID } from 'node:crypto';
import { isFunctionParameterType, suppliedParameterGuide, suppliedTypes } from '../domain.ts';
import type { FunctionParameter, FunctionSignature, FunctionValueType } from '../domain.ts';
import { MAX_IMPORT_BYTES, MAX_IMPORT_CASES } from '../import-domain.ts';
import type { ImportCase, ImportSource, ProblemDraft } from '../import-domain.ts';
import { matchesType, validArguments } from './function-values.ts';
import type { SeedProblem } from './problems.ts';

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

function valueType(value: unknown): FunctionValueType {
  if (value === 'int' || value === 'int[]') return value;
  throw new InvalidImport('Function return values must use int or int[].');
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
    throw new InvalidImport(label + ' must be a portable function or parameter name.');
  }
  return name;
}

function parseSignature(value: unknown): FunctionSignature {
  const input = record(value);
  if (!Array.isArray(input.parameters) || input.parameters.length > 6) throw new InvalidImport('Use up to six function parameters.');
  const parameters = input.parameters.map((entry): FunctionParameter => {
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
  return { name: identifier(input.name, 'Function name'), parameters, returnType: valueType(input.returnType) };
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

function parseCase(value: unknown, index: number, signature?: FunctionSignature): ImportCase {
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
  const { origin, visibility, approved } = entry;
  if ((origin !== 'source' && origin !== 'generated' && origin !== 'manual')
      || (visibility !== 'sample' && visibility !== 'hidden') || typeof approved !== 'boolean') {
    throw new InvalidImport(label + ' needs a valid source, visibility, and approval status.');
  }
  return { input, output, origin, visibility, approved };
}

export function parseProblemDraft(value: unknown): ProblemDraft {
  const draft = record(value);
  const { format, difficulty } = draft;
  if (format !== 'stdio' && format !== 'function') throw new InvalidImport('Choose a submission format.');
  if (difficulty !== 'Easy' && difficulty !== 'Medium') throw new InvalidImport('Choose Easy or Medium.');
  const signature = format === 'function' ? parseSignature(draft.signature) : undefined;
  if (!Array.isArray(draft.cases) || draft.cases.length > MAX_IMPORT_CASES) {
    throw new InvalidImport('Use up to ' + MAX_IMPORT_CASES + ' cases per problem.');
  }
  return {
    title: stringField(draft.title, 'Title', 120, true).trim(),
    statement: stringField(draft.statement, 'Statement', MAX_IMPORT_BYTES, true).trim(),
    inputFormat: stringField(draft.inputFormat, 'Input description', 4096).trim(),
    outputFormat: stringField(draft.outputFormat, 'Output description', 4096).trim(),
    difficulty, format, signature,
    topics: strings(draft.topics, 'Topics', 8, 48),
    constraints: strings(draft.constraints, 'Constraints', 12, 300),
    cases: draft.cases.map((entry, index) => parseCase(entry, index, signature)),
  };
}

export function manualDraft(source: ImportSource): ProblemDraft {
  const statement = source.kind === 'prompt' ? '' : source.content.trim();
  const lines = statement.split(/\r?\n/);
  const firstLine = lines[0].replace(/^#{1,6}\s+/, '').trim();
  const title = source.kind === 'file' ? source.name.replace(/\.(md|txt)$/i, '') : firstLine;
  // Keep the original text together so hand-written examples are visible during review.
  return {
    title: [...title].slice(0, 30).join(''), statement, inputFormat: '', outputFormat: '',
    difficulty: 'Easy', topics: [], constraints: [], format: 'stdio', cases: [],
  };
}

function annotation(type: string, language: 'python' | 'cpp' | 'javascript'): string {
  if (type.endsWith('[]')) {
    const item = annotation(type.slice(0, -2), language);
    if (language === 'python') return 'list[' + item + ']';
    if (language === 'cpp') return 'std::vector<' + item + '>';
    return item + '[]';
  }
  const types: Record<string, Record<typeof language, string>> = {
    int: { python: 'int', cpp: 'int', javascript: 'number' },
    number: { python: 'float', cpp: 'double', javascript: 'number' },
    bool: { python: 'bool', cpp: 'bool', javascript: 'boolean' },
    string: { python: 'str', cpp: 'std::string', javascript: 'string' },
    TreeNode: { python: 'TreeNode | None', cpp: 'TreeNode*', javascript: 'TreeNode | null' },
    ListNode: { python: 'ListNode | None', cpp: 'ListNode*', javascript: 'ListNode | null' },
    GraphNode: { python: 'GraphNode | None', cpp: 'GraphNode*', javascript: 'GraphNode | null' },
    Graph: { python: 'Graph', cpp: 'Graph', javascript: 'Graph' },
    json: { python: 'object', cpp: 'nlohmann::json', javascript: '*' },
  };
  return types[type][language];
}

const suppliedDefinitions = {
  TreeNode: {
    python: [
      'class TreeNode:',
      '    def __init__(self, val=0, left=None, right=None):',
      '        self.val = val',
      '        self.left = left',
      '        self.right = right',
    ],
    javascript: [
      'class TreeNode {',
      '  constructor(val = 0, left = null, right = null) {',
      '    this.val = val;',
      '    this.left = left;',
      '    this.right = right;',
      '  }',
      '}',
    ],
    cpp: [
      'struct TreeNode {',
      '    int val;',
      '    TreeNode* left;',
      '    TreeNode* right;',
      '    TreeNode(int val = 0, TreeNode* left = nullptr, TreeNode* right = nullptr)',
      '        : val(val), left(left), right(right) {}',
      '};',
    ],
  },
  ListNode: {
    python: [
      'class ListNode:',
      '    def __init__(self, val=0, next=None):',
      '        self.val = val',
      '        self.next = next',
    ],
    javascript: [
      'class ListNode {',
      '  constructor(val = 0, next = null) {',
      '    this.val = val;',
      '    this.next = next;',
      '  }',
      '}',
    ],
    cpp: [
      'struct ListNode {',
      '    int val;',
      '    ListNode* next;',
      '    ListNode(int val = 0, ListNode* next = nullptr) : val(val), next(next) {}',
      '};',
    ],
  },
  GraphNode: {
    python: [
      'class GraphNode:',
      '    def __init__(self, val=0, neighbors=None):',
      '        self.val = val',
      '        self.neighbors = [] if neighbors is None else neighbors',
    ],
    javascript: [
      'class GraphNode {',
      '  constructor(val = 0, neighbors = []) {',
      '    this.val = val;',
      '    this.neighbors = neighbors;',
      '  }',
      '}',
    ],
    cpp: [
      'struct GraphNode {',
      '    int val;',
      '    std::vector<GraphNode*> neighbors;',
      '    GraphNode(int val = 0, std::vector<GraphNode*> neighbors = {})',
      '        : val(val), neighbors(neighbors) {}',
      '};',
    ],
  },
  Graph: {
    python: [
      'class Graph:',
      '    def __init__(self, adjacency=None):',
      '        self.adjacency = [] if adjacency is None else adjacency',
    ],
    javascript: [
      'class Graph {',
      '  constructor(adjacency = []) {',
      '    this.adjacency = adjacency;',
      '  }',
      '}',
    ],
    cpp: [
      'struct Graph {',
      '    std::vector<std::vector<int>> adjacency;',
      '};',
    ],
  },
} as const;

function solutionStarters(signature: FunctionSignature): SeedProblem['starters'] {
  const { name, parameters, returnType } = signature;
  function documented(language: keyof SeedProblem['starters']) {
    return suppliedTypes(signature).flatMap((type) => {
      const lines = ['Practice Room provides this type.', ...suppliedDefinitions[type][language]];
      return language === 'python'
        ? [...lines.map((line) => '# ' + line), '']
        : ['/**', ...lines.map((line) => ' * ' + line), ' */', ''];
    });
  }

  const pyParams = ['self', ...parameters.map(({ name, type }) => name + ': ' + annotation(type, 'python'))].join(', ');
  const jsParams = parameters.map((parameter) => parameter.name).join(', ');
  const cppParams = parameters.map(({ name, type }) => {
    const valueType = annotation(type, 'cpp');
    return (type.endsWith('[]') || type === 'string' || type === 'json' ? 'const ' + valueType + '&' : valueType) + ' ' + name;
  }).join(', ');
  const array = returnType === 'int[]';
  const cppIncludes = [
    ...(array || parameters.some(({ type }) => type.endsWith('[]')) ? ['#include <vector>'] : []),
    ...(parameters.some(({ type }) => type === 'string' || type.startsWith('string[')) ? ['#include <string>'] : []),
    ...(parameters.some(({ type }) => type === 'json') ? ['#include <nlohmann/json.hpp>'] : []),
  ];

  return {
    python: [
      ...documented('python'),
      'class Solution:',
      '    def ' + name + '(' + pyParams + ') -> ' + annotation(returnType, 'python') + ':',
      '        return ' + (array ? '[]' : '0'), '',
    ].join('\n'),
    javascript: [
      ...documented('javascript'),
      'class Solution {',
      '  /**',
      ...parameters.map(({ name, type }) => '   * @param {' + annotation(type, 'javascript') + '} ' + name),
      '   * @returns {' + annotation(returnType, 'javascript') + '}',
      '   */',
      '  ' + name + '(' + jsParams + ') {',
      '    return ' + (array ? '[]' : '0') + ';',
      '  }',
      '}', '',
    ].join('\n'),
    cpp: [
      ...documented('cpp'),
      ...(cppIncludes.length ? [...cppIncludes, ''] : []),
      'class Solution {',
      'public:',
      '    ' + annotation(returnType, 'cpp') + ' ' + name + '(' + cppParams + ') {',
      '        return ' + (array ? '{}' : '0') + ';',
      '    }',
      '};', '',
    ].join('\n'),
  };
}

export function importedProblem(draft: ProblemDraft): SeedProblem {
  const { title, statement, inputFormat, outputFormat, difficulty, topics, constraints, signature, cases } = draft;
  const metadata = { id: 'imported-' + randomUUID(), title, statement, inputFormat, outputFormat, difficulty, topics, constraints };
  const examples = cases.filter(({ visibility }) => visibility === 'sample').map(({ input, output }) => ({ input, output }));
  const testCases = cases.filter(({ approved }) => approved).map(({ input, output }) => ({ input, output }));
  const base = { ...metadata, examples, testCases, hidden: [] };
  if (!signature) {
    return {
      ...base,
      starters: {
        python: 'import sys\n\n# Read input with sys.stdin and print your answer.\n',
        javascript: "const fs = require('node:fs');\nconst input = fs.readFileSync(0, 'utf8');\n",
        cpp: '#include <iostream>\n\nint main() {\n    // Read from std::cin and write to std::cout.\n}\n',
      },
    };
  }
  const { name, parameters, returnType } = signature;
  return {
    ...base,
    signature: { names: { python: name, javascript: name, cpp: name }, parameters, returnType, style: 'solution' },
    starters: solutionStarters(signature),
  };
}

export function draftFromAgent(response: unknown, source: ImportSource): ProblemDraft {
  const draft = record(response);
  const examples = source.kind === 'prompt' ? [] : draft.examples;
  if (!Array.isArray(examples)) throw new InvalidImport('The model did not return source examples in the expected format.');
  return parseProblemDraft({
    ...draft,
    cases: examples.map((example) => ({ ...record(example), origin: 'source', visibility: 'sample', approved: false })),
  });
}

export function casesFromAgent(response: unknown, draft: ProblemDraft, limit: number): ImportCase[] {
  const { cases } = record(response);
  if (!Array.isArray(cases) || !cases.length || cases.length > limit) {
    throw new InvalidImport('The model did not return a usable batch of test cases.');
  }
  return cases.map((entry, index) => parseCase(
    { ...record(entry), origin: 'generated', visibility: 'sample', approved: false }, index, draft.signature,
  ));
}
