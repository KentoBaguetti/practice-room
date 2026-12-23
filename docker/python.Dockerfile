FROM python:3.13-slim@sha256:168d3a5d10f2152f8e8d77b6843ac82c22a846cfefeef7afdf9aa630404e82a7

# Cache the runner's stdlib imports in the image. The read-only sandbox
# starts a fresh interpreter with bytecode writes disabled for every case.
RUN python -I -c "import json, runpy, tempfile, traceback, unittest, pathlib"
COPY src/server/python-bootstrap.py /opt/practice-room/bootstrap.py
USER 65534:65534
ENTRYPOINT ["python", "-I", "-B", "-u", "/opt/practice-room/bootstrap.py"]
