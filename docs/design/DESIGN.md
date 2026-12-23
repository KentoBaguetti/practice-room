---
name: Practice Room
description: A near-black notebook for a local coding workspace.
colors:
  primary: "light-dark(#202124, #e8e9ec)"
  primary-hover: "light-dark(#383a3e, #f8f9fa)"
  on-primary: "light-dark(#fbfbfc, #17171a)"
  canvas: "light-dark(#f1f2f3, #111113)"
  surface: "light-dark(#fcfcfd, #1b1b1e)"
  recessed: "light-dark(#e9eaec, #151517)"
  divider: "light-dark(#d5d7db, #3b3b40)"
  selected: "light-dark(#e6edfc, #252f43)"
  ink: "light-dark(#202124, #f4f4f5)"
  quiet: "light-dark(#5a5e66, #b9bbc2)"
  accent: "light-dark(#294d91, #aac3ff)"
  chrome: "light-dark(#fcfcfd, #101012)"
  chrome-ink: "light-dark(#202124, #f3f3f5)"
  chrome-quiet: "light-dark(#5a5e66, #bebfc5)"
  chrome-accent: "light-dark(#294d91, #aac3ff)"
  chrome-divider: "light-dark(#d5d7db, #434348)"
  editor: "light-dark(#fffffe, #1e1e1e)"
  success: "light-dark(#255d45, #9bd5af)"
  error: "light-dark(#9a2348, #ffadc3)"
  submit: "#304b44"
  submit-text: "#d5e8e1"
  run-all: "#4b3e5c"
  run-all-text: "#f1e7fc"
typography:
  page-heading:
    fontFamily: "-apple-system, BlinkMacSystemFont, system-ui, Segoe UI, sans-serif"
    fontSize: "2rem"
    fontWeight: 745
    lineHeight: 1.13
    letterSpacing: "-.035em"
  workspace-heading:
    fontFamily: "-apple-system, BlinkMacSystemFont, system-ui, Segoe UI, sans-serif"
    fontSize: "1.55rem"
    fontWeight: 745
    lineHeight: 1.13
    letterSpacing: "-.035em"
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, system-ui, Segoe UI, sans-serif"
    fontSize: "14px"
    lineHeight: 1.55
  editor:
    fontFamily: "SFMono-Regular, Consolas, monospace"
    fontSize: "14px"
    lineHeight: "24px"
rounded:
  control: "5px"
  surface: "12px"
  tag: "4px"
spacing:
  rail: "1rem"
  workspace-gutter: "clamp(.75rem, 1.7vw, 1.5rem)"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    rounded: "{rounded.control}"
    padding: ".43rem .68rem"
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
  button-quiet:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: ".43rem .68rem"
  field:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: ".43rem .68rem"
  tag:
    backgroundColor: "{colors.recessed}"
    textColor: "{colors.quiet}"
    rounded: "{rounded.tag}"
    padding: ".12rem .42rem"
  navigation:
    backgroundColor: "{colors.chrome}"
    textColor: "{colors.chrome-quiet}"
    height: "54px"
  pane:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.surface}"
  editor-surface:
    backgroundColor: "{colors.editor}"
    textColor: "{colors.chrome-ink}"
    typography: "{typography.editor}"
---

# Design System: Practice Room

## Overview

**Creative North Star: "The coding notebook"**

Theme-matched toolbars anchor the interface, with neutral gray surfaces for reading, browsing, and reviewing. Cool blue marks focus and the current selection. Primary actions adapt between charcoal on light surfaces and pale gray on dark surfaces. Straight dividers and compact controls make the next step visible while leaving room for code and feedback.

**Key Characteristics:**

- Dense, legible toolbars and an uncluttered editor.
- A plain neutral background with solid reading surfaces in Light and Dark.
- Cool blue wayfinding with teal for Submit and violet for Run all.

## Colors

- **Adaptive grayscale** gives primary actions contrast in each theme. **Cool blue** identifies the selected destination and keyboard focus.
- **Theme-matched chrome** gives the header and editor toolbar an off-white surface in Light and a near-black surface in Dark. The editor follows the app’s resolved theme with Monaco’s Visual Studio Light and Dark themes.
- **Canvas** sets a solid page color. **Surface and recessed** give reading areas and secondary controls solid backgrounds. The System, Light, and Dark choices apply to the surrounding interface.
- **Success and error** communicate outcomes with readable text. Difficulty pairs a colored dot with a text label. Progress badges appear once practice begins. Keep the unattempted state available to screen readers and filters.

## Typography

