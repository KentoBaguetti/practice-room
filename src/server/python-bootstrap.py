"""Read one job from the local worker and run it inside the container."""

import json
import os
import runpy
import sys
import tempfile
import traceback
import unittest
from pathlib import Path, PurePosixPath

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


def arguments(values, parameters):
    return [convert_argument(value, parameter["type"])
            for value, parameter in zip(values, parameters, strict=True)]


def solution_namespace(parameters):
    supplied_types = {"TreeNode": TreeNode, "ListNode": ListNode, "GraphNode": GraphNode, "Graph": Graph}
    provided = {parameter["type"]: supplied_types[parameter["type"]]
                for parameter in parameters if parameter["type"] in supplied_types}
    return runpy.run_path("/tmp/solution.py", init_globals=provided)


def run_function(job):
    signature = job["signature"]
    parameters = signature["parameters"]
    values = arguments(json.loads(job["input"]), parameters)
    namespace = solution_namespace(parameters)
    entrypoint = job["entrypoint"]
    if signature.get("style") == "solution":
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
    return function(*values)


def run_class(job):
    signature = job["classSignature"]
    constructor = signature["constructorParameters"]
    methods = {method["name"]: method["parameters"] for method in signature["methods"]}
    parameters = constructor + [parameter for group in methods.values() for parameter in group]
    sequence = json.loads(job["input"])
    outputs = []
    step = 0
    try:
        namespace = solution_namespace(parameters)
        class_type = namespace.get(signature["name"])
        if not isinstance(class_type, type):
            raise TypeError(f"Define the {signature['name']} class.")
        instance = class_type(*arguments(sequence["constructorArgs"], constructor))
        for step, call in enumerate(sequence["calls"], start=1):
            method = call["method"]
            values = arguments(call["args"], methods[method])
            value = getattr(instance, method)(*values)
            # Snapshot mutable values before later calls can change them.
            outputs.append(json.loads(json.dumps(value, allow_nan=False)))
    except Exception:
        traceback.print_exc()
        return {"outputs": outputs, "failedStep": step}
    return {"outputs": outputs}


class ProjectTestResult(unittest.TextTestResult):
    def __init__(self, discovered_ids, *args):
        super().__init__(*args)
        self.discovered_ids = discovered_ids
        self.cases = {}

    def record(self, test, status, details=None):
        test_id = test.id()
        case = {"id": test_id, "status": status}
        if details:
            case["details"] = details if len(details) <= 2048 else "…\n" + details[-2048:]
        if test_id not in self.discovered_ids:
            case["rerunnable"] = False
        self.cases[test_id] = case

    def addSuccess(self, test):
        super().addSuccess(test)
        self.record(test, "passed")

    def addFailure(self, test, err):
        super().addFailure(test, err)
        self.record(test, "failed", self.failures[-1][1])

    def addError(self, test, err):
        super().addError(test, err)
        self.record(test, "error", self.errors[-1][1])

    def addSkip(self, test, reason):
        super().addSkip(test, reason)
        self.record(test, "skipped", reason)

    def addExpectedFailure(self, test, err):
        super().addExpectedFailure(test, err)
        self.record(test, "skipped", "Expected failure.")

    def addUnexpectedSuccess(self, test):
        super().addUnexpectedSuccess(test)
        self.record(test, "failed", "This test passed but was marked as an expected failure.")

    def addSubTest(self, test, subtest, err):
        super().addSubTest(test, subtest, err)
        if err and test.id() not in self.cases:
            failed = issubclass(err[0], test.failureException)
            details = self.failures[-1][1] if failed else self.errors[-1][1]
            self.record(test, "failed" if failed else "error", details)


def discovered_tests(suite):
    for test in suite:
        if isinstance(test, unittest.TestSuite):
            yield from discovered_tests(test)
        else:
            yield test


def write_project_report(output, cases=(), message=None):
    tests = []
    size = 0
    for case in cases:
        size += len(json.dumps(case)) + 2
        if size > 48 * 1024:
            message = f"Showing {len(tests)} of {len(cases)} test results."
            break
        tests.append(case)
    json.dump({"tests": tests, **({"message": message} if message else {})}, output)


def run_project(job, output):
    with tempfile.TemporaryDirectory(prefix="project-") as directory:
        root = Path(directory)
        for file in job["files"]:
            relative = PurePosixPath(file["path"])
            if relative.is_absolute() or ".." in relative.parts or not relative.parts:
                raise ValueError("Expected a project-relative file path")
            destination = root / relative
            destination.parent.mkdir(parents=True, exist_ok=True)
            destination.write_text(file["source"], encoding="utf-8")

        os.chdir(root)
        sys.path.insert(0, str(root))
        discovery = job.get("discovery", {})
        start = discovery.get("directory", "tests")
        pattern = discovery.get("pattern", "test_*.py")
        if not isinstance(start, str) or not start or "\\" in start or "\x00" in start:
            raise ValueError("Expected a project-relative test directory")
        relative_start = PurePosixPath(start)
        if relative_start.is_absolute() or ".." in relative_start.parts or not relative_start.parts:
            raise ValueError("Expected a project-relative test directory")
        suite = unittest.defaultTestLoader.discover(start, pattern=pattern) if (root / start).is_dir() else unittest.TestSuite()
        tests = list(discovered_tests(suite))
        if not tests:
            write_project_report(output, message="No tests were discovered.")
            return 1

        test_id = job.get("testId")
        if test_id is not None:
            selected = [test for test in tests if test.id() == test_id]
            if not selected:
                write_project_report(output, message="That test is no longer in the suite. Run all tests again.")
                return 1
            suite = unittest.TestSuite(selected)

        discovered_ids = {test.id() for test in tests}
        runner = unittest.TextTestRunner(resultclass=lambda *args: ProjectTestResult(discovered_ids, *args))
        result = runner.run(suite)
        write_project_report(output, result.cases.values())
        return 0 if result.wasSuccessful() else 1


job = json.loads(sys.stdin.buffer.readline(1_048_577))
if job.get("phase") == "project":
    result_fd = os.dup(1)
    # Send project logs to stderr, leaving stdout for the test report.
    os.dup2(2, 1)
    with os.fdopen(result_fd, "w", encoding="utf-8") as output:
        sys.exit(run_project(job, output))

solution_file = "/tmp/solution.py"
with open(solution_file, "w", encoding="utf-8") as source:
    source.write(job["source"])

if "entrypoint" in job or job.get("classSignature"):
    result_fd = os.dup(1)
    # Keep print() and native writes to stdout away from the return protocol.
    os.dup2(2, 1)
    with os.fdopen(result_fd, "w", encoding="utf-8") as output:
        result = run_class(job) if job.get("classSignature") else run_function(job)
        json.dump(result, output, allow_nan=False)
else:
    with open("/tmp/input", "w+", encoding="utf-8") as data:
        data.write(job["input"])
        data.seek(0)
        os.dup2(data.fileno(), 0)
        os.execv(sys.executable, [sys.executable, "-I", "-B", "-u", solution_file])
