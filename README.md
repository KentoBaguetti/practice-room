# Practice room

A personal coding practice workspace. Open a problem in Python, JavaScript, or C++, run sample or custom input, and track judged submissions.

## Run with OrbStack

Start OrbStack, then run this from the checkout:

```sh
docker compose up --build
```

Open http://127.0.0.1:4174. Compose builds the frontend, starts the API, and builds the Python, JavaScript, and C++ runner images. Question files live in `./data/question-bank/`. SQLite uses `./data/practice.sqlite` for private practice data. Both live under the selected data directory.

Stop it with Ctrl+C or `docker compose down`. The data directory stays on your Mac. If the port is busy, run `PRACTICE_ROOM_PORT=4184 docker compose up --build` and open port 4184. Set `PRACTICE_ROOM_DATA_DIR` to use a separate local data folder, such as for testing a branch.

The API connects directly to Docker Engine API v1.44 over a local Unix socket. The app image needs no Docker CLI. Keep this setup on your own machine. Compose publishes the app on loopback and only the API container receives the socket. If your engine uses a different socket path, set `PRACTICE_ROOM_DOCKER_SOCKET` to its absolute path on the host.

## Run directly on your Mac

You’ll need Node.js 24.15 or newer and a running Docker-compatible engine such as OrbStack. From the project directory:

```sh
npm install --no-package-lock
npm run setup:runner
npm run build
npm start
```

Open http://127.0.0.1:4174. The library and editor can still open while Docker is stopped. Inside a problem, use **Check runner** after starting OrbStack or building the runner images. Use `npm run setup:runner` to build all runner images. If your Python and JavaScript images are current, use `npm run setup:runner:cpp` to build just the C++ image.

When upgrading, rebuild the runner images with `npm run setup:runner` for local Node development or `docker compose up --build` for Compose. The API expects Python 0.10, JavaScript 0.7 and C++ 0.6.

When Node runs on the host, the API uses `PRACTICE_ROOM_DOCKER_SOCKET`, then `DOCKER_HOST`, then the selected Docker context. The default socket is `/var/run/docker.sock`. Remote TCP and SSH endpoints are unsupported. Restart the API after changing contexts. Successful readiness checks are cached for five seconds per language. A runner error clears the cache and failed checks are retried on the next request.

For live reload, use `npm run dev` and open http://127.0.0.1:5173. The API listens on 127.0.0.1:4174 and the development server proxies its requests.

## How practice works

Choose **Quick practice** to open an unsolved question from the current results. It favors unattempted questions, then easier ones. **Continue** opens the most recent unfinished match in the language or project attempt you worked on. Saving changes or running code counts as practice. Browsing a project leaves your progress alone.

Press `/` to search titles, topics and companies, then Enter to open the first match. **Filters** narrows the list by family, topic, difficulty and progress. Use **Library** or browser Back to return to the same results and scroll position.

Choose **Redo later** beside the timer to queue a question or remove it from the queue. In the library, **Redo later** filters the list to queued questions. Open a title to resume, or choose **Redo → Start redo** to take it off the queue and start fresh. Single-file questions reopen in the language you queued. Find earlier drafts under **Description** and previous submissions under **Submissions**. Projects open a new attempt and keep prior work in the **Attempt** menu.

- Choose System, Light, or Dark in **Settings → Appearance**. Your browser remembers the theme and the last language you selected. A saved practice target or explicit language link takes precedence.

- Open **Settings** to see built-in and imported problem counts and storage used by the question bank, private practice database, interview working files, and codebase attempts.
- Sort the library by problem format or difficulty. The progress badges distinguish saved drafts, attempted submissions, and solved problems. Add or edit a problem’s company tags from the library, or enter them while reviewing a new import.
- Drag the divider between the statement and editor, or between the editor and results. Focus a divider and use the arrow keys to resize it from the keyboard.
- Use **Delete** in the library and confirm to remove a problem and its saved practice history. Built-in problems can also be removed from your library.

