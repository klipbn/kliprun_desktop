# Changelog

Notable changes to KlipRun Desktop are recorded here. Versions use [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [1.1.1] - 2026-12-07

### Added

- Collapsible groups in **Routines**, with drag-and-drop and a group picker for moving automations. Starred routines also appear in **Favorites** at the top.

### Changed

- Automations now save terminal prompts and background run files in the selected working folder. Background reports, agent logs, and captured Git diffs remain available there after the run finishes.

## [1.1.0] - 2026-12-05

### Added

- **Automations** tab next to **Files** (`Control+6`; `Usage` moves to `Control+7` and `Statistics` to `Control+8`): schedule recurring or one-shot routines (`Interval`, `Daily`, `Weekdays`, `Weekly`, `Once`, or local `Cron`) with Claude Code, Codex, OpenCode, or Antigravity.
- Run automations in **Background** (headless) mode with Markdown reports, optional Git diffs, `[ALERT]` detection for quiet-when-clean notifications, and **Continue in terminal**, or in **Terminal** mode to open an interactive tab on schedule.
- Quick templates (*Morning digest*, *Repo & CI check*, *Daily changelog*), an Inbox with unread/alert filters, per-routine On/Off toggles, overlap protection, and `Skip` / `Catch up once` missed-run policies.

### Changed

- Orchestrator saves stage files (`TASK.md`, `PLAN.md`, `IMPLEMENTATION-*.md`, `REVIEW-*.md`, `HUMAN.md`, `SUPERVISOR.md`, `prompts/`, `changes/`, `history/`) directly inside the selected working folder instead of `.kliprun/tasks/<slug>/`, excludes them via `.git/info/exclude` scoped to that folder, and removes only Orchestrator stage files when deleting a task.

### Fixed

- Model and folder picker menus inside modal dialogs (`Automations`, `Orchestrator`, and `Workflow`) now align directly with their trigger field instead of shifting away when the dialog's opening animation leaves a CSS `transform` active.

## [1.0.1] - 2026-12-04

### Added

- Orchestrator stages and Supervisor take a reasoning effort for Claude Code, Codex, and OpenCode. Codex lists the levels its model catalog supports, and OpenCode applies the effort as the model variant. Antigravity keeps the effort in its model ID.

### Changed

- New Orchestrator tasks start without a working folder. The form used to preselect the folder of the most recent session, which could belong to a different task, and it now notes that stage files are saved to `.kliprun/tasks/` in the chosen folder.
- Model menus in task setup line up with their field, and Antigravity models list each family's variants from low to high effort.

### Fixed

- Orchestrator starts promptly in large repositories. File-change checks reuse Git's index cache, so Git no longer rehashes every tracked file and reruns clean filters such as nbstripout. In one 3 GB repository with 332 notebooks a check took 80 seconds and hit the 60-second limit ("Git timed out"). It now takes under half a second.
- If Git still fails, Plan and Review continue without the file-change check and record a warning. Implementation still requires a Git snapshot.

## [1.0.0] - 2026-12-04

### Changed

- First stable 1.0.0 release graduating KlipRun Desktop out of beta.
- Unified design tokens, motion curves, hover states, and elevation across all six themes (Midnight, Ember, Dusk, Graphite, Daybreak, and Paper), with reduced-motion support.
- Refined web UI across Kanban, Details, Status Bar, Sessions, Office, Statistics, Usage, Files/Git, Workflow, and Orchestrator: smooth hover and press feedback, animated popovers, modals, and drawers, subtle custom scrollbars, tabular numerals, and safer text wrapping (`overflow-wrap: anywhere`) for long titles and responses.
- Polished native macOS SwiftUI chrome: smooth hover transitions on terminal tabs and toolbar controls, tactile press states on settings buttons, spring-animated toggles, and hover highlights in Settings, Terminal Switcher, and notifications.

## [0.0.48] - 2026-12-04

### Changed

- Smoother window and terminal while agents run: the two-second board poll no longer redraws the whole window and menu bar, and the process list it reads no longer blocks the main thread.
- Pages without live timers (Sessions, Orchestrator, Workflow, Files, Statistics) and the hidden Kanban no longer redraw every second. Agent replies, Files previews and Orchestrator stage files parse their Markdown again only when the text changes.

### Fixed

- Building from source works with Command Line Tools 27.2. The build and test scripts skip an SDK whose SwiftUI needs a compiler plugin the toolchain lacks and use the newest installed SDK that works.

## [0.0.47] - 2026-12-03

### Changed

- Files (Control+5) remembers the last opened folder independently of session selection. Recent lists the last 15 folders. Pin folders in the toolbar or switch between them in the compact Pinned menu.
- Browse and edit ordinary folders, then initialize a Git repository in place when you need version control.

### Fixed

- File names use the full width of the Files sidebar as you drag its divider.

## [0.0.46] - 2026-12-03

### Added

- Run tasks through Plan, Implementation and Review on the Orchestrator board (Control+3). Choose Claude Code, Codex, OpenCode 2 or Antigravity independently for each stage.
- Review and edit stage files at approval gates. Requested changes return to the same implementation session. Folder queues keep concurrent writers apart, and each round records a Git diff.
- An optional read-only Supervisor checks implementation progress and can notify you or hold the task for review. You choose when to send its feedback to the agent.

### Changed

- New task shows the brief and stage settings side by side in wide windows. Move the form by its title bar, resize it from the lower-right corner and search the model menus or enter a custom model ID.
- Plan drafts straightforward tasks directly from the brief. Data collection and verification take place during Implementation.
- Orchestrator replaces the Workflow tab and Navigate menu item. Existing Workflow runs remain available through their notifications. Usage moves to Control+6 and Statistics to Control+7.

### Fixed

- The Codex model picker reads the active `model_catalog_json` configuration, including catalog edits made while KlipRun is running.

## [0.0.45] - 2026-12-01

### Changed

- Consolidate OpenCode launch actions, agent settings, history filters and statistics under **OpenCode**. Retain saved session links and count migrated tasks and messages once. Usage and Statistics combine both names even while an older copy is writing history.

### Fixed

- Select the matching OpenCode terminal tab when clicking a Kanban card or Office character, including multiple sessions launched from one project.

## [0.0.44] - 2026-11-25

### Added

- Index Antigravity CLI local conversation transcripts (`transcript.jsonl`) to populate the session **Models** tab, **Statistics** and **Usage** model and token breakdowns, user turn counts, Office token totals, and live file watching using the raw Antigravity model names.
- Show the active Antigravity model and context window usage bar on Kanban cards (resolving context limits from user overrides, the local model catalog, and built-in Antigravity defaults), and enrich Antigravity session detail messages with timestamps, models, token usage, tools, and errors.

## [0.0.43] - 2026-11-22

### Fixed

- Keep live Antigravity sessions attached on Kanban, Office, and terminal links after `agy` checkpoints and closes its WAL-mode `conversation_summaries.db` without `-wal`/`-shm` sidecars, and retain the last confirmed card on transient index read errors.
- Avoid `lsof` DNS and port-name resolution delays when scanning interactive Antigravity CLI processes.

## [0.0.42] - 2026-11-22

### Added

- Add Antigravity CLI (`agy`) to the toolbar and agent settings, with live Kanban and Office cards, searchable Sessions history, indexed conversation messages, and resume in the original project.
- Show Gemini's shared 5-hour and weekly subscription limits and reset times in Usage and the status bar.

## [0.0.41] - 2026-11-19

### Added

- Search Kanban cards by text and combine the search with project, agent, and model filters.
- Filter Kanban by project, agent, and model using values from visible cards. Choose No project to find unassigned sessions.
- Reorder projects in the Sessions sidebar by dragging or using Option+↑/↓, and rename projects directly from the sidebar. The order and names survive restarts.

## [0.0.40] - 2026-11-10

### Added

- Add five Office environments: Orbital Station, Greenhouse, Neon Arcade, Soviet Factory, and Golden Horde, each with distinct scenery and furniture, a responsive picker, and saved selection.
- Hide Kanban cards and their helpers together with their Office characters, and restore them from Hidden cards. Visibility survives restarts and leaves sessions available in Sessions.
- Show assigned Sessions projects on Kanban cards, including inherited helper projects and No project for unassigned sessions.
- Rename projects in Sessions while preserving groups and session assignments, with the new name reflected on Kanban.

## [0.0.39] - 2026-11-06

### Added

- Show a shrinking countdown bar on notifications with automatic dismissal, synchronized with the dismissal timer and reset after dragging.
- Show assigned project names directly in Sessions rows, with a Project column in wide windows and a separate line in narrow windows.

### Changed

- Keep the latest stable release notes visible after Check for Updates reports that no newer version is available, in both the update dialog and Settings.

## [0.0.38] - 2026-11-05

### Added

- Add Daily / Weekly / Cumulative views to the Usage chart and a 12-month token activity calendar, with linked agent filters, inclusive custom dates, and day/model/project drilldowns. Token composition and data notes open on demand.
- Filter Sessions by last update: Today, Last 3 days, Last 7 days, or an inclusive custom date range in local time, combined with search and agent filters.

### Changed

- Put current plan limits first in Usage, followed by a compact token total, the chart and calendar, and separate Sources / Top models / Top projects cards. Remove duplicated overview panels and task-ranking requests.
- Expand the bottom Usage strip into compact cards with paired rings for remaining allowance and time until reset. Keep 5-hour and weekly rows aligned across providers, including weekly-only Codex; omit monthly windows. The chevron before the app version expands or collapses the right-aligned strip, and the chosen state survives restarts.
- Show All sessions as one list sorted by latest update, add No project directly below it with the same ordering, and remove Favorites and star buttons. Project views retain their groups.

### Fixed

- Wrap long session titles in the shared details panel opened from Kanban or Office, including unbroken names, while keeping header controls visible.

## [0.0.37] - 2026-11-03

### Fixed

- Switch to the right terminal tab when an OpenCode 2 card is clicked on the Kanban board or in Office. The OpenCode 2 service does not report which terminal shows which session, so new OpenCode 2 tabs never linked to their cards; **New OpenCode 2** now starts the tab with a KlipRun-assigned session ID that OpenCode 2 uses for the new session. Launch arguments that already pick a session (`--continue`, `--session`) keep their choice.

## [0.0.36] - 2026-11-01

### Added

- Add OpenCode 2 as an independent agent source through the OpenCode 2.2.5 HTTP API: Kanban and Office cards, session details, searchable Sessions history, Usage and Statistics filters, **New OpenCode 2** launch and resume, and separate CLI path and launch arguments in Settings → Agents. KlipRun connects only to an already running OpenCode 2 background service and never starts, stops, or replaces it.
- Restore idle OpenCode 2 cards for open V2 terminals after KlipRun restarts, nest helper sessions under their parents, remove completed cards when their last V2 terminal closes, and include context-compaction usage and costs.
- Show sessions migrated from OpenCode into OpenCode 2 once in Sessions, and count their messages once in Statistics.
- Show Codex approval prompts from embedded terminals: the linked card moves to Attention (“Waiting for permission”) with a notification while Codex waits, and returns to Running after the prompt is answered. KlipRun reads the run state the Codex TUI announces to its terminal (`OSC 7501`), because approvals never reach the Codex journal.

### Fixed

- Make Ctrl+V image paste and other Control shortcuts work in Codex on non-Latin keyboard layouts. With the kitty keyboard protocol, the embedded terminal now reports the US-layout key for Control shortcuts instead of the layout character (for example “м” on Russian), which Codex ignored.
- Keep confirmed OpenCode 2 terminals out of the OpenCode directory fallback, identifying them from their actual executable rather than the engine's minimal PATH.
- Show no OpenCode 2 history warning in Statistics and Usage on machines where its service has never run.
- Keep the expanded toolbar on two rows at medium window widths.
- Make repeated packaged builds restore missing engine dependencies and replace the read-only bundled Bun binary reliably.

## [0.0.35] - 2026-10-26

### Fixed

- Keep provider names, statuses, periods, and percentages in the bottom Usage strip white in dark themes and black in light themes for clear contrast; retain colored limit bars.
- Expose Codex, OpenCode, Claude Code, and shell terminals as focused text areas to macOS Accessibility so dictation tools such as MacWhisper can recognize them and insert text through the terminal's paste handling.

## [0.0.34] - 2026-10-23

### Added

- Manage Codex Hermes and OpenCode Hermes from Settings → Agents: check live watcher status, versions, heartbeats and discovery availability, restart the registered Codex watcher, open a fresh OpenCode terminal, inspect local files, and copy diagnostics without session content.
- Choose notification Klopik skins independently of Office in Settings → Notifications, with a live popup preview and per-session character variants.
- Run Workflow Claude Code and Codex cards in visible terminal tabs that open automatically, so permission and folder-trust prompts can be answered where the work happens and the agents show on the Kanban board. Completion comes from the CLI's own Stop hook or `notify` event; OpenCode and runs without the desktop app stay headless. Add a **Terminal** button to active agents in the Workflow Agents panel.

### Fixed

- Keep long-running OpenCode sessions in Running when a fresh Hermes busy/retry heartbeat matches their live terminal process. Preserve input/error states and stop trusting activity when the heartbeat expires or the process exits.
- Keep the narrow Workflow list from covering task fields: open it explicitly from the toolbar and close it after choosing a workflow.
- Make the full Hermes Details row clickable and retain its expansion during status refreshes. Show Restart for both integrations; OpenCode reloads its plugin in a fresh terminal.
- Explain Codex Hermes local CLI discovery as the active fallback when its daemon connection is absent, without displaying an unnecessary daemon warning.
- Preserve terminal colors when KlipRun is opened from a launcher that sets `NO_COLOR`.
- Stop the visible Workflow agent's terminal process group on Pause/Stop, including tools that ignore SIGTERM, and handle cancellation during a terminal claim.
- Recover visible Workflow completion hooks after an engine restart, and pass task-file references to the CLI so long prompts do not exceed the command-line limit.

### Changed

- Simplify Workflow publication to Commit & Push: choose the branch, automatically create it when missing, and optionally override the remote or commit message. Saved request-mode cards now push only; MR/PR creation and hosting-CLI requirements are removed. Preserve reviewed changes and idempotent retries.
- Replace Workflow task selectors with themed in-app menus that fit the viewport. Give Model its own full-width row, searchable catalog and custom-ID entry, with readable long names and keyboard navigation.
- Compact Settings → Agents with inline model/CLI fields, smaller controls, and concise Hermes rows with expandable diagnostics.

## [0.0.33] - 2026-10-22

### Added

- Hide the Kanban session details panel to the right and reopen it for the current selection without clearing the selected session. Remove the decorative chevron before the session title.
- Replace native Kanban priority selects with a themed menu. Keep Critical, Medium and Low, and add Question, Warning, Urgent and Blocked markers; persist selections in the desktop app.

## [0.0.32] - 2026-10-21

### Added

- Edit HTML pages visually in Git → Files: select elements, type into them, change block types, apply bold, italic, underline, strikethrough, lists, links and colors, and duplicate or delete blocks. Edits splice only the affected source and are saved with ⌘S, with undo and redo.
- Show the HTML source beside the preview with a resizable split; the element selected in the page is highlighted in the code, including while typing.
- Open and save HTML files up to 40 MB; files above 2 MB start in the rendered view.
- Close Git → Files tabs and terminal tabs with a middle click. Unsaved files ask to save or discard first, and running agents ask before their session ends.
- Move sessions from a drop-down beside the folder button (or **Move to…**) that lists projects and groups and moves with one click, replacing the Move sessions window.

### Fixed

- List Claude Code messages in session details newest first, as for OpenCode and Codex, so the Agent tab also shows the latest 42 messages.
- Keep the code editor responsive after visual edits by applying only the changed text instead of replacing the document, and collapse the middle of lines longer than 20,000 characters.
- Keep edits made while a save is in flight as an unsaved draft instead of discarding them.
- Stop memory growth while editing large HTML: undo history and code-editor updates no longer keep whole earlier versions of the file alive, pages above 2 MB refresh their preview on request instead of after every pause in typing, and large files report code edits after a pause.
- Read files with a buffer sized to the file instead of the 40 MB limit.

## [0.0.31] - 2026-10-20

### Added

- Add an independent terminal palette in Settings → Terminal with a live terminal preview, Follow app theme, Dracula, Nord and Solarized Dark/Light alongside the existing palettes. Apply saved colors to all open terminals and before new agents start.

### Fixed

- Honor the configured mouse-wheel step in alternate-screen arrow-key scrolling instead of saturating at six keys. Respect independent smooth-scrolling speeds up to 10× in application mouse/arrow reporting while preserving the input rate limit.
- Match navigation shortcuts to toolbar order: Control+5 Workflow, Control+6 Usage and Control+7 Statistics, including the macOS menu and shortcut help.
- Zoom the Workflow canvas with the mouse wheel without a modifier; drag the background to pan and keep wheel events from scrolling the surrounding page.

## [0.0.30] - 2026-10-19

### Fixed

- Link Claude Code terminals to their session after `/clear` or `/resume` instead of leaving the card on "Connecting session…".
- Ignore Claude Code slash-command and `!` shell echoes as prompts, finish interrupted turns as Interrupted, and title cards with Claude's `/rename` or AI title before the derived terminal name.

## [0.0.29] - 2026-10-19

### Added

- Add Settings → Usage to choose and reorder subscription-limit providers for Usage and the status strip. Persist the selection, stop disabled-provider checks, cancel obsolete requests, and apply current settings before web-view startup requests. Keep token history and Statistics independent of these display preferences.
- Add Workflow sidebar search and Rename/Hide/Show/Delete actions, with recoverable hiding and in-app delete confirmation. Show local clock time and exact HH:MM:SS durations, Auto layout and the Run order inspector.
- Scope run-history selection to the selected Workflow ID and reject stale/foreign selections instead of opening an unrelated snapshot. Preserve immutable run snapshots through renaming and active runs through hiding.
- Add a collapsible Workflow list with run dates/status, persistent resizing for both side panes, reusable code/text/file review and Git publication presets, and an active-agent panel with elapsed time and process details.
- Show cumulative task duration across attempts and runs; reuse native notifications for Workflow completion, human review and needs-attention transitions, with direct navigation to the workflow.
- Replace Workflow Log with readable assistant Responses and formatted review verdicts. Keep bounded prose and compact recovery records instead of duplicated raw tool logs; poll summaries rather than every workflow's full history.
- Add Workflow (Control+7), immediately after Git in the toolbar: a saved canvas of agent, Git publication and human-review cards, editable connections, per-card models/tasks, zoom, Fit view, result/input/response inspectors and attempt history.
- Execute one connected sequence with current-result handoff, validated review verdicts, bounded automatic rework, human feedback, Pause/Resume/Stop, folder ownership and explicit recovery of interrupted attempts.
- Publish approved content with separate source/target branches, one authorization per run, ordinary push and reconciled GitHub PR / GitLab MR creation or update. Keep acceptance local; never merge automatically.
- Add structured OpenCode, Codex and Claude Code execution adapters, durable owned-process records, snapshot agent settings and compact Workflow response history. Add fake-adapter, disposable-Git, protocol, API, native bridge and fixture browser coverage.

## [0.0.28] - 2026-10-19

### Fixed

- Load Git Files one directory at a time with additional pages for large folders instead of omitting paths after the first 10,000. Search the entire repository with paged, streamed results, Unicode matching, ignored-file visibility, and safe cancellation of stale responses; reveal selected search results in the tree.
- Recover Sessions and statistics on the next refresh after a temporary history-index startup failure, including a locked SQLite database. Restart only the failed worker, share recovery across concurrent requests, and preserve saved session organization.

## [0.0.27] - 2026-10-19

### Added

- Show Git changes directly in Files with added/modified/deleted gutter marks, expandable HEAD/current blocks, word highlighting, line counts, and Show/Hide changes. Include unsaved edits and refresh the baseline after HEAD changes without replacing the draft or undo history.
- Refresh clean open files when the repository updates so agent edits appear without reopening the tab; preserve unsaved drafts and reject stale reads for edited, saving, or replaced tabs.
- Show ignored files and folders with muted names, a persistent Show/Hide ignored files control, and lazy folder loading. Allow ignored text files to open and save with the existing repository, revision, encoding, and size checks.
- Add a Show labels / Hide labels button to the top toolbar. Expanded mode names the agent and utility buttons and puts workspace navigation on a second row. Keep compact icons as the default and save the choice across refreshes and application restarts.

### Changed

- Remove the status-colored left strip and its attention pulse from Kanban cards; use a neutral outline in every column.
- Make green Running status dots brighter in Sessions, with a contrasting green for light themes.
- Remove the redundant Back to board button from Office; use Kanban in the main toolbar to return to the board.

### Fixed

- Scroll overflowing terminal tabs horizontally with the mouse wheel without holding Shift. Preserve horizontal trackpad gestures, tab actions, automatic selection reveal, and terminal-content scrolling.

## [0.0.26] - 2026-10-19

### Added

- Redesign Usage around token consumption and live subscription capacity, with period/source filters, measured comparisons, token composition and trends, model/project breakdowns, task details, provider plans/statuses, and the full reset schedule. Adapt grids to the actual pane width, retain readable narrow layouts beside the terminal dock, and distinguish cached limits, unknown history, and partial coverage.
- Make the terminal icon at the far left of the tab bar open a scrollable terminal switcher. Show every tab's number, title, project, running/pinned state, and active checkmark, with matching ⌘1–9 hints for the first nine. Preserve numbering after pinning or reordering and switch both the terminal and its linked session on selection.
- Add Settings → Agents between Notifications and Updates, with independent model, CLI path, file picker, launch arguments, validation, and reset for OpenCode, Codex, and Claude Code. Save preferences across restarts and apply them to new and resumed sessions while preserving automatic CLI discovery and Codex terminal matching.

### Fixed

- Reduce normal Claude subscription checks to once per five-minute cache period. Respect Retry-After and exponential cooldowns after HTTP 429, including manual refresh and concurrent requests; retain cached balances, show retry timing, and keep cooldowns scoped to the current sign-in. Stop alternate quota endpoint attempts after a rate-limit response.
- Restore Git Files and Changes workspace state per repository: active tab, open files and active file, file filter, folder expansion, selected diff, and closed diff. Persist display settings through the native app store so List/Tree, sorting, grouping, and collapsed folders survive navigation, refreshes, and application restarts.
- Keep Claude Code sessions linked and their live status visible after the agent works in a subdirectory. Preserve the original project folder in session details, history, and resume instead of replacing it with later shell working directories, including for large journals.

## [0.0.25] - 2026-10-18

### Added

- Support Claude Code in Kanban, Office, Sessions, session details, and Statistics, with read-only local journal discovery, model/token/context data, tool activity, and confirmed terminal matching. Add its launch button directly to the right of Codex, native menu commands, **⌘⇧A**, and resume in the original project folder.
- Show Claude Code's remaining 5-hour and weekly subscription limits and reset times in Usage and the bottom status bar, using its existing OAuth sign-in from macOS Keychain or the credentials file. Match the other agent buttons with a monochrome Claude icon.
- Add highlighted HTML/HTM source and an eye-button preview in Git → Files. Render the current draft with inline CSS, images, and JavaScript in an isolated frame; unload the preview outside the active file. Keep the 512 KiB file limit, block network access and native bridge commands from preview frames, and preserve saving and undo history.
- Resize and persist the Sessions sidebar using its divider or arrow keys. Open session lists from running/unread counters and agent badges in the status bar, with direct navigation and unread tracking.
- Add Rename, Pin/Unpin, and Close to terminal tab context menus. Collapse pinned tabs to 28×28 squares with process indicators and full-title tooltips, keep them together on the left without restarting processes, and highlight the active tab with a thin top line.
- Add height dividers for the Git commit message and History's Changed files pane, including keyboard resizing and bounds that keep the main lists visible.

### Fixed

- Wrap long lines in Git Changes and History diffs and in the Files source editor without changing file contents. Increase Sessions status dots for clearer visibility.
- Allow the native WebView's initial load and authentication redirect to the app's loopback origin when WebKit supplies no source frame. Prevent a blank startup window while retaining HTML preview isolation.

## [0.0.24] - 2026-10-18

### Added

- Add a Files context menu for opening, renaming, copying paths, revealing in Finder, opening in the default app, and adding literal file or folder rules to `.gitignore`. Support dragging files and folders within the repository, with unsaved-edit checks and no replacement of existing destination names.
- Add Collapse all folders to Changes, including its groups and nested folders.

### Fixed

- Prevent large notebook HTML outputs and embedded Plotly bundles from freezing the file preview. Show a notice with the text fallback, bound long text previews, preserve the saved JSON, and create the JSON editor only when opened.

## [0.0.23] - 2026-10-18

### Changed

- Remove Context and Top model from Sessions. Show Updated as a full local date and time (`YYYY-MM-DD HH:mm`), including in narrow windows.

### Fixed

- Spread crowded Office floors across the available width instead of adding an ever-taller column of desks. Allow Team rooms to use additional room columns while preserving paths to the entrance and exit.
- Keep Office or Sessions open when selecting Open session in a notification, and show the matching session's details there.
- Recognize Codex asynchronous questions in Kanban and Office. Keep Needs attention / Waiting until a user reply, including after the tool acknowledgement or turn completion, and prevent Hermes busy updates from hiding unanswered questions.

## [0.0.22] - 2026-10-17

### Added

- Native File, Edit, View, Navigate, Terminal and Help menus now expose session/project creation, repository opening, saving, contextual close, CodeMirror/native undo and redo, find, terminal layout/tab controls, full screen, draft-preserving data refresh and diagnostics. Unsaved file drafts prevent accidental window close or quit.
- Settings → Appearance now offers Klopik skins: the original Default plus Robot, Astronaut, Knight, Wizard and Explorer. Each new set has four stable per-session equipment variations, previews in Settings, and matching Office/leaderboard avatars. The selection persists and applies immediately.
- Office characters now walk through an EXIT door when agents or subagents leave the board. Returning sessions cancel the departure; reduced motion skips walking. The exit is available in every floor plan.
- A compact Sessions workspace with favorites, custom projects, project-scoped groups, search across indexed history, collapse/expand, bulk moves, drag and drop, and undo. Organization persists across application restarts without modifying agent sessions or their folders.
- Per-session observed running time, latest context usage, and the model with the most observed running time. Missing measurements remain unknown.

### Changed

- Use Graphite and a left terminal dock for fresh settings. Rename the original Default palette to Midnight, preserve saved choices, and order terminal-position controls Left before Bottom. Reset terminal settings now restores Left.
- Move session history out of Kanban into Sessions, before Kanban in the toolbar. All sessions shows assigned projects first and No project last; groups inside a project include Uncategorized.
- Navigation now uses Control+1 Sessions, Control+2 Kanban, Control+3 Office, Control+4 Git, Control+5 Usage, and Control+6 Statistics. Update the macOS Navigate menu, startup options and shortcut help. New installations start on Sessions; saved startup preferences are preserved.

## [0.0.21] - 2026-10-17

### Added

- Read Jupyter `.ipynb` files in Git → Files as Markdown and highlighted code cells with execution counts, saved tables, images, text, and errors. Toggle to editable JSON without changing the notebook on preview. Support notebook files up to 10 MiB; cells are never executed and HTML output is sanitized.

### Fixed

- Show Codex subagents under their confirmed parent sessions in Kanban and Office, with nested helpers, active/finished/error counts, and parent links in observed session history. Helpers no longer require their own terminal to appear.

### Documentation

- Document the complete release workflow in AGENTS.md and the release guide. Refresh fixture-only screenshots and add the notebook preview.

## [0.0.20] - 2026-10-17

### Added

- **Git → Files** browses the selected repository with file-type icons, Git status colors, filtering and keyboard navigation. Single-click opens a temporary preview tab; double-clicking or editing keeps it open. Each tab retains its draft, cursor and undo history while switching files.
- Edit Python, SQL, Markdown, JavaScript/TypeScript and JSON with syntax highlighting, line numbers, folding, indentation, matching brackets, undo/redo and search. Toggle rendered Markdown with the eye button; save with **Save / Command+S** and a brief confirmation. Files are never executed.
- Close files and diffs from their headers. Unsaved files offer **Save and close**, **Discard changes** or **Keep editing**; repository switches check inactive drafts too. Save existing UTF-8 files up to 512 KiB with revision checks, atomic replacement and preserved line endings. Keep access inside the selected repository and reject symlinks, Git metadata and binary content.

### Changed

- Give the Git workspace a Zed-style layout with the project panel on the right, a compact repository picker, folder/refresh icons, breadcrumbs and cursor status. Use One Dark colors under the Default app theme and honor other selected palettes.
- Compact **Changes** rows with staging toggles before filenames, status colors and softer unified diffs. Add visible hover feedback to View/Sort By/Group By options, folders and files.
- Add searchable loaded-commit metadata and keyboard navigation to **History**. Selecting a commit opens its first file diff; the commit message is collapsible, and closing a diff keeps it closed across refreshes.

### Documentation

- Update the file-editing guide and refresh sixteen fixture-only screenshots, including the editor and Markdown preview. Include CodeMirror dependency notices in the app bundle.

## [0.0.19] - 2026-10-17

### Added

- Three selectable Office floor plans: Shared loft, Team rooms, and Long studio, with the selected layout and display settings saved across app restarts.
- Live office movement: newcomers enter the office, helpers join their actual parent team, and working leads visit their smaller helpers. Waiting and idle sessions move to the meeting room and lounge while retaining observed status, idle grace, and unread markers.
- Office display controls for labels, team connections, and animation; Fit, zoom, pan, a coworker selector, and a compact token-usage leaderboard. Honor app and system reduced motion and retain active-terminal highlighting without opening a hidden terminal.

## [0.0.18] - 2026-10-17

### Fixed

- Fix **Install and Restart** doing nothing while Updates is open as a sheet by dismissing it before requesting app termination.

### Documentation

- Explain the one-time manual upgrade for 0.0.16–0.0.17 when the restart button does not respond. Refresh the fourteen demo screenshots from the fictional fixture for 0.0.18.

## [0.0.17] - 2026-10-17

### Added

- Select a theme in Settings → Appearance, with the original Default palette and five Zed-inspired dark and light palettes under KlipRun names. Apply each palette to the interface and open terminal tabs immediately.

### Fixed

- Replace the macOS Help command that opened a missing Help Book with links to the KlipRun guide and issue tracker.
- Show the theme list as a compact menu in Settings and keep OpenCode and Codex icons visible in light themes.

## [0.0.16] - 2026-10-17

### Added

- Install verified updates inside KlipRun with **Install and Restart**, automatic app replacement, a rollback copy, and a one-time **What's New** panel after restart. Verify the bundle identity, version, signature, and architecture before offering installation.
- **Latest sessions** above Token activity and Token mix: choose 5, 10, 20, or 50 recent tasks, remember the count, and inspect token categories, agents/models, last activity, observed time, calls, turns, subagents, and recorded costs under the current filters.

### Changed

- Use the Recent Sessions dropdown style for the Git repository picker, with searchable names and paths, keyboard navigation, and a popup bounded by the window.
- Label cache-read tokens **Cached input** throughout Statistics, with explanations distinguishing them from uncached input and cache writes.

## [0.0.15] - 2026-10-17

### Changed

- Compact Recent Sessions with search across indexed history, Agent/Project/Updated filters, pagination, and inline resume controls. Preserve search and filters while switching views or collapsing the panel.
- Resize Recent Sessions from its right edge or with Left/Right keys; remember the width across launches. Keep filter menus inside the panel and search projects by name or folder path.
- Add Git Changes settings for List/Tree, Path/Name, and grouping by tracked or staging status. Remember choices and keep both diffs for partially staged files.
- Group toolbar utilities as **Check for Updates → Keyboard shortcuts → Settings**.
- Expand available-update notes to the main window's full height, with scrolling and fixed action buttons.

### Fixed

- Open Git reliably with large project histories by splitting repository discovery into bounded requests. Handle invalid API responses without WebKit's “The string did not match the expected pattern.” error.
- Follow the selected session's repository, including older Recent Sessions entries, and open a changed file's diff automatically. Clear stale changes for sessions without Git; label the repository context and manual **Choose Folder…** action.
- Commit immediately with **Commit staged**, without another confirmation. Keep the message field at a fixed height with scrolling, retain drafts per repository, and preserve messages on failure.

### Documentation

- Shorten the README to an app overview, screenshots, installation, and build commands. Refresh all thirteen demo screenshots using fictional fixture data only.

## [0.0.14] - 2026-10-17

### Added

- **Git** workspace immediately after Kanban, with repositories from active/recent sessions, a native **Open Repository** folder picker, and a remembered repository selection.
- **Changes** with separate Staged, Unstaged, and Untracked folder trees, whole-file stage/unstage and group actions, line-numbered diffs, and commits of the staged index. Failed commits preserve the message. Support worktrees, initial commits, detached HEAD, renames, deletions, binary files, and bounded previews.
- Paginated **History** with authors, dates, hashes, branch/tag labels, commit files, and diffs. Merge commits compare with their first parent.
- One searchable branch popover with local/remote groups, author, commit age, and last message. Select to switch immediately, or type a new name and press Enter to create at HEAD; arrow keys, Escape, and outside-click dismissal are supported.
- **Fetch**, fast-forward-only **Pull**, and **Push / Publish** through system Git and existing authentication. Use the configured remote automatically. Run directly without confirmation windows or success notifications; refresh silently and keep errors visible.
- Resizable right-hand Git panel: drag its divider or use Left/Right keys, remember the width across views, and stack panels in small windows.
- All five session details tabs as saved defaults in **Settings → Appearance → Default views**: **User**, **Agents T**, **Agent**, **Models**, and **Kanban**. Apply changes to open and newly selected details; Agents T remains the fallback.

### Changed

- Icon-only header controls with OpenCode/Codex logos, accessible names, and shortcut tooltips. Order primary controls as **Kanban → Git → Office → Usage → Statistics → Settings**; retain update/help utilities and the update-available indicator.
- Navigation shortcuts follow the tab order: **Control+1** Kanban, **Control+2** Git, **Control+3** Office, **Control+4** Usage, **Control+5** Statistics. Settings remains **Command+,**; Git is also a startup-screen choice.
- Terminal new-tab, position, expand/restore, hide, and session-tab close controls highlight on hover, with larger close hit areas and descriptive tooltips.
- Successful local Git actions show a compact toast for 2.5 seconds without a close button or shifting the workspace. Commits retain confirmation; branch/HEAD guards reject stale operations. Git subprocesses have output/time limits, literal file-path handling, and credential-redacted errors.

### Documentation

- Document Git workflows, shortcuts, toolbar controls, terminal feedback, default details tabs, and installation for 0.0.14. Refresh all twelve demo screenshots using fictional fixture data only, including Git Changes, branch selection, and History.
- Add Git integration and browser regressions for repository actions, branch selection, errors, diff rendering, resizing, keyboard controls, and small layouts; extend preference and toolbar checks.

## [0.0.13] - 2026-10-16

### Changed

- Open Settings as a dark panel over the right side of the main window, with custom tabs, buttons, switches, and app colors. Close with Escape, the close button, or the dimmed background. Preserve all existing preferences.
- Format **What's New** Markdown with headings, nested and numbered lists, emphasis, code, quotes, and clickable web links.

### Added

- **Settings → Updates** and **About**, with version and architecture, local engine status, active terminal count, app data/log shortcuts, credential-free diagnostics copying, and a short author profile linking to klipbn and the source code. Add a live terminal font preview, terminal defaults reset, scale presets, and a terminal shortcut reference.
- Live update download progress with downloaded/total bytes and percentage when available, followed by a separate SHA256 verification stage. Reopening Updates preserves the active download.
- Four-step installation guidance after downloading, **Show ZIP in Finder**, and an explicit reminder that downloading the archive does not install it. Keep **Quit and Show Update** and the existing active-session exit confirmation.

### Fixed

- Select terminal position, startup screen, default details tab, and interface scale presets by clicking anywhere inside their settings buttons, including the space around the text.

### Documentation

- Refresh all nine demo screenshots for 0.0.13 using fictional fixture data only.

## [0.0.12] - 2026-10-16

### Added

- Click the current Git branch in session details to open it on GitHub or GitLab. Links use the branch's tracking remote, or origin, and support SSH remotes and worktrees. A branch without a remote remains plain text.
- Recognizable Codex and OpenCode icons beside harness names on session cards and in details.

### Changed

- New embedded Codex tabs identify their current chat automatically, including after `/new` and `/resume`. Remove the manual chat selector; ambiguous or unavailable IDs remain unlinked instead of selecting a guessed session.
- Simplify session details: remove **iTerm2** and **All**, and order tabs as **User → Agents T → Agent → Models → Kanban**. **Agents T** remains the default; a saved **All** preference now falls back to it.
- Explain the Kanban tab with **Status history and time spent in each state.**

### Fixed

- Switching terminal tabs updates the right-hand session details as well as the card highlight. Tabs without a confirmed session keep the current details open.
- Read the current Git branch on each refresh, removing the previous ten-second delay after a checkout. Resolve relative worktree paths and keep detached HEAD from displaying a parent repository's branch.

### Compatibility

- On Codex 0.163, the per-launch terminal-title setting uses an embedded backend rather than automatically reusing the shared daemon. Existing daemon sessions keep running, and configuration and chat history stay shared. Existing or external terminals without the title signal still require confirmed process evidence.

### Documentation

- Refresh all nine demo screenshots for 0.0.12 using fictional fixture data only.

## [0.0.11] - 2026-10-16

### Added

- Show the new release's GitHub description in **What's New** before **Download Update**, both after a manual check and when opening the background update indicator. Long notes scroll with the action buttons always visible. Releases with missing or blank descriptions show a placeholder.

## [0.0.10] - 2026-10-16

### Added

- Check for updates silently at launch and once an hour. Highlight the Updates button with an amber dot and **Update available** when a newer compatible stable release is found; show its version on hover. Preserve the last known indicator during network failures and the ready download while checking in the background.

### Documentation

- Refresh all nine demo screenshots for 0.0.10 using only fictional fixture data.

## [0.0.9] - 2026-10-16

### Added

- **Updates** beside Settings and **KlipRun → Check for Updates…** check the latest stable GitHub release, download a ZIP matching the app's architecture, and verify its SHA256 checksum. **Quit and Show Update** reveals the verified ZIP in Finder only after KlipRun exits; unzip it and replace the app in Applications while KlipRun is closed. Cancelling the active-terminal exit confirmation keeps the download ready.

### Changed

- Wrap toolbar controls in narrow layouts and use a compact update icon when space is limited.

### Documentation

- Refresh all nine demo screenshots for 0.0.9 using only fictional fixture data.

## [0.0.8] - 2026-10-16

### Added

- **Current chat** selector on unresolved Codex terminal cards: explicitly choose or clear the chat open in a terminal. Choices last while that process runs; conflicting exact process evidence takes precedence.

### Fixed

- Preserve Codex cards and their status history when a process scan temporarily fails; remove them after a successful scan confirms the terminals exited.
- Show one card per live Codex terminal, keeping previous daemon-loaded chats off the board. Exclude unlinked cards from session statistics and unread counts.
- Keep terminal cards visible with an unknown status while session metadata is unavailable.

### Documentation

- Refresh all nine demo screenshots for 0.0.8 using only fictional fixture data.

## [0.0.7] - 2026-10-16

### Added

- Timestamp each **Agents T** reply: relative age for the first 12 hours, then exact local date and time; hover over any age to see its exact time.
- Show the terminal’s full launch folder path when hovering over its tab.
- Drag terminal tabs by their title or background to reorder them; keep the close button separate and numbered keyboard shortcuts in the new order.
- Reorder top-level Kanban cards within each status column by dragging anywhere on the card, with a full-card drag preview, or using Up/Down keys. Save each column's order across app launches.
- **Link to Selected Session** in the terminal tab context menu for Codex daemon clients that do not expose an exact process-to-session link.

### Fixed

- Keep MR badges and metadata icons within narrow session cards: wrap rows, truncate long MR labels, and avoid double indentation of child cards.
- Preserve explicit resumed or user-linked session identities when terminal process descriptors are unavailable. Prefer conflicting exact process evidence and leave multiple observed sessions unresolved.

### Documentation

- Refresh all nine demo screenshots for 0.0.7 using only fictional fixture data.

## [0.0.6] - 2026-10-15

### Added

- Per-session **Critical**, **Medium**, and **Low** priorities, selected through a small flag beside the Kanban title. Priorities are saved in macOS preferences and restored across app launches.

### Changed

- Compact Usage provider rows with larger names, remaining-quota status dots, and white limit/reset labels. Remove the KPI overview and plan/status subtitles; expand reset schedules and provider information on demand.
- Keep Usage row sizes stable when opening the terminal dock; scroll the page when vertical room is limited.
- Use pure white text for terminal tabs, session and model names, toolbar buttons, and the session-details close control. Center **New OpenCode**, **New Codex**, and **Terminal** relative to the window, with a separate centered row in narrower layouts.
- Enlarge the coworker notification close icon to **16 pt** and its click target to **36 × 36 pt**.

### Fixed

- Restore the Codex context bar for long journals when the model event is outside the bounded tail, using the same session’s persisted model without attributing historical spend to it.

### Documentation

- Refresh all nine screenshots from the 0.0.6 UI using fictional fixture data, including sample priority flags and the current Usage layout. Add a reusable capture callback and update screenshot provenance.

## [0.0.5] - 2026-10-15

### Added

- Default **Agents T** session-details tab before **All**, showing only assistant text with Markdown formatting, including tables and code blocks. Details tabs wrap in narrow panels.
- System sound selection and preview in Notifications, with a saved **None** option for silence.
- Unified Settings window, available from the toolbar and **⌘,**, with Terminal, Appearance, and Notifications sections. Saves independent wheel/smooth scrolling speeds, terminal font size, interface scale, terminal placement, startup screen, default details tab, reduced Office animations, and notification event switches.

### Changed

- Default mouse-wheel scrolling to **5×**, with a configurable **1–10×** range and independent **1×** smooth scrolling. Apply changes immediately to open terminals.
- Keep interface zoom independent of terminal font size.

### Fixed

- Honor wheel speed when the terminal application requests mouse reporting, instead of reducing every wheel event to a single report. Retain bounded bursts and input rate limits.

### Documentation

- Refresh all nine demo screenshots for 0.0.4, show supported Usage providers, and include a fixture-only preview server.

## [0.0.4] - 2026-10-15

### Added

- Compact subscription-limit bars and remaining percentages in the bottom status bar, with separate available windows, reset details on hover, and a shortcut to Usage. Shows up to six connected providers and wraps in narrow windows.
- Shared quota loading for the status bar and Usage page, refreshing every minute across views without duplicate requests.

## [0.0.3] - 2026-10-15

### Added

- Terminal toolbar button to dock the panel on the left or bottom, with a draggable divider and independently remembered width and height. Moving the panel preserves the terminal and web view.
- Expanded Statistics with Daily/Weekly token heatmaps, token-type switching, token composition and cache ratio, peak-day and leading-model/project highlights, drill-down with return to the previous range, section navigation, and a 90-day period.
- Daily statistics CSV export through a native macOS save dialog, including exact token components and data-quality flags. Statistics now opens on 30 days and ranks tasks by tokens, with model calls and tokens per call shown in the table.
- Kanban navigation button next to Statistics and active-terminal highlighting for Office coworkers.
- Usage tab next to Office with Control+4, remaining subscription limits for OpenAI via OpenCode and Codex, Z.ai, and Kimi, provider availability, low-balance indicators, and upcoming resets.
- Read-only provider quota requests using existing local agent sign-ins, independent loading, automatic refresh, and explicitly marked cached balances when a provider is unavailable.

### Fixed

- Keep the terminal panel's new-tab menu in the right-hand control group instead of stretching its plus button into the middle.
- Start divider drags from the visible panel edge after the window is narrowed.

### Documentation

- Document subscription limits, expanded statistics, and left/bottom terminal docking.
- Add Daily/Weekly Statistics and Usage screenshots generated from fictional data.
- Show the Recent Sessions sidebar and session continuation controls in the README with a screenshot generated from fictional data.

## [0.0.2] - 2026-10-15

### Added

- Collapsible Recent Sessions sidebar with session details and continuation in the original Codex or OpenCode terminal and project folder.
- ⌘W closes the selected visible terminal tab using the existing end-session confirmation.

### Fixed

- Close terminal tabs automatically when their agent or shell exits; hide the terminal area when the last tab exits.
- Keep Running cards in arrival order instead of reordering them with every event.
- Preserve the system-rendered Dock icon appearance after launch by using the bundle icon.
- Read historical Codex session details after its terminal has exited.
- Keep terminal launch controls and Kanban columns usable in narrow windows with session details open.

### Documentation

- Add an agent development guide and screenshots generated from fictional session and usage data.

## [0.0.1] - 2026-10-14

First public macOS release.

### Added

- Native SwiftUI app with the original KlipRun Kanban, Office, Statistics, and session details in a WebKit window.
- Embedded OpenCode, Codex, and plain zsh terminals with independent tabs, resizing, full-window mode, and a project-folder picker for new agents.
- Two-way selection between Kanban cards and matching terminal tabs, including notification clicks that open the relevant session.
- Coworker popups with notification settings, draggable position, preview, and pause controls.
- Keyboard shortcuts for navigation, terminal tabs, new agents, zoom, and terminal layout, plus an in-app shortcut guide.
- Bundled local Bun engine with token-protected loopback API and read-only access to existing agent session stores.

### Fixed

- Codex terminal association when its shared daemon owns the session files, provided the match is unambiguous.
- Terminal tab switching and dock resize behavior; improved contrast for dim terminal text.
- Office coworker's raised arm, using the notification sprite's shoulder pivot and waving pose.
- Finder icon refresh for rebuilt `.app` bundles.

### Release notes

- The downloadable app targets Apple Silicon and macOS 13 or newer.
- The app is locally signed but not Apple-notarized; first launch may require **Open Anyway** in macOS Privacy & Security settings.
- Quitting the app ends agents started in its terminal tabs after confirmation.

[0.0.1]: https://github.com/klipbn/kliprun_desktop/releases/tag/v0.0.1
[0.0.2]: https://github.com/klipbn/kliprun_desktop/releases/tag/v0.0.2
[0.0.3]: https://github.com/klipbn/kliprun_desktop/releases/tag/v0.0.3
[0.0.4]: https://github.com/klipbn/kliprun_desktop/releases/tag/v0.0.4
[0.0.5]: https://github.com/klipbn/kliprun_desktop/releases/tag/v0.0.5
[0.0.6]: https://github.com/klipbn/kliprun_desktop/releases/tag/v0.0.6
[0.0.7]: https://github.com/klipbn/kliprun_desktop/releases/tag/v0.0.7
[0.0.8]: https://github.com/klipbn/kliprun_desktop/releases/tag/v0.0.8
[0.0.9]: https://github.com/klipbn/kliprun_desktop/releases/tag/v0.0.9
[0.0.10]: https://github.com/klipbn/kliprun_desktop/releases/tag/v0.0.10
[0.0.11]: https://github.com/klipbn/kliprun_desktop/releases/tag/v0.0.11
[0.0.12]: https://github.com/klipbn/kliprun_desktop/releases/tag/v0.0.12
[0.0.13]: https://github.com/klipbn/kliprun_desktop/releases/tag/v0.0.13
[0.0.14]: https://github.com/klipbn/kliprun_desktop/releases/tag/v0.0.14
[0.0.15]: https://github.com/klipbn/kliprun_desktop/releases/tag/v0.0.15
[0.0.16]: https://github.com/klipbn/kliprun_desktop/releases/tag/v0.0.16
[0.0.17]: https://github.com/klipbn/kliprun_desktop/releases/tag/v0.0.17
[0.0.18]: https://github.com/klipbn/kliprun_desktop/releases/tag/v0.0.18
[0.0.24]: https://github.com/klipbn/kliprun_desktop/releases/tag/v0.0.24
[0.0.25]: https://github.com/klipbn/kliprun_desktop/releases/tag/v0.0.25
[0.0.26]: https://github.com/klipbn/kliprun_desktop/releases/tag/v0.0.26
[0.0.27]: https://github.com/klipbn/kliprun_desktop/releases/tag/v0.0.27
[0.0.28]: https://github.com/klipbn/kliprun_desktop/releases/tag/v0.0.28
[0.0.29]: https://github.com/klipbn/kliprun_desktop/releases/tag/v0.0.29
[0.0.30]: https://github.com/klipbn/kliprun_desktop/releases/tag/v0.0.30
[Unreleased]: https://github.com/klipbn/kliprun_desktop/compare/v1.0.1...main
[1.0.1]: https://github.com/klipbn/kliprun_desktop/compare/v1.0.0...v1.0.1
[0.0.46]: https://github.com/klipbn/kliprun_desktop/releases/tag/v0.0.46
[0.0.31]: https://github.com/klipbn/kliprun_desktop/compare/v0.0.30...v0.0.31
