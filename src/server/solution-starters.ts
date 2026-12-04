import { cppClassBinding, javascriptClassBinding, suppliedTypes } from '../domain.ts';
import type { ClassSignature, FunctionParameter, FunctionSignature, Language } from '../domain.ts';
import type { SeedProblem } from './problems.ts';

function annotation(type: string, language: Language): string {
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

function documented(parameters: FunctionParameter[], language: Language) {
  return suppliedTypes({ parameters }).flatMap((type) => {
    const lines = ['Practice Room provides this type.', ...suppliedDefinitions[type][language]];
    return language === 'python'
      ? [...lines.map((line) => '# ' + line), '']
      : ['/**', ...lines.map((line) => ' * ' + line), ' */', ''];
  });
}

function pythonParameters(parameters: FunctionParameter[]) {
  return ['self', ...parameters.map(({ name, type }) => name + ': ' + annotation(type, 'python'))].join(', ');
}

export function pythonClassStarter({ name, constructorParameters, methods }: ClassSignature): string {
  const parameters = [...constructorParameters, ...methods.flatMap((method) => method.parameters)];
  return [
    ...documented(parameters, 'python'),
    'class ' + name + ':',
    '    def __init__(' + pythonParameters(constructorParameters) + ') -> None:',
    '        pass',
    ...methods.flatMap(({ name, parameters, returnType }) => [
      '',
      '    def ' + name + '(' + pythonParameters(parameters) + ') -> ' + (returnType === 'void' ? 'None' : annotation(returnType, 'python')) + ':',
      '        raise NotImplementedError',
    ]),
    '',
  ].join('\n');
}

export function javascriptClassStarter({ name, constructorParameters, methods }: ClassSignature): string {
  const parameters = [...constructorParameters, ...methods.flatMap((method) => method.parameters)];
  function parameterDocs(parameters: FunctionParameter[]) {
    return parameters.map(({ name, type }) => '   * @param {' + annotation(type, 'javascript') + '} ' + name);
  }
  function argumentNames(parameters: FunctionParameter[]) {
    return parameters.map(({ name }) => javascriptClassBinding(name)).join(', ');
  }
  return [
    ...documented(parameters, 'javascript'),
    'class ' + javascriptClassBinding(name) + ' {',
    ...(constructorParameters.length ? ['  /**', ...parameterDocs(constructorParameters), '   */'] : []),
    '  constructor(' + argumentNames(constructorParameters) + ') {',
    '  }',
    ...methods.flatMap(({ name, parameters, returnType }) => [
      '',
      '  /**',
      ...parameterDocs(parameters),
      '   * @returns {' + (returnType === 'void' ? 'void' : annotation(returnType, 'javascript')) + '}',
      '   */',
      '  ' + name + '(' + argumentNames(parameters) + ') {',
      "    throw new Error('Implement " + name + "');",
      '  }',
    ]),
    '}',
    '',
  ].join('\n');
}

function cppParameters(parameters: FunctionParameter[]) {
  return parameters.map(({ name, type }) => {
    const valueType = annotation(type, 'cpp');
    return (type.endsWith('[]') || type === 'string' || type === 'json' ? 'const ' + valueType + '&' : valueType) + ' ' + name;
  }).join(', ');
}

function cppHeaders(parameters: FunctionParameter[], returns: string[]) {
  const types = [...parameters.map(({ type }) => type), ...returns];
  return [
    ...(types.some((type) => type.endsWith('[]')) ? ['#include <vector>'] : []),
    ...(types.some((type) => type.startsWith('string')) ? ['#include <string>'] : []),
    ...(types.includes('json') ? ['#include <nlohmann/json.hpp>'] : []),
  ];
}

export function cppClassStarter(signature: ClassSignature): string {
  const { constructorParameters, methods } = signature;
  const name = cppClassBinding(signature);
  const parameters = [...constructorParameters, ...methods.flatMap((method) => method.parameters)];
  const includes = cppHeaders(parameters, methods.map(({ returnType }) => returnType));
  return [
    ...documented(parameters, 'cpp'),
    ...includes,
    '#include <stdexcept>',
    '',
    'class ' + name + ' {',
    'public:',
    '    ' + name + '(' + cppParameters(constructorParameters) + ') {',
    '    }',
    ...methods.flatMap(({ name, parameters, returnType }) => [
      '',
      '    ' + (returnType === 'void' ? 'void' : annotation(returnType, 'cpp')) + ' ' + name + '(' + cppParameters(parameters) + ') {',
      '        throw std::logic_error("Implement ' + name + '");',
      '    }',
    ]),
    '};',
    '',
  ].join('\n');
}

export function solutionStarters(signature: FunctionSignature): SeedProblem['starters'] {
  const { name, parameters, returnType } = signature;
  const pyParams = pythonParameters(parameters);
  const jsParams = parameters.map((parameter) => parameter.name).join(', ');
  const cppParams = cppParameters(parameters);
  const defaultValue = returnType.endsWith('[]') ? '[]' : returnType === 'bool' ? 'false' : returnType === 'string' ? "''" : '0';
  const cppIncludes = cppHeaders(parameters, [returnType]);

  return {
    python: [
      ...documented(parameters, 'python'),
      'class Solution:',
      '    def ' + name + '(' + pyParams + ') -> ' + annotation(returnType, 'python') + ':',
      '        return ' + (returnType === 'bool' ? 'False' : defaultValue), '',
    ].join('\n'),
    javascript: [
      ...documented(parameters, 'javascript'),
      'class Solution {',
      '  /**',
      ...parameters.map(({ name, type }) => '   * @param {' + annotation(type, 'javascript') + '} ' + name),
      '   * @returns {' + annotation(returnType, 'javascript') + '}',
      '   */',
      '  ' + name + '(' + jsParams + ') {',
      '    return ' + defaultValue + ';',
      '  }',
      '}', '',
    ].join('\n'),
    cpp: [
      ...documented(parameters, 'cpp'),
      ...(cppIncludes.length ? [...cppIncludes, ''] : []),
      'class Solution {',
      'public:',
      '    ' + annotation(returnType, 'cpp') + ' ' + name + '(' + cppParams + ') {',
      '        return {};',
      '    }',
      '};', '',
    ].join('\n'),
  };
}
