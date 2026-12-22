FROM node:24-bookworm-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530

COPY src/server/javascript-bootstrap.mjs src/server/javascript-entry.sh /opt/practice-room/
USER 65534:65534
ENTRYPOINT ["sh", "/opt/practice-room/javascript-entry.sh"]