- Choose Python, JavaScript, or C++ in the editor. Drafts and submission history are specific to the problem and language. The app upgrades existing records to Python in `data/practice.sqlite` on first start. JavaScript solutions use Node.js with CommonJS.
- Open **Two Sum** to practice a function-signature problem. Implement `two_sum(nums, target)` in Python or `twoSum(nums, target)` in JavaScript or C++ and return the result array. In C++, use `std::vector<int>`. For custom arguments, use a JSON array in signature order, such as `[[2, 7, 11, 15], 9]`.
- Open **Min Stack** to practice class design in Python, JavaScript, or C++. Implement the class in the editor. Each case calls its methods in order on a fresh instance and shows the expected and returned values by call. For custom input, use a JSON object such as `{"constructorArgs":[],"calls":[{"method":"push","args":[3]},{"method":"getMin","args":[]}]}`.
- In JavaScript class exercises, write the named class shown in the starter. Void methods can omit a return. Test sequences represent their results as JSON `null`.
- Open the timer icon at the top right of a question to use the stopwatch or count down from a set number of minutes. Pause or resume anytime. Countdowns show elapsed time and warn at 10, 5, and 1 minute remaining. The timer is saved per question in this browser and keeps running until you pause it or the countdown ends.
- Choose an example in **Testcase**. **Run** opens **Test Result** with the verdict, runtime and output. On a wrong answer, the comparison highlights where the values differ. The arrow beside it offers **Run all** for every problem example. Choose **+ Add → Custom input** to try your own input. A completed custom run has no expected answer to check.
- Choose **Save as test case** while editing custom input or viewing its result, even after a failed run. Check the input, enter the expected output and choose **Save case**. Use JSON for function returns. For a class, enter one JSON array of method results, with `null` for void calls and no constructor result. Select a **Saved** tab and choose **Run** to compare. **+ Add → Remove saved case** deletes the selected case.
- Saved cases stay in this browser’s local storage for the current site and question, across compatible languages. Clearing site data removes them. Only **Run** sends the selected input to the local runner. Expected outputs stay in the browser. Saved cases are excluded from **Run all**, example approval and **Submit**.
- In the editor, press Cmd+Enter (Ctrl+Enter on Windows or Linux) to run the selected case or project tests. Add Shift to run every problem example in single-file practice. Only **Submit** creates a submission.
- **Submit** checks approved cases until the first failure. The **Submissions** pane beside **Description** shows your verdict, pass count and runtime. When a visible example fails, the immediate result includes its output. Hidden cases stay private and saved history keeps the summary. Data structure and algorithm exercises compare returned values. If you previously saved a standard-input draft for a converted problem, open **Previous standard-input draft** in its description to view that code. Submission history stays linked to the original problem.

The build files live under `docker/`. `app.Dockerfile` builds the web app and API, and `python.Dockerfile`, `javascript.Dockerfile`, and `cpp.Dockerfile` build the runner images. Run the build commands from the repository root so each image can copy its source files.

For single-file **Run all** and **Submit**, the API restarts a stopped container within one request. Each case gets a fresh process and empty temporary filesystem. The host judges the result before sending the next input. Timeouts, output limits and memory exhaustion retire the container. The API removes exited containers in the background. On shutdown it interrupts active runs and waits for cleanup, even if the browser disconnected. If Docker cannot confirm that a container stopped, the runner blocks new jobs. Use **Check runner** to retry cleanup after Docker recovers.

The API checks the C++ image ID before reusing a compiled program. A rebuilt image triggers a new compilation even if the source is unchanged. Each API process caches up to 16 successful builds or 8 MiB.

Runner containers have no networking or host mounts. They use a non-root user, a read-only root filesystem, and time, memory, process, and output limits. Keep the app accessible only over loopback for personal practice. Treat hosting a shared runner as a separate deployment design.

