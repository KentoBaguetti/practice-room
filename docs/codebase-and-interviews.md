# Codebase Exercises & Interviews

## Multi-file codebase exercises

Open a shipped Python project such as **Fix Duplicate Notifications** from the library—your first attempt opens automatically.

### Working in an attempt

- Browse the **Project files** tree, switch between open tabs, and close tabs when finished. Use **Reopen file** to restore your most recently closed tab.
- Press `Cmd+S` (`Ctrl+S` on Windows/Linux) or choose **Save files** to persist changes.
- Choose **Run tests** (`Cmd+Enter` / `Ctrl+Enter`) to save and run the project's Python `unittest` suite inside Docker. The result shows whether tests passed along with their output.
- The library automatically resumes the last worked attempt for unfinished projects. Use the **Attempt** menu to reopen an earlier attempt or choose **New attempt** to start fresh from the original starter files.
- **Create and delete files:** Click **+** beside **Project files** to add a file in the current attempt. Relative paths such as `utils/helpers.py` create parent folders as needed and open immediately. Added files display an **A** badge and a delete button (deletion asks for confirmation and discards unsaved edits). Starter files cannot be deleted.
- **Diff against starter:** Choose **Diff** to compare the active file with the attempt's starter revision. If you have unsaved edits, **Save & diff** saves them first.
- **Test history & individual reruns:** When reopening an attempt, the collapsed **Tests** bar displays the last saved result (**Last rerun** refers to an individual test). Expand the bar to inspect output, open details for failing tests, and click **Rerun** to rerun a single test—or run the full suite again to check your current files.

### Author-graded Submit

The five shipped Python projects also support **Submit**:

- **Submit** saves your edits and temporarily replaces the editable `tests/` directory with private author checks for one isolated Docker run.
- Open **Submissions** beside **Tests** to view the most recent 25 verdicts for the current attempt.
- Only passing **Submit** marks shipped projects as solved—including projects where you previously passed the editable test suite. Imported copies keep their own practice tests and do not inherit private author checks.
- **Fix the Attendance CSV Import** also requires a regression test: after the author checks pass, **Submit** runs your own test suite separately. Your tests must pass against your parser, and at least one test must fail when a temporary copy of the parser strips quotes from team names. **Submit** leaves your project files unchanged.

## Codebase AI Helper & Interviewer

Start Practice Room with `npm run codex:compose` (or `npm run codex:dev` / `npm run codex:start`) to enable **AI Helper** and **Interviewer** on codebase attempts. Each attempt keeps its AI Helper chat and Interviewer conversation in separate resumable sessions.

### AI Helper (**AI Assisted** exercises)

**AI Assisted** means an exercise permits using the read-only **AI Helper** alongside the separate **Interviewer** tab.

- Defaults to **GPT-6.1 Terra**. Set `PRACTICE_ROOM_HELPER_MODEL` at startup to override it (when the Codex model catalog is available, the override must appear in that catalog).
- Toggle between two modes:
  - **Assistant:** Realistic interview copilot that traces code, reviews diffs, and drafts targeted snippets or tests when directed.
  - **Hints only:** Strict diagnostic guidance without code snippets or patches.

### Codebase Interviewer

- Available on **every** codebase exercise, including non-AI ones.
- Supports selecting a Codex model, reviewing your diff and AI Helper transcript, and requesting **Request debrief** for end-of-round feedback.

### Shared project context

- When **Share project context** is checked, the app attaches a bounded line-numbered file snapshot, unified diffs against the starter revision, and structured test results.
- Save your edits (`Cmd+S` / `Ctrl+S` or **Save files**) to update the shared snapshot.
- Click `path:line` links in replies to jump directly to that file and line in the editor.

## Single-file text interviews

Open **Interviewer** in any single-file problem workspace:

- Expand **Model settings** to select the Codex model for a new interview.
- Start by describing your approach, or check **Include current code** to share an editor snapshot with your next message.
- Choose **New interview** to begin a fresh session.
- **End interview recaps:** After the first interviewer reply, choose **End interview** to save a structured recap in the transcript. Using the conversation so far, the interviewer identifies a strength, a missed edge case, and one thing to practice.
  - Ending an interview sends no new code or unsent draft.
  - If the practice timer is running, the recap records elapsed time without stopping or resetting the timer.
  - You can still ask a follow-up question in the same session.

### Session storage

Practice Room saves interview transcripts and Codex session IDs in `data/practice.sqlite`, while the Codex CLI stores resumable threads in its local session storage using `<data>/codex-interviews`. Keep both when backing up interviews (see [Architecture](architecture.md#codex-loopback-bridge-and-sessions)).
