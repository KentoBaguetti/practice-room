import { PYTHON_UNITTEST } from '../codebase-domain.ts';
import type { ProjectTestFramework } from './project-runners.ts';
import { solutionStarters } from './solution-starters.ts';
import type { ClassSequence, Example, FunctionSignature, Language, Problem } from '../domain.ts';

export interface StarterProject {
  /** Directory relative to the question bank’s starter-projects folder. */
  directory: string;
  revision: string;
  /** Optional file to open, relative to the project directory. */
  entryFile?: string;
  aiAssisted?: boolean;
  testFramework?: ProjectTestFramework;
}

export interface SeedProblem extends Omit<Problem, 'progress' | 'resume' | 'companies' | 'starter' | 'format' | 'signature' | 'testCount' | 'caseCount' | 'unapprovedGeneratedCount' | 'supportedLanguages'> {
  hidden: Example[];
  convertedFromStdio?: true;
  testCases?: Example[];
  starters: Partial<Record<Language, string>>;
  starterProject?: StarterProject;
  signature?: Omit<FunctionSignature, 'name'> & { names: Record<Language, string> };
}

function convertedSignature(name: string, parameters: FunctionSignature['parameters'], returnType: FunctionSignature['returnType']) {
  return {
    convertedFromStdio: true as const,
    signature: { names: { python: name, javascript: name, cpp: name }, parameters, returnType, style: 'solution' as const },
    starters: solutionStarters({ name, parameters, returnType }),
  };
}

function stackCase(steps: [method: string, args: unknown[], expected: number | null][]): Example {
  const sequence: ClassSequence = {
    constructorArgs: [],
    calls: steps.map(([method, args]) => ({ method, args })),
  };
  return { input: JSON.stringify(sequence), output: JSON.stringify(steps.map(([, , expected]) => expected)) };
}