C++ uses GCC in C++20 mode. Run compiles once for the selected input. Run all and Submit compile once per batch and run the executable in a fresh sandbox for each case. Class exercises use the constructor and public methods shown in the starter. The workspace shows compiler errors before any case runs.

## Import problems

From the library, choose **Import problem**. Paste a statement and choose **Start manual draft**, or use **Preview draft** with Codex. The format defaults to **Auto-detect**. You can also select **Function signature** or **Class design**, upload a UTF-8 Markdown or plain-text file up to 128 KiB, or describe a new exercise to Codex. Choose **Codebase** to work from a starter project or import a bundle. Review and edit the statement, API, and source examples before saving. For a class-design draft, review the constructor, methods, and any call sequences. Imported class problems run in Python, JavaScript, and C++. Imported class cases use signed 32-bit integers so the same cases can run in all three languages. Expand **Constraints, topics and companies** to add optional details. **Save & practice** opens the editor immediately, even before you approve any tests.

Function arguments can be integers, numbers, booleans, strings, typed arrays such as `string[]` and `int[][]`, `TreeNode`, `ListNode`, `GraphNode`, `Graph`, or arbitrary JSON. The importer chooses a type from the description. Use JSON for shapes such as weighted graphs and custom records. Python receives Python values, JavaScript receives JavaScript values, and C++ receives native types or `nlohmann::json` for a JSON parameter.

For a function such as `countNodes(root)`, select `TreeNode` for `root` and enter `[[1, null, 2, 3]]` as the arguments. The runner supplies the tree node class with `val`, `left`, and `right`. A `ListNode` argument uses an array of values and supplies nodes with `val` and `next`. For either type, use `[null]` or `[[]]` when the function takes one empty tree or list. A `GraphNode` argument such as `[{"values":[10,20],"adjacency":[[1],[0]],"root":0}]` supplies a starting node with `val` and `neighbors`. Neighbor indices and the root index start at zero. A whole `Graph` argument such as `[{"adjacency":[[1],[0],[]]}]` supplies `adjacency` with a row for every vertex. The last vertex in this example is isolated. Function return types include `int`, `int[]`, `int[][]`, `bool`, `number`, and `string`.

New function imports open with a `Solution` class. The starter shows typed parameters and includes commented definitions for node and graph types provided by the runner. Imports of standard-input statements are translated to typed parameters and return values before review. Codex returns the problem and signature as JSON, and Practice Room builds the starter for each language.

Choose **Generate test cases** to request additional cases. Generated cases default to public examples that you can select in the workspace and run. In a single-file workspace, open **+ Add** beside the case tabs and enter a count to generate more with Codex. The maximum is 100 total cases per question, including existing visible and hidden tests. Generated editor cases only count toward Submit after you approve them. To include a case in **Submit**, approve it during review. If a saved problem has no approved tests, choose **+ Add → Use examples for Submit** to approve its visible examples. Set a case to **Hidden test** to keep its input and answer out of the workspace. Use **Add case** to enter your own. A problem with zero approved cases supports Run and stays available in the library.

To enable AI drafting and test generation, install a recent Codex CLI and sign in with ChatGPT using `codex login`. From the checkout on your Mac, use this in place of `docker compose up --build`:

```sh
npm run codex:compose
```

The command starts Compose and a loopback bridge that runs `codex exec` on your Mac. Codex uses your ChatGPT sign-in. Practice Room does not require an API key, and Codex credentials stay outside Docker. Stop both with Ctrl+C. If Practice Room is already running on the same port, stop the existing instance first.

In **Import a problem**, choose **Codex default**, a model from your CLI's cached catalog, or **Enter a model ID**. The selection applies to **Preview draft** and **Generate test cases**. Tests are generated only when requested. The CLI sends the source or edited draft to the selected model.

For a direct run on your Mac, use `npm run codex:start` after building, or `npm run codex:dev` for live reload. Regular Compose, **Start manual draft**, and **Add case** work without Codex.

