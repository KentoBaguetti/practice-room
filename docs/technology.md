# Technology

## Core stack

- **Frontend:** React 19, TypeScript, Monaco Editor, Vite 8
- **Backend:** Fastify 5, Node.js 24.15+ (native TypeScript execution and built-in `node:sqlite`)
- **Execution:** Local Docker Engine API v1.44 over Unix socket (no Docker CLI inside the app image)
- **Local dev proxy:** `npm run dev` serves Vite on `http://127.0.0.1:5173` and proxies API requests to the Fastify server on `http://127.0.0.1:4174`.

## Runner images & Dockerfiles

All Docker build files live under `docker/`. Always run build commands from the repository root so each image can copy its source files.

| Dockerfile | Image / role | Expected version | Runtime |
| --- | --- | --- | --- |
| `docker/app.Dockerfile` | Web app + Fastify API (`practice-room-app:local`) | Local build | Node.js 24 (`node:24-bookworm-slim`) |
| `docker/python.Dockerfile` | Python runner (`practice-room-python`) | `0.10` | Python 3.13 (`python:3.13-slim`) |
| `docker/javascript.Dockerfile` | JavaScript runner (`practice-room-javascript`) | `0.7` | Node.js 24 (`node:24-bookworm-slim`) |
| `docker/cpp.Dockerfile` | C++ runner (`practice-room-cpp`) | `0.6` | GCC (`g++`, C++20) + `nlohmann/json` |

When upgrading, rebuild runner images with `npm run setup:runner` for local Node development or `docker compose up --build` for Compose. If Python and JavaScript images are already current, run `npm run setup:runner:cpp` to rebuild just the C++ image.

## Language execution & build caching

### Python (`0.10`)

- Runs in an isolated interpreter (`python -I -B -u`) with bytecode writes disabled and standard library imports pre-cached in the image.
- Executes both single-file problems (function-signature and class-design) and multi-file Python `unittest` suites for codebase exercises.

### JavaScript (`0.7`)

- Solutions run on Node.js with **CommonJS**.
- In class-design exercises, write the named class shown in the starter. Void methods may omit a `return`; test sequences represent their results as JSON `null`.

### C++ (`0.6`)

- Uses GCC in **C++20** mode with `nlohmann-json3-dev` available for `nlohmann::json` parameters.
- **Run** compiles once for the selected input. **Run all** and **Submit** compile once per batch and execute the compiled binary in a fresh sandbox for each case.
- Class-design exercises use the constructor and public methods shown in the starter. Compiler errors are displayed in the workspace before any case runs.
- **Build cache:** Each API process caches up to **16 successful builds or 8 MiB**. The API checks the C++ runner image ID before reusing a compiled binary, so rebuilding the C++ image triggers a fresh compilation even when source code is unchanged.

## Docker socket resolution & readiness cache

When Node runs directly on the host, the API resolves the Docker Unix socket in this order:

1. `PRACTICE_ROOM_DOCKER_SOCKET`
2. `DOCKER_HOST`
3. Active Docker context (`DOCKER_CONTEXT` or `~/.docker/config.json`)
4. Default `/var/run/docker.sock`

Remote TCP and SSH endpoints are unsupported. Restart the API after switching Docker contexts.

Successful runner readiness checks are cached for **5 seconds per language**. Any runner error clears the cache, and failed checks are retried on the next request.

## Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `PRACTICE_ROOM_PORT` | `4174` | HTTP port for the API/app (and published loopback port in Compose) |
| `PRACTICE_ROOM_BIND_HOST` | `127.0.0.1` | Host interface the Fastify server binds to (`127.0.0.1` or `0.0.0.0`; set to `0.0.0.0` inside the Compose container) |
| `PRACTICE_ROOM_DATA_DIR` | `./data` | Data directory for `question-bank/`, `practice.sqlite`, `codebase-attempts/`, and `codex-interviews/` |
| `PRACTICE_ROOM_DOCKER_SOCKET` | `/var/run/docker.sock` | Absolute host path to the local Docker Engine Unix socket |
| `PRACTICE_ROOM_HELPER_MODEL` | *(default helper model)* | Override Codex model ID for the codebase AI Helper (must appear in the Codex model catalog when available) |
| `PRACTICE_ROOM_BUNDLED_STARTERS` | `data/question-bank/starter-projects` | Fallback path for shipped codebase starter revisions (set to `/app/bundled-starter-projects` in `app.Dockerfile`) |
| `PRACTICE_ROOM_CODEX_HOST` | *(unset)* | Host address of the Codex loopback bridge (managed by `scripts/codex-bridge.mjs`) |
| `PRACTICE_ROOM_CODEX_PORT` | *(unset)* | Port of the Codex loopback bridge (managed by `scripts/codex-bridge.mjs`) |
| `PRACTICE_ROOM_CODEX_TOKEN` | *(unset)* | Ephemeral auth token for the Codex loopback bridge (managed by `scripts/codex-bridge.mjs`) |
| `DOCKER_HOST` | *(unset)* | Local `unix:///` Docker socket fallback for host Node runs |
| `DOCKER_CONTEXT` | *(active context)* | Docker context name override for host Node runs |
| `DOCKER_CONFIG` | `~/.docker` | Docker CLI config directory used to read context metadata |
| `CODEX_HOME` | `~/.codex` | Codex CLI directory used to locate `models_cache.json` and auth |
| `PRACTICE_BROWSER_PORT` | `4397` | Port used by the headless Chrome suite (`npm run test:browser`) |
| `PRACTICE_SCREENSHOTS` | *(unset)* | Directory where `npm run test:browser` writes layout screenshots |
