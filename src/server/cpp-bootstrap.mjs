import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { closeSync, openSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const solutionFile = '/tmp/solution.cpp';
const harnessFile = '/tmp/harness.cpp';
const executableFile = '/tmp/solution';
const inputFile = '/tmp/input';

function cppInputType(type) {
  if (type.endsWith('[]')) return 'std::vector<' + cppInputType(type.slice(0, -2)) + '>';
  return { int: 'int', number: 'double', bool: 'bool', string: 'std::string', json: 'nlohmann::json' }[type];
}

const treeDefinition = `
struct TreeNode {
  int val;
  TreeNode* left;
  TreeNode* right;
  TreeNode(int val = 0, TreeNode* left = nullptr, TreeNode* right = nullptr)
    : val(val), left(left), right(right) {}
};
`;

const treeReader = `
TreeNode* read_tree(const nlohmann::json& values, std::deque<TreeNode>& nodes) {
  if (values.empty() || values[0].is_null()) return nullptr;
  nodes.emplace_back(values[0].get<int>());
  TreeNode* root = &nodes.back();
  std::vector<TreeNode*> parents{root};
  std::size_t next = 1;
  for (std::size_t index = 0; index < parents.size() && next < values.size(); ++index) {
    TreeNode* parent = parents[index];
    for (TreeNode** child : {&parent->left, &parent->right}) {
      if (next >= values.size()) break;
      const auto& value = values[next++];
      if (value.is_null()) continue;
      nodes.emplace_back(value.get<int>());
      *child = &nodes.back();
      parents.push_back(*child);
    }
  }
  return root;
}
`;

const listDefinition = `
struct ListNode {
  int val;
  ListNode* next;
  ListNode(int val = 0, ListNode* next = nullptr) : val(val), next(next) {}
};
`;

const listReader = `
ListNode* read_list(const nlohmann::json& values, std::deque<ListNode>& nodes) {
  ListNode* head = nullptr;
  if (values.is_null()) return head;
  for (auto it = values.rbegin(); it != values.rend(); ++it) {
    nodes.emplace_back(it->get<int>(), head);
    head = &nodes.back();
  }
  return head;
}
`;

const graphNodeDefinition = `
struct GraphNode {
  int val;
  std::vector<GraphNode*> neighbors;
  GraphNode(int val = 0, std::vector<GraphNode*> neighbors = {}) : val(val), neighbors(neighbors) {}
};
`;

const graphNodeReader = `
GraphNode* read_graph_node(const nlohmann::json& value, std::deque<GraphNode>& nodes) {
  if (value.is_null()) return nullptr;
  for (const auto& val : value.at("values")) nodes.emplace_back(val.get<int>());
  const auto& adjacency = value.at("adjacency");
  for (std::size_t index = 0; index < nodes.size(); ++index) {
    for (const auto& neighbor : adjacency.at(index)) {
      nodes[index].neighbors.push_back(&nodes.at(neighbor.get<std::size_t>()));
    }
  }
  return &nodes.at(value.at("root").get<std::size_t>());
}
`;

const graphDefinition = `
struct Graph {
  std::vector<std::vector<int>> adjacency;
};
`;

const nodeReaders = { TreeNode: 'read_tree', ListNode: 'read_list', GraphNode: 'read_graph_node' };

function harness(signature) {
  const args = signature.parameters.map((_, i) => 'arg' + i);
  const invocation = signature.style === 'solution'
    ? 'Solution solution;\n  auto result = solution.' + signature.name
    : 'auto result = ' + signature.name;
  const takesTree = signature.parameters.some(({ type }) => type === 'TreeNode');
  const takesList = signature.parameters.some(({ type }) => type === 'ListNode');
  const takesGraphNode = signature.parameters.some(({ type }) => type === 'GraphNode');
  const takesGraph = signature.parameters.some(({ type }) => type === 'Graph');
  const readers = signature.parameters.map(({ type }, i) => {
    if (Object.hasOwn(nodeReaders, type)) {
      const reader = nodeReaders[type];
      return `std::deque<${type}> nodes${i};
      auto arg${i} = practice_room::${reader}(arguments.at(${i}), nodes${i});`;
    }
    if (type === 'Graph') {
      return `Graph arg${i}{arguments.at(${i}).at("adjacency").get<std::vector<std::vector<int>>>()};`;
    }
    return `auto arg${i} = arguments.at(${i}).get<${cppInputType(type)}>();`;
  });
  const returnType = signature.returnType === 'int[]' ? 'std::vector<int>' : 'int';
  const writer = signature.returnType === 'int[]'
    ? `std::fputc('[', output);
       bool first = true;
       for (int value : result) {
         if (!first) std::fputc(',', output);
         std::fprintf(output, "%d", value);
         first = false;
       }
       std::fputc(']', output);`
    : 'std::fprintf(output, "%d", result);';

  return `
#include <cstdio>
#include <deque>
#include <iostream>
#include <string>
#include <type_traits>
#include <vector>
#include <nlohmann/json.hpp>

${takesTree ? treeDefinition : ''}
${takesList ? listDefinition : ''}
${takesGraphNode ? graphNodeDefinition : ''}
${takesGraph ? graphDefinition : ''}
namespace practice_room {
${takesTree ? treeReader : ''}
${takesList ? listReader : ''}
${takesGraphNode ? graphNodeReader : ''}
}
#include "${solutionFile}"

int main() {
  nlohmann::json arguments;
  std::cin >> arguments;
  ${readers.join('\n  ')}
  ${invocation}(${args.join(', ')});
  static_assert(std::is_same_v<decltype(result), ${returnType}>, "Return ${returnType} from ${signature.name}.");
  std::FILE* output = ::fdopen(3, "w");
  if (!output) return 1;
  ${writer}
  return std::fclose(output) == 0 ? 0 : 1;
}
`;
}

function compile({ source, signature, artifactLimit }) {
  writeFileSync(solutionFile, source);
  if (signature) writeFileSync(harnessFile, harness(signature));
  const compiler = spawnSync('/usr/bin/g++', [
    '-std=c++20', '-O2', '-pipe', signature ? harnessFile : solutionFile, '-o', executableFile,
  ], { stdio: ['ignore', 2, 2] });
  if (compiler.error) throw compiler.error;
  if (compiler.status !== 0) return 65;
  if (statSync(executableFile).size > artifactLimit) return 66;
  process.stdout.write(readFileSync(executableFile).toString('base64'));
  return 0;
}

function run({ executable, input, signature }) {
  writeFileSync(executableFile, Buffer.from(executable, 'base64'), { mode: 0o700 });
  writeFileSync(inputFile, input);
  const stdin = openSync(inputFile, 'r');
  try {
    // Function results use fd 3. The solution's stdout and stderr carry console output.
    const child = spawnSync(executableFile, [], { stdio: signature ? [stdin, 2, 2, 1] : [stdin, 'inherit', 'inherit'] });
    if (child.error) throw child.error;
    return child.status ?? 1;
  } finally {
    closeSync(stdin);
  }
}

const reader = createInterface({ input: process.stdin });
const [line] = await once(reader, 'line');
reader.close();
process.stdin.pause();
const job = JSON.parse(line);
process.exitCode = job.phase === 'compile' ? compile(job) : run(job);
