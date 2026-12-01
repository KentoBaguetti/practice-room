FROM node:24-bookworm-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530

RUN apt-get update \
    && apt-get install --no-install-recommends -y g++ nlohmann-json3-dev \
    && rm -rf /var/lib/apt/lists/*

COPY src/server/cpp-bootstrap.mjs /opt/practice-room/bootstrap.mjs
USER 65534:65534
ENTRYPOINT ["node", "/opt/practice-room/bootstrap.mjs"]
