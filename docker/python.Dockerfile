FROM python:3.13-slim@sha256:168d3a5d10f2152f8e8d77b6843ac82c22a846cfefeef7afdf9aa630404e82a7

COPY src/server/python-bootstrap.py /opt/practice-room/bootstrap.py
USER 65534:65534
ENTRYPOINT ["python", "-I", "-B", "-u", "/opt/practice-room/bootstrap.py"]
