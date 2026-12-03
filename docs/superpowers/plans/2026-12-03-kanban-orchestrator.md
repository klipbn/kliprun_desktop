# Kanban Orchestrator execution record

Source: [design](../specs/2026-12-03-kanban-orchestrator-design.md). The user requested implementation starting with §0, later included OpenCode and Antigravity, and asked for small live checks to conserve usage. The remaining phase 4 features are deferred.

| Phase | Status | Result |
| --- | --- | --- |
| 0 | Complete | Read the specification and repository instructions. Created `feature/orchestrator` from `main` at `9a0628e`. The supplied specification was already present as an untracked file. |
| 1 | Complete | Added the SQLite store, task artifacts and prompts, snapshots, bounded diffs, runner, folder leases shared with Workflow, recovery, protected API and session presentation. The fake CLI executes the actual hook and passes a two-round end-to-end test. Workflow tests are unchanged. |
| 2 | Complete | Added the five-column web board, form, actions, file editor, session links, native menus, terminal ownership, paste, focus and notifications. Added fixture-only screenshots. Live evidence is below. |
| 3 | Complete | Added scheduled and manual Supervisor checks, activity comparison, read-only execution, durable logs, alert streaks, optional hold and explicit delivery. |
| Additional agents | Complete | OpenCode 2 and Antigravity are available for stages and in the Supervisor form. Both completed a single-stage live task using their stored session evidence. |
| Final verification | Complete | Full test suites, TypeScript, browser regressions, release-configuration package build, deep/strict signature and working-tree checks passed. |

## Live acceptance

All projects, app state directories and terminal processes used for these checks were disposable. The user explicitly authorized provider calls. The four interactive stage CLIs were Claude Code 2.1.335, Codex 0.173.0, OpenCode 2.4.3 and Antigravity 1.5.23.

| Design scenario | Observation |
| --- | --- |
| 1–2. Gates and review return | In a separately launched packaged KlipRun, Claude wrote the plan, the gate accepted an edit, Codex changed the fixture and Claude requested a correction. The second implementation used the same launch. The second review approved. The task reached Done with `hello world!`, a round-2 delta, matching titles in the Board/Office payload, session details and catalog, and all owned processes closed. |
| 3–4. Questions and manual work | A real Claude planning turn ended with a question and no plan. Answering it produced the plan and its gate. Input into the completed Plan during Implementation set a hold. Continue pipeline completed the task. |
| 5–6. Recovery | Closed the owned interactive Claude process and resumed its recorded session ID. Recreated the engine runner against the same SQLite state with the terminal gone, resumed again and verified `restored` in the output file. This second recovery check exercised the engine and terminal lifecycle in a test host. The three Resume fixture PIDs exited. |
| 7. Queue | A second task planned while the first held the folder. Its Implementation queued at approval and completed after the first task reached Done. |
| 8. Return limit | A real Codex Luna reviewer returned `changes_requested` on a one-file local implementation fixture. With zero returns available the runner stopped at `return_limit`. Accept as is completed the task. |
| 9. Supervisor | A real read-only Codex Luna Supervisor reviewed two small working trees with a local executor fixture. It returned `on_track` for the expected change and `off_plan` for an unrelated file. The engine emitted an alert and set the configured hold. Delivery, interruption, disabled states and unchanged-activity checks have separate local tests. |
| OpenCode and Antigravity | Each received a single Implementation prompt, wrote `IMPLEMENTATION-1.md` containing `OK` and reached Done with a confirmed session ID. The passing models were `zai-coding-plan/glm-5.4` and `gemini-4-neon-low`. |

## Implementation and verification notes

- Codex sends a separate notify for title generation, with its own thread ID and the task prompt quoted inside the helper input. The first event must match the whole initial user message. Subsequent events must match the confirmed thread. A regression reproduces the actual payload distinction.
- The OpenCode 2 interactive CLI accepts `--session` and `--prompt`. An explicitly requested model is set through its session-scoped `session.create` before attaching the TUI. The installed CLI can read the exact session’s turn outcome when the service is newer than the bundled SDK. Antigravity uses `--prompt-interactive`, a process-confirmed conversation and its execution status.
- An advertised OpenCode free model had exhausted its provider quota, and another optional endpoint was unavailable. Claude reached its five-hour limit during extra fixtures. Further Claude runs were stopped. The remaining checks used small Codex fixtures as requested.
- The installed macOS 27.2 Command Line Tools lack the SwiftUI State macro plugin. The build and test scripts accept the optional `KLIPRUN_MACOS_SDK` override. Verification used the installed 26.5 SDK.
- The two gallery images come exclusively from `docs/screenshots/mock-api.json`. All eleven pre-existing fixture sections were compared against the original JSON after adding Orchestrator.

