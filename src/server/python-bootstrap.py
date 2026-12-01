"""Read one job from the local worker and run it inside the container."""

import json
import os
import sys

job = json.loads(sys.stdin.buffer.readline(262144))
with open("/tmp/solution.py", "w", encoding="utf-8") as source:
    source.write(job["source"])
with open("/tmp/input", "w+", encoding="utf-8") as data:
    data.write(job["input"])
    data.seek(0)
    os.dup2(data.fileno(), 0)
    os.execv(sys.executable, [sys.executable, "-I", "-B", "-u", "/tmp/solution.py"])
