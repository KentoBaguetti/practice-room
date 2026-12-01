# Practice room

A personal coding practice workspace. The first milestone includes a small problem library, an in-browser Python editor, local autosave, sample and custom runs, and submission history.

## Run locally

You’ll need Node.js 24.15 or newer and a running Docker-compatible engine such as OrbStack. From the project directory:

```sh
npm ci
npm run setup:runner
npm run build
npm start
```

Open http://127.0.0.1:4174. The library and editor can still open while Docker is stopped. Inside a problem, use **Check runner** after starting OrbStack or building the runner image.

For live reload, use `npm run dev` and open http://127.0.0.1:5173. The API listens on 127.0.0.1:4174 and the development server proxies its requests.

## How practice works

- Open a problem and edit its Python starter. Drafts and submissions live in `data/practice.sqlite` on your machine.
- Use **Run** with a sample or custom stdin and inspect stdout and stderr.
- Use **Submit** to check the samples and hidden cases. The judge compares stdout, allows CRLF line endings and a final newline, and stops at the first failure.

The root `Dockerfile` builds the Python runner image `practice-room-python:0.1`. The web app and SQLite database run on your Mac. The runner starts a fresh container per case with no networking or host mounts, a non-root user, a read-only root filesystem, and time, memory, process, and output limits. Keep the server bound to loopback for personal practice. Treat hosting a shared runner as a separate deployment design.

## Development checks

```sh
npm run typecheck
npm test
npm run build
```

The API tests cover draft persistence, judging, origin validation, and concurrent runs using an injected runner. They run without Docker.

## Planned milestones

- C++, JavaScript, and TypeScript, plus function-signature exercises.
- File and prompt imports with optional test generation and per-case approval.
- Save an input as a test, queue a redo, and practice with a timed text interviewer.
