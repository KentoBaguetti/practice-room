"""Read one job from the local worker and run it inside the container."""

import json
import os
import runpy
import sys

class TreeNode:
    def __init__(self, val=0, left=None, right=None):
        self.val = val
        self.left = left
        self.right = right


class ListNode:
    def __init__(self, val=0, next=None):
        self.val = val
        self.next = next


class GraphNode:
    def __init__(self, val=0, neighbors=None):
        self.val = val
        self.neighbors = [] if neighbors is None else neighbors


class Graph:
    def __init__(self, adjacency=None):
        self.adjacency = [] if adjacency is None else adjacency


def graph_node_from_adjacency(value):
    if value is None:
        return None
    nodes = [GraphNode(int(val)) for val in value["values"]]
    for node, indices in zip(nodes, value["adjacency"], strict=True):
        node.neighbors = [nodes[int(index)] for index in indices]
    return nodes[int(value["root"])]


def tree_from_level_order(values):
    if not values or values[0] is None:
        return None
    root = TreeNode(int(values[0]))
    parents = [root]
    children = iter(values[1:])
    for parent in parents:
        left = next(children, None)
        right = next(children, None)
        if left is not None:
            parent.left = TreeNode(int(left))
            parents.append(parent.left)
        if right is not None:
            parent.right = TreeNode(int(right))
            parents.append(parent.right)
    return root


def convert_argument(value, kind):
    if kind == "TreeNode":
        return tree_from_level_order(value)
    if kind == "ListNode":
        head = None
        for item in reversed(value or []):
            head = ListNode(int(item), head)
        return head
    if kind == "GraphNode":
        return graph_node_from_adjacency(value)
    if kind == "Graph":
        return Graph(convert_argument(value["adjacency"], "int[][]"))
    if kind.endswith("[]"):
        return [convert_argument(item, kind[:-2]) for item in value]
    if kind == "int":
        return int(value)
    return float(value) if kind == "number" else value


job = json.loads(sys.stdin.buffer.readline(262144))
solution_file = "/tmp/solution.py"
with open(solution_file, "w", encoding="utf-8") as source:
    source.write(job["source"])

if "entrypoint" in job:
    parameters = job["signature"]["parameters"]
    arguments = [
        convert_argument(value, parameter["type"])
        for value, parameter in zip(json.loads(job["input"]), parameters, strict=True)
    ]
    supplied_types = {"TreeNode": TreeNode, "ListNode": ListNode, "GraphNode": GraphNode, "Graph": Graph}
    provided = {parameter["type"]: supplied_types[parameter["type"]]
                for parameter in parameters if parameter["type"] in supplied_types}
    result_fd = os.dup(1)
    # Keep print() and native writes to stdout away from the return protocol.
    os.dup2(2, 1)
    with os.fdopen(result_fd, "w", encoding="utf-8") as output:
        namespace = runpy.run_path(solution_file, init_globals=provided)
        entrypoint = job["entrypoint"]
        if job["signature"].get("style") == "solution":
            solution_type = namespace.get("Solution")
            if not isinstance(solution_type, type):
                raise TypeError("Define the Solution class.")
            function = getattr(solution_type(), entrypoint, None)
            if not callable(function):
                raise TypeError(f"Define the method Solution.{entrypoint}.")
        else:
            function = namespace.get(entrypoint)
            if not callable(function):
                raise TypeError(f"Define the function {entrypoint}.")
        json.dump(function(*arguments), output, allow_nan=False)
else:
    with open("/tmp/input", "w+", encoding="utf-8") as data:
        data.write(job["input"])
        data.seek(0)
        os.dup2(data.fileno(), 0)
        os.execv(sys.executable, [sys.executable, "-I", "-B", "-u", solution_file])