## Agent prompts

Edit the Markdown files in `src/server/agent-prompts/`. `problem-draft.md` defines the import response, `codebase-draft.md` defines multi-file codebase generation, and `test-cases.md` defines the optional test generation response. The import prompts share `function-cases.md` and `class-cases.md` for argument encoding. `interviewer.md`, `interview-recap.md` and `codebase-interviewer.md` define technical interviewer behavior, while `codebase-assistant.md` (Assistant mode) and `codebase-hints.md` (Hints only mode) define the AI Helper on codebase exercises. The server loads them at startup. Rebuild the app image after editing prompts when using Compose.

## Development checks

```sh
npm run typecheck
npm test
npm run build
```

With Google Chrome installed, run `npm run test:browser` to build and test the practice flow in headless Chrome. The suite uses temporary databases, a local server on port 4397 (override with `PRACTICE_BROWSER_PORT`) and simulated runner and AI responses. Set `PRACTICE_SCREENSHOTS` to a directory to capture the tested layouts.

The API tests in `tests/server/` cover draft persistence and migration, runtime selection, function arguments, judging, origin validation, and concurrent runs using an injected runner. They run without Docker.

After building the runner images, run `node --test tests/docker/runner.mjs` to exercise all three languages and Python project tests against the local Docker engine. This suite also checks case isolation and recovery after timeout, output and memory limits.

## Share the question bank

Each imported question is saved as `data/question-bank/<id>.json`. Its stable ID links the definition to drafts, submissions, interviews, and codebase attempts in the ignored `data/practice.sqlite`. The JSON holds the question, starter code or a project reference, tests, and company tags. Built-in definitions ship with the app. Their shared company tags use a small JSON file with the same built-in ID.

Share questions by committing just the intended JSON files under `data/question-bank/` or copying them into another installation’s question directory. Review definitions and hidden tests before sharing. Different question files can merge independently. Review edits to the same question together and keep its ID and filename intact. New imports include their creation time for library ordering. Older definitions with no creation time are ordered by ID.

On startup, Practice Room moves existing JSON from `data/questions/` into `data/question-bank/`, keeping each file’s ID and contents. If both folders contain different definitions for the same ID, reconcile the two files before restarting. Start the updated app before exporting.

If you changed the old tracked `data/questions.sqlite`, back it up before pulling the upgrade and keep a copy at that same path for the first startup. The app copies questions and company tags from the old bank once, including from older installations that stored them in `practice.sqlite`. It keeps the old standalone SQLite file as an ignored backup. If a question differs between the old bank and JSON, reconcile that question before retrying. Stop the app while manually editing or exchanging question files.

To export a snapshot to a new directory:

```sh
npm run export:questions -- question-bank
```

Set `PRACTICE_ROOM_DATA_DIR` if you run Compose with a custom data directory. The export copies only question JSON. An existing destination is protected from replacement.

## Codebase exercises

Open **Fix Duplicate Notifications** from the library. The first attempt opens automatically. Browse the project tree, switch between open files, and close tabs when you finish. Use **Reopen file** to restore your most recently closed tab. Use **Save files** to persist your changes or **Run tests** to save and check the project’s Python suite in Docker. The result shows whether the project tests passed and includes test output. The library resumes the last worked attempt for unfinished projects. Use the **Attempt** menu to reopen an earlier one or **New attempt** to start from the original files.

Use **+** beside **Project files** to create a file in the current attempt. Enter a relative path such as `utils/helpers.py` to create folders as needed. The editor opens the new file immediately. Added files have an **A** and a delete button. Deletion requires confirmation and discards any unsaved changes to that file. Starter files have no delete button.

When you reopen an attempt, the collapsed **Tests** bar shows the last saved result. **Last rerun** refers to an individual test. Expand the bar to inspect the output. Run the full suite again to check the current files.

