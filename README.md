# Practice room

A personal coding practice workspace. Open a problem in Python or JavaScript, run sample or custom input, and track judged submissions.

## Run locally

You’ll need Node.js 24.15 or newer and a running Docker-compatible engine such as OrbStack. From the project directory:

```sh
npm ci
npm run setup:runner
npm run build
npm start
```

Open http://127.0.0.1:4174. The library and editor can still open while Docker is stopped. Inside a problem, use **Check runner** after starting OrbStack or building the runner images. Rebuild both images with `npm run setup:runner` when you update to this version.

For live reload, use `npm run dev` and open http://127.0.0.1:5173. The API listens on 127.0.0.1:4174 and the development server proxies its requests.

## How practice works

- Choose Python or JavaScript in the editor. Drafts and submission history are specific to the problem and language. The app upgrades existing records to Python in `data/practice.sqlite` on first start. JavaScript solutions use Node.js with CommonJS.
- Open **Two Sum** to practice a function-signature problem. Implement `two_sum(nums, target)` in Python or `twoSum(nums, target)` in JavaScript and return the result array. For custom arguments, use a JSON array in signature order, such as `[[2, 7, 11, 15], 9]`.
- Use **Run** to see stdout for standard input problems or the return value and console output for function problems.
- **Submit** checks the samples and hidden cases until the first failure. Standard input problems compare stdout with normalized line endings. Function problems compare integer or integer-array return values. The original **Pair Sum** remains available in standard input and output format.

`Dockerfile` builds `practice-room-python:0.2` and `Dockerfile.javascript` builds `practice-room-javascript:0.2`. The web app and SQLite database run on your Mac. The runner starts a fresh container per case with no networking or host mounts, a non-root user, a read-only root filesystem, and time, memory, process, and output limits. Keep the server bound to loopback for personal practice. Treat hosting a shared runner as a separate deployment design.

## Development checks

```sh
npm run typecheck
npm test
npm run build
```

The API tests cover draft persistence and migration, runtime selection, function arguments, judging, origin validation, and concurrent runs using an injected runner. They run without Docker.

## Planned milestones

- C++ and TypeScript, plus more function-signature exercises.
- File and prompt imports with optional test generation and per-case approval.
- Save an input as a test, queue a redo, and practice with a timed text interviewer.