## Final checks

- Bun: 432 server/shared tests and 224 client tests passed. Swift/AppKit: 158 tests passed. The engine typecheck and the client production build passed.
- Playwright: the Orchestrator board, file preview and all four agent choices passed at 1440×900, 900×650 and 500×660 in Graphite and Daybreak. The native-menu, Kanban visibility and Sessions workspace callbacks also passed.
- Built `dist/KlipRun.app` with the macOS 26.5 SDK override. `codesign --verify --deep --strict dist/KlipRun.app` passed. The packaged runner, launcher and stored-turn reader match their sources.
- Reviewed the working-tree changes, checked whitespace for tracked and newly created text files and verified both gallery images are 1440×900. The app version remains 0.0.45.
- Closed the fixture server and checked 41 test PIDs against their recorded start stamps. No test-owned agent process remained active.

## Codex model picker follow-up

- Investigation complete. The configured catalog includes GPT-6.2 Astra and Sol. KlipRun was reading only the default cache.
- Complete. Both endpoints reread the configured Codex catalog when a picker loads and fall back to the default cache if needed. Both returned the ten visible models in the user's catalog, including `gpt-6.2-astra` and `gpt-6.2-sol`. A browser check verified both options in Orchestrator and Workflow. All 435 server/shared and 224 client tests passed, along with typechecking, the packaged build and deep/strict signature verification. No model calls were made for this fix.

## Lightweight Plan follow-up

- Confirmed that the Plan prompt encouraged general investigation, builds and tests for every task.
- Complete. A clear brief now calls for a direct plan with one to three steps and an acceptance check. Targeted reading is appropriate when it changes the approach. Data collection and access checks belong to Implementation unless the user requests planning research. The regression starts a disposable report task and reads its generated instructions. No provider or Jira calls were made.
- Verification: 436 server/shared tests passed. All 224 client tests passed on the isolated rerun after the 40 MB HTML benchmark exceeded its time threshold in the first run. Typechecking and deep/strict codesign passed. The signed build is in `dist/plan-update/KlipRun.app` because the original `dist/KlipRun.app` was hosting an active session. The bundled prompt matches the source.

## Task form usability

- Inspected the fixture form at 1440×900. The dialog was 540 px wide, scrolled its actions out of view, and used plain datalist inputs for model IDs.
- Complete. The brief and pipeline use two columns when space allows. Stage and Supervisor model choices support search, custom IDs, visible selection and wrapping. Changing providers resets the model. The creation dialog keeps its actions outside the scrolling content.
- Verified the modal and settings inspector at 1440×900, 900×650 and 500×660 in Graphite and Daybreak in both Chromium and WebKit. The fixture checks cover all four agents, catalog and custom model selection, keyboard dismissal, saved settings, both save actions and the supervisor. The existing Workflow picker browser checks also passed.
- Complete. All 436 server/shared and 225 client tests passed. The production build and deep/strict signature checks passed for `dist/task-setup/KlipRun.app`. The separate bundle preserves running sessions. The new task screenshot in the gallery uses the fixture preview only.

## New task window and navigation

- Inspected the native and web navigation, dialog sizing, model popups and existing pointer controls.
- Complete. New task can be moved by its title bar and resized from the corner, including with arrow keys. Its adjusted bounds survive reopening on the same page and fit a smaller window. Workflow was removed from the toolbar, native Navigate menu and shortcut list. Its existing route and run records remain available to legacy notifications.
- Verified mouse movement, resizing below and above the default size, keyboard resizing, draft retention, reopen and viewport bounds in Chromium and WebKit. The updated shortcut order, native-menu bridge and legacy Workflow picker browser checks passed. All 436 server/shared and 225 client tests passed. All 158 Swift tests passed on the isolated rerun with a clean test-shell configuration after the initial shell-exit timeout.
- Complete. Built `dist/window-controls/KlipRun.app` with the macOS 26.5 SDK and verified the deep/strict code signature.
