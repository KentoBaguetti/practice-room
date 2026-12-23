# Development & Testing

## Core checks

Run from the repository root:

```sh
npm run typecheck
npm test
npm run build
```

The API and unit tests under `tests/server/` cover draft persistence and migration, runtime selection, function arguments, judging, origin validation, and concurrent runs using an injected runner. They run without Docker.

## Headless Chrome suite

With Google Chrome installed, run:

```sh
npm run test:browser
```

This builds the app and exercises the practice flow in headless Chrome using temporary databases, a local server on port `4397`, and simulated runner and AI responses.

- Override the port with `PRACTICE_BROWSER_PORT` (e.g. `PRACTICE_BROWSER_PORT=4481 npm run test:browser`).
- Set `PRACTICE_SCREENSHOTS` to a directory path to save screenshots of the tested layouts.

## Live Docker runner tests

After building the runner images, exercise all three single-file languages and Python project tests against your local Docker engine:

```sh
node --test tests/docker/runner.mjs
```

This suite also verifies case isolation and container recovery after timeouts, output limits, and memory limits.

## Upgrading runner images & prompt changes

The API expects runner image versions **Python `0.10`**, **JavaScript `0.7`**, and **C++ `0.6`**:

- **Local Node development:** Rebuild all runner images with `npm run setup:runner` (run from the repository root). If Python and JavaScript images are already current, run `npm run setup:runner:cpp` to rebuild just C++ (or `npm run setup:runner:javascript` for JavaScript only).
- **Docker Compose:** Run `docker compose up --build` (or `npm run codex:compose` when using Codex).
- **Agent prompt edits:** Prompt Markdown files in `src/server/agent-prompts/` are loaded at server startup. Restart Node—or rebuild the app image when using Compose—after editing them.

## Planned milestones

- More function-signature exercises. TypeScript is on hold.
