# Practice Guide

## Library navigation & quick start

- **Quick practice** opens an unsolved question from your current filtered results, favoring unattempted questions and then easier ones.
- **Continue** opens the most recent unfinished question in the exact language or project attempt you worked on. Saving changes or running code counts as practice; simply browsing a project leaves your progress unchanged.
- Press `/` anywhere outside editable fields to search titles, topics, and companies, then press `Enter` to open the first match.
- **Filters** narrows the library by family, topic, difficulty, and progress. Sort the list by problem format or difficulty. Progress badges distinguish saved drafts, attempted submissions, and solved problems.
- Open **Topic progress** to see the full library, even during a search. Select a count to see those questions, then use browser Back to restore your search and filters. A question counts once in each of its topics and once in **All questions**. Untagged questions appear under **No topic**.
- Use **Library** or browser Back to return to the same search results, filters, and scroll position.
- Add or edit a problem's company tags directly from the library, or while reviewing a new import.
- Use **Delete** in the library and confirm to remove a problem and its saved practice history (built-in problems can also be removed from your library).

## Redo later queue

- Choose **Redo later** beside the timer in any question to add it to or remove it from your queue.
- In the library, filter by **Redo later** to view queued questions.
- Open a title to resume your existing work, or choose **Redo → Start redo** to take it off the queue and start fresh.
- Single-file questions reopen in the language you queued. Earlier drafts stay available under **Description**, and previous submissions stay under **Submissions**.
- Codebase projects open a new attempt and keep prior work in the **Attempt** menu.

## Settings, appearance, and layout

- Choose **System**, **Light**, or **Dark** under **Settings → Appearance**. Your browser remembers the selected theme and the last language you chose (a saved practice target or explicit language link takes precedence).
- Open **Settings** to inspect built-in and imported problem counts alongside disk usage for the question bank, private practice database, interview working files, and codebase attempts.
- Drag the divider between the problem statement and editor, or between the editor and results, to resize panes. You can also focus a divider and resize it with the arrow keys.
- Open the **timer icon** at the top right of a question to run a stopwatch or count down from a set number of minutes. Pause or resume anytime. Countdowns show elapsed time and warn at 10, 5, and 1 minute remaining. Timers are saved per question in this browser and keep running until paused or finished.

## Single-file languages & formats

Choose **Python**, **JavaScript**, or **C++** in the editor. Drafts and submission history are tracked per problem and language. On first start, the app upgrades legacy records in `data/practice.sqlite` to Python. JavaScript solutions run on Node.js with CommonJS.

### Function-signature problems (e.g. Two Sum)

- Implement `two_sum(nums, target)` in Python or `twoSum(nums, target)` in JavaScript or C++ and return the result array (`std::vector<int>` in C++).
- For custom arguments, enter a JSON array in signature order, such as:
  ```json
  [[2, 7, 11, 15], 9]
  ```

### Class-design problems (e.g. Min Stack)

- Implement the class shown in the starter in Python, JavaScript, or C++.
- Each test case calls methods in order on a fresh instance and displays expected and returned values per call.
- In JavaScript class exercises, write the named class shown in the starter. Void methods can omit a `return`; test sequences represent their results as JSON `null`.
- For custom input, enter a JSON object with `constructorArgs` and `calls`, such as:
  ```json
  {"constructorArgs":[],"calls":[{"method":"push","args":[3]},{"method":"getMin","args":[]}]}
  ```

## Running tests, custom inputs, and saved cases

- Select an example in **Testcase** and choose **Run** to open **Test Result** with the verdict, runtime, and output. On a wrong answer, the comparison highlights where expected and actual values differ.
- Use the arrow beside **Run** to choose **Run all**, which runs every visible problem example.
- Choose **+ Add → Custom input** to test your own input. A completed custom run has no expected answer to check.
- **Save as test case:** While editing custom input or viewing its result (even after a failed run), choose **Save as test case**, check the input, enter the expected output, and choose **Save case**:
  - For function problems, enter the expected return value as JSON.
  - For class problems, enter a single JSON array of method results, using `null` for void calls and omitting any constructor result.
  - Select a **Saved** tab and choose **Run** to compare against your expected output. Choose **+ Add → Remove saved case** to delete the selected case.
- Saved cases are stored in your browser's local storage for the current site and question across compatible languages. Clearing site data removes them. The browser sends the code and one input at a time to the local runner. Expected outputs stay in the browser. Saved cases are excluded from **Run all**, example approval, and **Submit**.
- Choose **Run → Run saved cases** to check every saved case compatible with the current language. **Test Result** opens the first failure after the batch. Wrong answers allow later cases to run. A compile or runner error stops the batch. **Cancel** lets the current case finish and marks the rest **Not run**.
- If you switch questions in the same tab during a run or submission, you can edit the next solution immediately. **Run** and **Submit** become available when the previous request finishes. Leaving a saved batch cancels its remaining cases.

## Submitting & history

- **Submit** checks all approved test cases until the first failure. Only **Submit** creates a submission record.
- Open the **Submissions** pane beside **Description** to review your verdict, pass count, and runtime.
- If you return to the library or reopen the question in the same tab during grading, **Topic progress** and **Submissions** update when grading finishes. You can keep editing your draft.
- When a visible example fails during Submit, the immediate result includes its output. Hidden cases stay private and saved history records only the summary.
- Data structure and algorithm exercises compare returned values.
- If you previously saved a standard-input draft for a converted problem, open **Previous standard-input draft** in **Description** to inspect that code. Submission history remains linked to the original problem.

## Keyboard shortcuts

| Context | Shortcut | Action |
| --- | --- | --- |
| Library | `/` | Focus search input |
| Library (search) | `Enter` | Open the first matching question |
| Editor | `Cmd+Enter` (`Ctrl+Enter` on Windows/Linux) | Run selected case or project tests |
| Single-file editor | `Cmd+Shift+Enter` (`Ctrl+Shift+Enter`) | **Run all** visible problem examples |
| Codebase editor | `Cmd+S` (`Ctrl+S`) | Save open files and refresh shared AI context |
| Pane dividers | Arrow keys (when focused) | Resize workspace panes |
