import type { ClassSequence, Example, FunctionSignature, Language, Problem } from '../domain.ts';

export interface StarterProject {
  /** Directory relative to starter-projects/. */
  directory: string;
  revision: string;
  /** Optional file to open, relative to the project directory. */
  entryFile?: string;
  aiAssisted?: boolean;
  testFramework?: 'python-unittest';
}

export interface SeedProblem extends Omit<Problem, 'progress' | 'companies' | 'starter' | 'format' | 'signature' | 'testCount' | 'caseCount' | 'unapprovedGeneratedCount' | 'supportedLanguages'> {
  hidden: Example[];
  testCases?: Example[];
  starters: Partial<Record<Language, string>>;
  starterProject?: StarterProject;
  signature?: Omit<FunctionSignature, 'name'> & { names: Record<Language, string> };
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
      testFramework: 'python-unittest',
    },
  },
  {
    id: 'pair-sum',
    title: 'Pair Sum',
    difficulty: 'Easy',
    topics: ['Arrays', 'Hash maps'],
    statement: 'Given an array of integers and a target, print the zero-based indices of two distinct elements whose sum equals the target. Exactly one pair exists. Print the smaller index first.',
    inputFormat: 'The first line contains n and target. The second line contains n space-separated integers.',
    outputFormat: 'Print the two indices separated by a single space.',
    constraints: ['2 ≤ n ≤ 100,000', 'Values and target are between −10⁹ and 10⁹.'],
    examples: [
      { input: '4 9\n2 7 11 15\n', output: '0 1\n' },
      { input: '2 6\n3 3\n', output: '0 1\n' },
    ],
    hidden: [
      { input: '5 0\n8 -4 3 4 9\n', output: '1 3\n' },
      { input: '5 -10\n-20 -3 -7 2 7\n', output: '1 2\n' },
      { input: '4 11\n10 2 3 1\n', output: '0 3\n' },
    ],
    starters: {
      python: 'def solve():\n    n, target = map(int, input().split())\n    nums = list(map(int, input().split()))\n    # Find the two indices.\n\n\nif __name__ == "__main__":\n    solve()\n',
      javascript: [
        "const fs = require('node:fs');",
        "",
        "const [n, target, ...nums] = fs.readFileSync(0, 'utf8').trim().split(/\\s+/).map(Number);",
        "// Find the two indices.",
        '',
      ].join('\n'),
      cpp: [
        "#include <iostream>",
        "#include <vector>",
        "",
        "int main() {",
        "    int n, target;",
        "    std::cin >> n >> target;",
        "    std::vector<int> nums(n);",
        "    for (int& value : nums) std::cin >> value;",
        "    // Print the two indices.",
        "}",
        '',
      ].join('\n'),
    },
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
    inputFormat: 'One line of characters drawn from ()[]{}.',
    outputFormat: 'Print YES if the brackets are balanced, or NO otherwise.',
    constraints: ['1 ≤ length ≤ 100,000'],
    examples: [
      { input: '([]){}\n', output: 'YES\n' },
      { input: '([)]\n', output: 'NO\n' },
    ],
    hidden: [
      { input: '][\n', output: 'NO\n' },
      { input: '{{[()]}}\n', output: 'YES\n' },
      { input: '(()\n', output: 'NO\n' },
    ],
    starters: {
      python: 'def solve():\n    brackets = input().strip()\n    # Print YES or NO.\n\n\nif __name__ == "__main__":\n    solve()\n',
      javascript: [
        "const fs = require('node:fs');",
        "",
        "const brackets = fs.readFileSync(0, 'utf8').trim();",
        "// Print YES or NO.",
        '',
      ].join('\n'),
      cpp: [
        "#include <iostream>",
        "#include <string>",
        "",
        "int main() {",
        "    std::string brackets;",
        "    std::cin >> brackets;",
        "    // Print YES or NO.",
        "}",
        '',
      ].join('\n'),
    },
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
    inputFormat: 'The first line contains n and m. Each of the next m lines contains the two endpoints of an edge.',
    outputFormat: 'Print the minimum number of edges, or -1 if vertex n is unreachable.',
    constraints: ['1 ≤ n ≤ 100,000', '0 ≤ m ≤ 200,000', 'Vertices are numbered from 1 to n.'],
    examples: [
      { input: '5 4\n1 2\n2 3\n1 4\n4 5\n', output: '2\n' },
      { input: '3 1\n1 2\n', output: '-1\n' },
    ],
    hidden: [
      { input: '1 0\n', output: '0\n' },
      { input: '4 4\n1 2\n2 3\n3 1\n3 4\n', output: '2\n' },
    ],
    starters: {
      python: 'from collections import deque\n\n\ndef solve():\n    n, m = map(int, input().split())\n    graph = [[] for _ in range(n + 1)]\n    for _ in range(m):\n        a, b = map(int, input().split())\n        graph[a].append(b)\n        graph[b].append(a)\n    # Find the shortest route.\n\n\nif __name__ == "__main__":\n    solve()\n',
      javascript: [
        "const fs = require('node:fs');",
        "",
        "const [n, m, ...edges] = fs.readFileSync(0, 'utf8').trim().split(/\\s+/).map(Number);",
        "const graph = Array.from({ length: n + 1 }, () => []);",
        "for (let i = 0; i < m; i++) {",
        "  const [a, b] = edges.slice(i * 2, i * 2 + 2);",
        "  graph[a].push(b);",
        "  graph[b].push(a);",
        "}",
        "// Find the shortest route.",
        '',
      ].join('\n'),
      cpp: [
        "#include <iostream>",
        "#include <vector>",
        "",
        "int main() {",
        "    int n, m;",
        "    std::cin >> n >> m;",
        "    std::vector<std::vector<int>> graph(n + 1);",
        "    for (int i = 0; i < m; ++i) {",
        "        int a, b;",
        "        std::cin >> a >> b;",
        "        graph[a].push_back(b);",
        "        graph[b].push_back(a);",
        "    }",
        "    // Print the shortest distance.",
        "}",
        '',
      ].join('\n'),
    },
  },
];

export function findProblem(id: string) {
  return problems.find((problem) => problem.id === id);
}
