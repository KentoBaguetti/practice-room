# Importing & Question Bank

## Importing problems

From the library, choose **Import problem**:

- **Source options:** Paste a problem statement and choose **Start manual draft**, or use **Preview draft** with Codex. You can also upload a UTF-8 Markdown or plain-text file up to **128 KiB**, or describe a new exercise to Codex.
- **Format:** Defaults to **Auto-detect**, or choose **Function signature**, **Class design**, or **Codebase** explicitly.
- **Codex model selection:** Choose **Codex default**, a model from your CLI's cached catalog, or **Enter a model ID**. Your selection applies to both **Preview draft** and **Generate test cases**. Tests are generated only when explicitly requested, and the CLI sends the source or edited draft to the chosen model.
- **Review before saving:** Edit the statement, API signature, and source examples before saving.
  - For **function imports**, new problems open with a `Solution` class showing typed parameters and commented node/graph definitions provided by the runner. Standard-input problem statements are translated to typed parameters and return values before review. Codex returns the problem and signature as JSON, and Practice Room generates the starter code for Python, JavaScript, and C++.
  - For **class-design drafts**, review the constructor, methods, and call sequences. Imported class problems run in Python, JavaScript, and C++ using signed 32-bit integers so the same cases run across all three languages.
  - Expand **Constraints, topics and companies** to add optional metadata.
- Choose **Save & practice** to open the editor immediately, even before approving any test cases.

## Function argument & return types

The importer selects parameter types from the problem description. Use **JSON** for shapes such as weighted graphs and custom records. Python receives Python values, JavaScript receives JavaScript values, and C++ receives native types or `nlohmann::json` for a JSON parameter.

### Supported argument types

- Primitives and typed arrays: integers, numbers, booleans, strings, typed arrays such as `string[]` and `int[][]`, or arbitrary JSON
- **`TreeNode`** — Runner supplies a tree node class with `val`, `left`, and `right`. For `countNodes(root)`, select `TreeNode` for `root` and enter `[[1, null, 2, 3]]` as the arguments. Use `[null]` or `[[]]` for an empty tree.
- **`ListNode`** — Uses an array of values and supplies nodes with `val` and `next`. Use `[null]` or `[[]]` for an empty list.
- **`GraphNode`** — Supplies a starting node with `val` and `neighbors` (0-based vertex and root indices), e.g.:
  ```json
  [{"values":[10,20],"adjacency":[[1],[0]],"root":0}]
  ```
- **`Graph`** — Supplies `adjacency` with a row for every vertex (the last vertex below is isolated), e.g.:
  ```json
  [{"adjacency":[[1],[0],[]]}]
  ```

### Supported return types

`int`, `int[]`, `int[][]`, `bool`, `number`, and `string`.

## Test case generation & approval

- During review, choose **Generate test cases** to request additional cases with Codex. Generated cases default to public examples you can select and run in the workspace.
- Inside a single-file workspace, open **+ Add** beside the case tabs and enter a count to generate additional cases with Codex. Each question supports up to **100 total cases** (visible and hidden combined).
- Generated editor cases count toward **Submit** only after you approve them.
- Approve cases during import review—or if a saved problem has zero approved tests, choose **+ Add → Use examples for Submit** to approve its visible examples.
- Mark a case as **Hidden test** to keep its input and expected output out of the workspace.
- Use **Add case** to enter your own test cases manually. A problem with zero approved cases still supports **Run** and stays available in the library.

## Codebase imports, bundles, and starter revisions

- Choose **Import problem → Codebase** and describe the exercise so Codex drafts the task and a multi-file Python starter. Select **Generate tests** to include a `unittest` suite. Review the task and starter files before saving, choose whether the exercise enables the read-only **AI Helper**, or pick an existing starter revision.
- **Export & import bundles:** Use **Export exercise** on a codebase question to download its definition and starter revision together as JSON. Select that JSON file under **Codebase bundle** on the import page to create a local copy.
- **Starter revision layout:** Codebase starters live under `data/question-bank/starter-projects/<directory>/<revision>/`. Keep published revision folders stable and create a new revision folder whenever a starter changes. Include the referenced starter revision folder when sharing a codebase question.
- When configured with a custom `PRACTICE_ROOM_DATA_DIR`, the app checks that question bank first and falls back to the starter revisions shipped with the app.

## Sharing & exporting the question bank

- Each imported question is stored as `data/question-bank/<id>.json`, containing the problem statement, starter code or project reference, test cases, and company tags. Built-in definitions ship with the app; their shared company tags use a small JSON file with the same built-in ID.
- Share questions by committing just the intended JSON files under `data/question-bank/` (plus any referenced `starter-projects/` revision) or copying them into another installation's question directory. Review definitions and hidden tests before sharing.
- Different question files merge independently. Review edits to the same question together and keep its ID and filename intact.
- New imports record their creation time for library ordering; older definitions without a creation time are ordered by ID.
- To export a snapshot of question JSON to a new directory (respecting `PRACTICE_ROOM_DATA_DIR` if set):
  ```sh
  npm run export:questions -- question-bank
  ```
  The export copies only question JSON and protects an existing destination from replacement.

## Legacy data migrations

- **From `data/questions/`:** On startup, Practice Room moves existing JSON files from `data/questions/` into `data/question-bank/`, keeping each file's ID and contents. If both folders contain different definitions for the same ID, reconcile the two files before restarting. Start the updated app before exporting.
- **From `data/questions.sqlite`:** If you edited the old tracked `data/questions.sqlite`, back it up before pulling the upgrade and keep a copy at that same path for the first startup. The app copies questions and company tags from the old bank once (including from older installations that stored them in `practice.sqlite`) and keeps the old standalone SQLite file as an ignored backup. If a question differs between the old bank and JSON, reconcile that question before retrying.
- Always stop the app while manually editing or exchanging question files on disk.
