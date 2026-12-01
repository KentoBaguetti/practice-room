"""Read one job from the local worker and run it inside the container."""

import json
import os
import runpy
import sys

job = json.loads(sys.stdin.buffer.readline(262144))
solution_file = "/tmp/solution.py"
with open(solution_file, "w", encoding="utf-8") as source:
    source.write(job["source"])

if "entrypoint" in job:
    arguments = json.loads(job["input"])
    result_fd = os.dup(1)
    # Keep print() and native writes to stdout away from the return protocol.
    os.dup2(2, 1)
    with os.fdopen(result_fd, "w", encoding="utf-8") as output:
        function = runpy.run_path(solution_file).get(job["entrypoint"])
        if not callable(function):
            raise TypeError(f"Define the function {job['entrypoint']}.")
        json.dump(function(*arguments), output, allow_nan=False)
else:
    with open("/tmp/input", "w+", encoding="utf-8") as data:
        data.write(job["input"])
        data.seek(0)
        os.dup2(data.fileno(), 0)
        os.execv(sys.executable, [sys.executable, "-I", "-B", "-u", solution_file])