San Francisco through the platform stack carries headings, navigation, controls, and prose. The workspace title uses the smaller heading size so the active exercise and editor controls stay in view. SF Mono and its monospace fallbacks mark source code, structured values, and console output.

## Layout

Design and verify the workspace for laptop and desktop browsers. Check Light and Dark at 1280×800 and 1440×900.

The library keeps search, Filters, Sort and Quick practice together. Active filters appear as removable chips. One Continue row can sit above the results. Open a question from its row and keep company editing and deletion in the row menu.

Keep Topic progress beside the library title. Open a compact dialog with the full library totals first, followed by one row per topic. Make nonzero counts selectable and keep the column headings visible while scrolling. Selecting a count applies the matching filters. Back restores the previous library view.

In a single-file workspace, Description and Submissions share the left pane. Keep Testcase and Test Result below the editor. Show the first example and expected value on opening. Give examples 30% of the workbench height and results or custom input 41%. Preserve a manual resize when switching views. Run opens the verdict and runtime. Underline the changed range on a wrong answer and leave custom input ungraded. Submit opens the verdict and pass count beside the code, with diagnostics for a failed public example only. Keep additional inputs, generation and approval in + Add. When custom input is selected, offer Save as test case in both views. Prefill the input in a dialog and focus Expected output. Show browser-local cases in Saved tabs. Keep Run saved cases in the Run menu with a compatible count. Show progress and cancellation beside Test Result, then select the first failure.

The Interviewer keeps model settings collapsed until requested. After a reply, End interview sits beside New interview in the single-file pane. The recap stays in the transcript with the elapsed practice time when available. The composer remains open for follow-up questions. Codebase interviews keep Request debrief. The Interviewer or project helper can open beside the editor from 960 px and below it on narrower screens. At 760 px and below, start with the problem collapsed. Opening it stacks the brief and any project files above the workbench. Diff shows the active project file against its starter. Keep test reruns beside failure details. For projects with author checks, place Submit beside Run tests and show the current attempt’s Submissions beside Tests below the editor. Keep private output out of both panes.

In projects, place a trailing chevron on the attempt menu. Keep the new file action in the Project files header and show delete only beside added files. Confirm deletion by path. Use the same play icon and neutral treatment for Run tests and Run. Show the last saved run or rerun in the collapsed Tests bar without executing code.

Import starts with a single source form and defaults to pasted text. Place format above the source choices. Open the review alongside the source once a draft is ready and stack them on narrow displays. Offer manual drafts when Codex is unavailable. Keep optional metadata collapsed until needed. Use the same selection color for Import sources and the System, Light and Dark choices in the Appearance row of Settings.

The optional practice timer opens from an icon in the question header. Its popover groups the Stopwatch and Countdown controls. The header shows elapsed or remaining time after the timer starts.

The Redo later toggle sits beside the timer. When questions are queued, a matching filter in the library shows their count. The question title still opens the current work. A separate Redo button asks for confirmation before opening a fresh draft or project attempt.

A click on a divider collapses its pane. The exposed divider restores the previous size on click and supports dragging the pane open.

## Elevation & Depth

Tonal changes and one-pixel rules establish hierarchy. Work surfaces stay flat at rest. Native dialogs separate from the underlying page through their backdrop.

## Shapes

Use the 5 px control radius for input and button corners. Use the 12 px surface radius on the outside of a workspace or index, then let straight rules divide its interior. Topic tags use compact 4 px corners.

## Components

### Buttons and fields

Primary buttons use a light foreground on charcoal in light mode and a dark foreground on pale gray in dark mode. Quiet controls use the local surface and a visible border. The editor groups language and file information with save status and code actions, keeping the filename and save state together. Use a neutral split button for Run and its Run all menu, and a separate teal Submit button. Inputs share button corners and use a 2 px focus outline.

### Navigation and tags

The header uses subdued labels and a cool blue active destination. Workspace topic tags use the recessed background and muted text. Keep semantic colors for state badges and preserve their labels.

### Work surfaces

Use paper-backed reading panes and an ink editor. Separate the project tree, editor, and tests with rules or accessible resize handles. The helper takes a dedicated pane, and its composer stays within reach as its transcript scrolls.

## Do's and Don'ts

- Do use cool blue for focus and selection and adaptive grayscale for primary actions.
- Do keep editor commands close to the file and output close to the editor.
- Do keep the page background plain so code, text and test results stand out.
- Do preserve System, Light, and Dark and use readable labels for state.
- Don't use extra cards or decorative labels to separate parts of one task.
- Don't use monospace for ordinary navigation and body copy.