The five shipped Python projects also have **Submit**. It saves your changes and replaces the editable `tests/` directory with private author checks for one isolated run. Open **Submissions** beside **Tests** to see the most recent 25 verdicts for the current attempt. Only passing Submit marks these projects solved, including projects where you previously passed the editable suite. Imported copies keep their practice tests and do not inherit author checks.

**Fix the Attendance CSV Import** also asks you to write a regression test. After the author checks pass, Submit runs your suite separately. Your tests must pass on your parser. At least one test must fail when a temporary copy of the parser removes quotes from team names. Submit leaves your files unchanged.

Choose **Diff** to compare the active file with the attempt’s starter revision. With unsaved edits, **Save & diff** saves them first. In **Tests**, expand details for failing tests and use **Rerun** to run an individual test.

Choose **Import problem → Codebase** and describe the exercise. Codex drafts the task and a multi-file Python starter. Select **Generate tests** to include a unittest suite. Review the task and starter files before saving, and choose whether the exercise uses the read-only AI Helper. You can also use an existing starter revision. Use **Export exercise** on a codebase question to download its definition and starter revision together. Select that JSON file under **Codebase bundle** on the import page to make a local copy.

A codebase starter lives under `data/question-bank/starter-projects/<directory>/<revision>/`. Keep published revision folders stable and add a new folder when the starter changes. Include the referenced starter revision when sharing a codebase question. When you configure a different data directory, the app checks that question bank first and falls back to the starters shipped with the app. Practice Room copies the project files into an ignored directory for each attempt and stores the attempt record in `data/practice.sqlite`. Project files remain scoped to the attempt that owns them.

**AI Assisted** means that an exercise permits using a read-only AI Helper alongside a separate **Interviewer** tab. Start the app with `npm run codex:compose` (or `npm run codex:dev` / `npm run codex:start`) to use **AI Helper** and **Interviewer** on codebase attempts. Each attempt keeps its AI Helper chat and Interviewer conversation in separate resumable sessions. The AI Helper defaults to GPT-6.1 Terra and offers a mode toggle between **Assistant** (realistic interview copilot that traces code, reviews diffs, and drafts targeted snippets or tests when directed) and **Hints only** (strict diagnostic guidance without code snippets or patches). The **Interviewer** tab is available on every codebase exercise (including non-AI ones), supports selecting a Codex model, can review your diff and AI Helper transcript, and includes **Request debrief** for end-of-round feedback. When **Share project context** is checked, a bounded line-numbered snapshot, unified diffs against the starter, and structured test results are shared. Use `Cmd+S` / `Ctrl+S` in the editor or **Save files** to update the snapshot, and click `path:line` links in replies to jump directly to that line.

Set `PRACTICE_ROOM_HELPER_MODEL` when starting the app to use a different Codex model for the AI Helper. If the Codex model catalog is available, the override must be listed there.

## Text interviews

Open **Interviewer** in a problem workspace. Expand **Model settings** to choose the model for a new interview. Start by describing your approach, or use **Include current code** to share an editor snapshot with your next message. Use **New interview** to start a fresh session.

After the first reply in a single-file interview, choose **End interview** to save a recap in the transcript. The interviewer uses the conversation so far to identify a strength, a missed edge case and one thing to practice. Ending the interview sends no new code or unsent draft. If you started the practice timer, the recap records elapsed time without stopping or resetting it. You can ask a follow-up in the same session.

The host bridge uses your signed-in Codex CLI. Practice Room saves the transcript and Codex session ID in its SQLite database. Codex keeps the resumable thread in its local session storage and uses a stable interview directory under the app's data directory. Keep both when backing up interviews. Problem imports and test generation use ephemeral Codex runs.

## Planned milestones

- More function-signature exercises. TypeScript is on hold.

## Design documents

See the [product brief](docs/design/PRODUCT.md), [design system](docs/design/DESIGN.md), and [coding workspace brief](docs/design/workspace.md) in `docs/design/`.
