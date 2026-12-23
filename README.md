# Practice Room

A personal, local coding practice workspace. Solve single-file algorithm and class-design problems in Python, JavaScript, or C++, work through multi-file Python codebase exercises, run isolated tests in Docker, and optionally practice with a Codex-powered interviewer or AI helper.

## Quick Start (OrbStack / Docker Compose)

Start OrbStack (or another local Docker engine), then run from the repository root:

```sh
docker compose up --build
```

Open **http://127.0.0.1:4174**. Compose builds the web app, starts the Fastify API, and builds the Python, JavaScript, and C++ runner images. Question definitions live in `./data/question-bank/` and private practice history lives in `./data/practice.sqlite`.

- Stop with `Ctrl+C` or `docker compose down` (local data stays on disk).
- Change port: `PRACTICE_ROOM_PORT=4184 docker compose up --build`
- Isolate data (e.g., testing a branch): set `PRACTICE_ROOM_DATA_DIR=/path/to/data`
- Custom Docker socket: set `PRACTICE_ROOM_DOCKER_SOCKET` to the host socket's absolute path.

## Run Directly on macOS (Node.js)

Requires **Node.js 24.15+** and a running Docker-compatible engine.

```sh
npm install --no-package-lock
npm run setup:runner
npm run build
npm start
```

Open **http://127.0.0.1:4174**. For live reload during development, run `npm run dev` and open **http://127.0.0.1:5173**.

> The library and editor still open when Docker is stopped. Use **Check runner** inside any problem after starting OrbStack or rebuilding images.

## Starting with Codex (Optional AI Features)

AI problem drafting, test generation, single-file **Interviewer**, and codebase **AI Helper / Interviewer** tabs use your local Codex CLI signed in with ChatGPT — no API key required, and credentials stay on your host outside Docker.

1. Install a recent [Codex CLI](https://github.com/openai/codex) and sign in:
   ```sh
   codex login
   ```
2. Start Practice Room through the host bridge (stop any running instance on the same port first):
   - **With Compose (recommended):**
     ```sh
     npm run codex:compose
     ```
   - **Direct production build on macOS:**
     ```sh
     npm run codex:start
     ```
   - **Direct dev server with live reload:**
     ```sh
     npm run codex:dev
     ```
3. Stop both the app and the loopback bridge with `Ctrl+C`.

Optional: set `PRACTICE_ROOM_HELPER_MODEL=<model-id>` to override the default AI Helper model on codebase exercises. Everything else (running code, manual drafts, and manual test cases) works without Codex.

## Documentation

| Guide | What it covers |
| --- | --- |
| [Architecture](docs/architecture.md) | System overview, storage layout, Docker Engine v1.44 sandbox isolation & batching, Codex host bridge, agent prompts |
| [Technology](docs/technology.md) | Stack, language runtimes (Python / Node.js / C++20), runner image versions, Dockerfiles, environment variables |
| [Practice Guide](docs/practice-guide.md) | Library navigation, Quick practice & Continue, Redo later, editor shortcuts, timer, saved custom cases, Run & Submit |
| [Codebase Exercises & Interviews](docs/codebase-and-interviews.md) | Multi-file attempts, diffs, author-graded Submit, AI Helper modes, Interviewer tabs, and single-file interview recaps |
| [Importing & Question Bank](docs/question-bank.md) | Manual & Codex imports, argument/type formats (`TreeNode`, `ListNode`, `Graph`), codebase bundles, sharing & exporting |
| [Development & Testing](docs/development.md) | Typecheck, unit/API tests, headless Chrome suite, Docker runner tests, image upgrades, and planned milestones |
| [Design](docs/design/DESIGN.md) | [Product brief](docs/design/PRODUCT.md), [Design system](docs/design/DESIGN.md), and [Coding workspace brief](docs/design/workspace.md) |
