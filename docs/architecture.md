# Architecture

Practice Room is a loopback-only personal coding workspace. Keep this setup on your own machine; treat hosting a shared runner as a separate deployment design.

## Deployment boundary

- **Docker Compose** publishes the web app on `127.0.0.1` only.
- Only the API container receives the local Docker Unix socket (`/var/run/docker.sock` mounted read-only).
- The API talks directly to **Docker Engine API v1.44** over that local Unix socket—the app image requires no Docker CLI.
- When running directly on macOS with Node.js, the API binds to `127.0.0.1:4174` by default (and Vite's dev server binds to `127.0.0.1:5173`, proxying API requests to port `4174`).

## Storage layout

All runtime data lives under the selected data directory (`./data` by default, or `PRACTICE_ROOM_DATA_DIR`):

| Path | Purpose | Tracked in Git |
| --- | --- | --- |
| `data/question-bank/<id>.json` | Imported problem definitions, starter code or project references, tests, and company tags (plus shared company tags for built-in IDs) | Optional / shareable |
| `data/question-bank/starter-projects/<directory>/<revision>/` | Multi-file codebase starter revisions referenced by codebase questions | Optional / shareable |
| `data/practice.sqlite` | Private practice history: drafts, submission verdicts, redo queue, interview transcripts and Codex session IDs, and codebase attempt records | Ignored |
| `data/codebase-attempts/` | Per-attempt working copies of codebase project files, scoped to the attempt that owns them | Ignored |
| `data/codex-interviews/` | Stable working directory used by the Codex CLI for resumable interview sessions | Ignored |

Each question's stable `<id>` links its JSON definition in `data/question-bank/` to drafts, submissions, interviews, and codebase attempts in `data/practice.sqlite`. When `PRACTICE_ROOM_DATA_DIR` points to a separate directory, the app checks that question bank for codebase starters first and falls back to the starter revisions shipped with the app.

## Docker runner isolation & batch execution

### Container hardening

Runner containers execute untrusted solution code with strict isolation:

- No networking (`network_mode: none`)
- No host mounts
- Non-root user (`65534:65534`)
- Read-only root filesystem
- Enforced time, memory, process, and output limits

### Batch reuse, cleanup, and recovery

- For single-file **Run all** and **Submit**, the API restarts a stopped container within a single request so each case gets a fresh process and an empty temporary filesystem while avoiding per-case container creation overhead.
- The host judges each case result before sending the next input.
- Timeouts, output limits, and memory exhaustion immediately retire the container instead of reusing it.
- The API removes exited containers in the background.
- On server shutdown, the API interrupts active runs and waits for container cleanup, even if the browser has already disconnected.
- If Docker cannot confirm that a container stopped, the runner blocks new jobs until cleanup succeeds. Use **Check runner** in the workspace to retry cleanup after Docker recovers.

## Codex loopback bridge and sessions

Optional AI features use your locally installed Codex CLI signed in with ChatGPT (`codex login`)—no API key is required and Codex credentials stay on your host outside Docker.

- Starting with `npm run codex:compose`, `npm run codex:start`, or `npm run codex:dev` launches `scripts/codex-bridge.mjs` on loopback, which executes `codex exec` on your Mac and authenticates requests from the API with an ephemeral per-run token.
- **Resumable interviews & AI Helper sessions:** Practice Room stores the transcript and Codex session ID in `data/practice.sqlite`, while Codex stores the resumable thread in its local session storage using the stable `<data>/codex-interviews` directory. Keep both when backing up interviews.
- **Problem imports & test generation:** Run as ephemeral Codex executions without persisting a resumable thread.

## Agent prompts

Prompt templates live in `src/server/agent-prompts/` and are loaded by the server at startup:

| File | Purpose |
| --- | --- |
| `problem-draft.md` | Single-file problem import drafting |
| `codebase-draft.md` | Multi-file codebase exercise generation |
| `test-cases.md` | Optional test case generation |
| `function-cases.md`, `class-cases.md` | Shared argument-encoding rules used by import and test prompts |
| `interviewer.md` | Single-file technical interviewer behavior |
| `interview-recap.md` | Single-file **End interview** recap format |
| `codebase-interviewer.md` | Codebase exercise **Interviewer** and **Request debrief** behavior |
| `codebase-assistant.md` | Codebase AI Helper in **Assistant** mode |
| `codebase-hints.md` | Codebase AI Helper in **Hints only** mode |

After editing prompts, restart the Node server—or rebuild the app image (`docker compose up --build` / `npm run codex:compose`) when using Compose.