export const problems: SeedProblem[] = [
  {
    id: 'duplicate-notifications',
    title: 'Fix Duplicate Notifications',
    difficulty: 'Medium',
    topics: ['Debugging', 'Python'],
    statement: 'The notification queue can deliver the same job more than once. A customer should receive one notification per job ID, even when that job is retried. Different jobs for the same customer should still send separate notifications. Trace the handler and delivery service, then fix how completed jobs are tracked. Review the tests in tests/test_worker.py for the expected behavior.',
    inputFormat: '',
    outputFormat: '',
    constraints: [],
    examples: [],
    hidden: [],
    starters: {},
    starterProject: {
      directory: 'duplicate-notifications',
      revision: 'v1',
      entryFile: 'notifications/worker.py',
      aiAssisted: true,
      testFramework: PYTHON_UNITTEST,
    },
  },
  {
    id: 'pair-sum',
    title: 'Pair Sum',
    difficulty: 'Easy',
    topics: ['Arrays', 'Hash maps'],
    statement: 'Given an array of integers and a target, return the zero-based indices of two distinct elements whose sum equals the target. Exactly one pair exists. Return the smaller index first.',
    inputFormat: 'An integer array nums and an integer target.',
    outputFormat: 'Return the two indices as an array.',
    constraints: ['2 ≤ nums.length ≤ 100,000', 'Values and target are between −10⁹ and 10⁹.'],
    ...convertedSignature('pairSum', [{ name: 'nums', type: 'int[]' }, { name: 'target', type: 'int' }], 'int[]'),
    examples: [
      { input: '[[2,7,11,15],9]', output: '[0,1]' },
      { input: '[[3,3],6]', output: '[0,1]' },
    ],
    hidden: [
      { input: '[[8,-4,3,4,9],0]', output: '[1,3]' },
      { input: '[[-20,-3,-7,2,7],-10]', output: '[1,2]' },
      { input: '[[7,2,3,4,12],11]', output: '[0,3]' },
    ],
  },
  {
    id: 'two-sum',
    title: 'Two Sum',
    difficulty: 'Easy',
    topics: ['Arrays', 'Hash maps'],
    statement: 'Find two different elements that add up to the target. Return their zero-based indices in ascending order. Exactly one pair exists.',
    inputFormat: 'The function receives an array of integers and an integer target.',
    outputFormat: 'Return an array with the two indices.',
    constraints: ['2 ≤ nums.length ≤ 100,000', 'Values and target are between −10⁹ and 10⁹.'],
    signature: {
      names: { python: 'two_sum', javascript: 'twoSum', cpp: 'twoSum' },
      parameters: [{ name: 'nums', type: 'int[]' }, { name: 'target', type: 'int' }],
      returnType: 'int[]',
    },
    examples: [
      { input: '[[2, 7, 11, 15], 9]', output: '[0, 1]' },
      { input: '[[3, 2, 4], 6]', output: '[1, 2]' },
    ],
    hidden: [
      { input: '[[3, 3], 6]', output: '[0, 1]' },
      { input: '[[8, -4, 3, 4, 9], 0]', output: '[1, 3]' },
      { input: '[[-20, -3, -7, 2, 7], -10]', output: '[1, 2]' },
    ],
    starters: {
      python: 'def two_sum(nums: list[int], target: int) -> list[int]:\n    # Return the two indices.\n    return []\n',
      javascript: 'function twoSum(nums, target) {\n  // Return the two indices.\n  return [];\n}\n',
      cpp: [
        "#include <vector>",
        "",
        "std::vector<int> twoSum(const std::vector<int>& nums, int target) {",
        "    // Return the two indices.",
        "    return {};",
        "}",
        '',
      ].join('\n'),
    },
  },
  {
    id: 'balanced-brackets',
    title: 'Balanced Brackets',
    difficulty: 'Easy',
    topics: ['Stacks', 'Strings'],
    statement: 'Check whether every opening bracket has a matching closing bracket in the correct order. A closing bracket must match the most recent unmatched opening bracket.',
    inputFormat: 'A string brackets containing only characters from ()[]{}.',
    outputFormat: 'Return true if the brackets are balanced, or false otherwise.',
    constraints: ['1 ≤ length ≤ 100,000'],
    ...convertedSignature('isBalanced', [{ name: 'brackets', type: 'string' }], 'bool'),
    examples: [
      { input: '["([]){}"]', output: 'true' },
      { input: '["([)]"]', output: 'false' },
    ],
    hidden: [
      { input: '["]["]', output: 'false' },
      { input: '["{{[()]}}"]', output: 'true' },
      { input: '["(()"]', output: 'false' },
    ],
  },
  {
    id: 'min-stack',
    title: 'Min Stack',
    difficulty: 'Medium',
    topics: ['Stacks', 'Class design'],
    statement: 'Implement a stack that supports push, pop, top, and retrieving its minimum. Each operation must take O(1) time.',
    inputFormat: 'Each case creates an empty MinStack, then calls the listed methods in order on that instance.',
    outputFormat: 'push(val) adds a value and pop() removes the top value. Neither returns a value. top() returns the top value and getMin() returns the smallest value currently in the stack.',
    constraints: [
      'Values are signed 32-bit integers.',
      'The stack is nonempty when pop(), top(), or getMin() is called.',
    ],
    classSignature: {
      name: 'MinStack',
      constructorParameters: [],
      methods: [
        { name: 'push', parameters: [{ name: 'val', type: 'int' }], returnType: 'void' },
        { name: 'pop', parameters: [], returnType: 'void' },
        { name: 'top', parameters: [], returnType: 'int' },
        { name: 'getMin', parameters: [], returnType: 'int' },
      ],
    },
    examples: [
      stackCase([['push', [4], null], ['push', [2], null], ['getMin', [], 2], ['pop', [], null], ['getMin', [], 4]]),
      stackCase([['push', [1], null], ['push', [1], null], ['pop', [], null], ['getMin', [], 1], ['top', [], 1]]),
    ],
    hidden: [
      stackCase([['push', [-7], null], ['push', [5], null], ['top', [], 5], ['getMin', [], -7]]),
      stackCase([['push', [0], null], ['pop', [], null], ['push', [3], null], ['getMin', [], 3], ['top', [], 3]]),
    ],
    starters: {
      python: [
        'class MinStack:',
        '    def __init__(self) -> None:',
        '        pass',
        '',
        '    def push(self, val: int) -> None:',
        '        pass',
        '',
        '    def pop(self) -> None:',
        '        pass',
        '',
        '    def top(self) -> int:',
        '        pass',
        '',
        '    def getMin(self) -> int:',
        '        pass',
        '',
      ].join('\n'),
    },
  },
  {
    id: 'shortest-route',
    title: 'Shortest Route',
    difficulty: 'Medium',
    topics: ['Graphs', 'Breadth-first search'],
    statement: 'Find the minimum number of edges needed to travel from vertex 1 to vertex n in an undirected graph. Some destinations may be unreachable.',
    inputFormat: 'The number of vertices n and a list of undirected edges. Each edge contains two vertex numbers.',
    outputFormat: 'Return the minimum number of edges, or -1 if vertex n is unreachable.',
    constraints: ['1 ≤ n ≤ 100,000', '0 ≤ edges.length ≤ 200,000', 'Vertices are numbered from 1 to n.'],
    ...convertedSignature('shortestRoute', [{ name: 'n', type: 'int' }, { name: 'edges', type: 'int[][]' }], 'int'),
    examples: [
      { input: '[5,[[1,2],[2,3],[1,4],[4,5]]]', output: '2' },
      { input: '[3,[[1,2]]]', output: '-1' },
    ],
    hidden: [
      { input: '[1,[]]', output: '0' },
      { input: '[4,[[1,2],[2,3],[3,1],[3,4]]]', output: '2' },
    ],
  },
];

export function findProblem(id: string) {
  return problems.find((problem) => problem.id === id);
}
