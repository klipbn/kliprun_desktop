# Demo screenshots

`scripts/workflow-push.test.js` verifies the simplified Commit & Push settings with
a saved request-mode fixture: editable branch, optional message/remote, no MR/PR fields,
and explicit confirmation. It uses the same port 18856 preview, checks 1440×900,
900×650 and 500×660, and cancels before starting. Review images stay in `/private/tmp`.

`scripts/workflow-pickers.test.js` checks task selectors against the fixture-only preview
on port 18856 (`KLIPRUN_PREVIEW_PORT=18856 bun docs/screenshots/preview.ts`). It supplies
fictional model IDs, checks keyboard selection, custom IDs, agent switching, presets,
publication settings and menus at 1440×900, 900×600, 500×500 and 900×320 in dark and light
themes. Review images stay in `/private/tmp`; the test starts no agents and publishes nothing.

The 29 release screenshots were captured from **KlipRun Desktop 0.0.46** on **2026-12-03**, using Graphite. The original palette is named Midnight. Session IDs, titles, project paths, models, priority markers, Git metadata, quotas, and usage totals come only from [`mock-api.json`](mock-api.json). The preview fixes the clock to the fixture’s `board.generated_at` (2026-10-14), supplies a stub desktop bridge, and disables Office motion. No live engine, user session store, credentials, quota API, or agent process is used.

| File | Size | Example shown |
| --- | --- | --- |
| [`orchestrator.png`](orchestrator.png) | 1440 × 900 | Task board with fictional stages, a gate and a queued implementation |
| [`orchestrator-details.png`](orchestrator-details.png) | 1440 × 900 | Plan file at its approval gate |
| [`orchestrator-new-task.png`](orchestrator-new-task.png) | 1440 × 900 | Task setup with the selected Codex model and its searchable menu |
| [`kanban.png`](kanban.png) | 1440 × 900 | Kanban columns, assigned projects, hide controls, nested subagent, and synthetic priority markers |
| [`kanban-details.png`](kanban-details.png) | 1440 × 900 | Selected Implement search API session and the default Agents T details tab |
| [`sessions.png`](sessions.png) | 1440 × 900 | Flat sessions sorted by last update, No project navigation, agent/date filters, and project assignments |
| [`session-groups.png`](session-groups.png) | 1440 × 900 | Aurora with Research (2), Work (1), and Uncategorized (1) |
| [`desktop-terminal.png`](desktop-terminal.png) | 1920 × 1080 | Synthetic terminal on the left, Kanban in the center, and selected session details on the right |
| [`office.png`](office.png) | 1600 × 1200 | Fictional parent/helper team, Shared loft, model labels, and floor-plan controls |
| [`office-orbital.png`](office-orbital.png) | 1600 × 1200 | Orbital Station, Earth observation window and flight consoles |
| [`office-greenhouse.png`](office-greenhouse.png) | 1600 × 1200 | Greenhouse with project rooms, hanging plants and potting benches |
| [`office-arcade.png`](office-arcade.png) | 1600 × 1200 | Neon Arcade, game cabinets and high-score lounge |
| [`office-factory.png`](office-factory.png) | 1600 × 1200 | Soviet Factory with metal lathes, overhead crane and shift briefing |
| [`office-horde.png`](office-horde.png) | 1600 × 1200 | Golden Horde, yurts, maps, carpets and camp cauldron |
| [`statistics.png`](statistics.png) | 1600 × 1600 | Last 30 days, latest sessions, Daily token activity, and composition in UTC |
| [`statistics-weekly.png`](statistics-weekly.png) | 1600 × 1600 | Weekly token activity for the same fictional dataset |
| [`usage.png`](usage.png) | 1600 × 1600 | Compact token total, current plan limits, Daily / Weekly / Cumulative token usage, annual activity calendar, and separate source/model/project cards |
| [`workflow.png`](workflow.png) | 1600 × 1000 | Saved workflow canvas, sidebar timestamps, task settings and review return |
| [`workflow-review.png`](workflow-review.png) | 1600 × 1100 | Fixture rework, readable review verdict and Human review checkpoint |
| [`git-files.png`](git-files.png) | 1440 × 900 | Repository tree on the right, preview/permanent file tabs, muted ignored entries and inline TypeScript Git changes |
| [`git-file-menu.png`](git-file-menu.png) | 1440 × 900 | File context menu with rename, path copying, Finder, default app and ignore actions |
| [`git-markdown.png`](git-markdown.png) | 1440 × 900 | Rendered Markdown with source/preview toggle and per-file editor status |
| [`git-notebook.png`](git-notebook.png) | 1440 × 900 | Jupyter Markdown/code cells with saved tables, text, and an embedded image |
| [`git-changes.png`](git-changes.png) | 1440 × 900 | Fictional changes in List/Path/None mode, staging controls, and a line-numbered diff |
| [`git-repository.png`](git-repository.png) | 1440 × 900 | Searchable repository dropdown with fictional project names and paths |
| [`git-changes-settings.png`](git-changes-settings.png) | 1440 × 900 | Changes settings menu with List/Tree, Path/Name, and three grouping choices |
| [`git-branches.png`](git-branches.png) | 1440 × 900 | Branch popover with fictional commit metadata and a search/create field |
| [`git-history.png`](git-history.png) | 1440 × 900 | Fictional commits, refs, commit files and first-parent diff |
| [`shortcuts.png`](shortcuts.png) | 1600 × 1000 | Current in-app keyboard shortcut dialog |

The fixture API covers `/api/board`, `/api/session/:id`, `/api/recent-sessions`, `/api/stats`, `/api/stats/sessions`, `/api/stats/session/:id`, `/api/stats/office-usage`, and `/api/quota/:provider`. Statistics uses `statistics_dataset`, a fictional 60-day event and observation history, through the production aggregators. The `card_priorities` map supplies only fictional session IDs. The selected details session is `ses_demo_search`, matching the fixture’s `details` payload.

The Files preview also serves fictional HEAD baselines and ignored entries from
`git.file_baselines` and `git.ignored_files`, with lazy `/api/git/files?path=…`
responses. [`../../scripts/git-files-review.test.js`](../../scripts/git-files-review.test.js)
checks gutter and inline word changes, keyboard expansion, undo/redo and saves,
HEAD and clean-file refresh, unsaved draft preservation, safe baseline text,
ignored folders and visibility persistence, and narrow/light/dark
layouts. Saves are intercepted in memory and Git writes are blocked. Review
screenshots go to `/private/tmp`; the committed Files screenshots also show the current review controls and ignored entries.

The fixture Files API now mirrors directory-by-directory browsing, paged lists,
and repository-wide path searches. [`../../scripts/git-lazy-files.test.js`](../../scripts/git-lazy-files.test.js)
checks unopened folders, root/folder/search pages, failed and delayed searches,
tracked exceptions in ignored folders, state restoration, selected search results,
and three window widths. It uses a fresh browser context and in-memory responses
based on the same fictional paths; review screenshots stay in `/private/tmp`.

Usage reads the existing statistics endpoints against that same fixture. [`../../scripts/usage-overview.test.js`](../../scripts/usage-overview.test.js) verifies history periods and linked agent filters, daily/weekly/cumulative charts and annual activity, composition-to-trend controls, model/project drilldowns, six viewport widths and themes, a 420 px pane inside a wide viewport, native dialogs, cancellation and error recovery. Its default fixture preview port is 18841. Provider balances remain separate from local token counts; cached/reset-pending providers and unavailable/empty history are checked without live credentials or session stores. All gallery images were refreshed for 0.0.30, including the Usage page.

`git.text_files["notebooks/activity.ipynb"]` is a fictional notebook with Markdown, Python cells, saved tables, text, and an embedded PNG. [`../../scripts/git-notebook.test.js`](../../scripts/git-notebook.test.js) is a Playwright callback `(page, base = "http://127.0.0.1:18796")` checking its default preview, saved outputs, JSON editing and save, invalid JSON fallback, metadata preservation, inactive HTML scripts and remote images, bounded preview of a synthetic 5 MB HTML output, lazy JSON editor creation, and layouts at 1440, 720, and 500 pixels. Its saves stay in memory.

[`../../scripts/git-file-actions.test.js`](../../scripts/git-file-actions.test.js) checks file and folder context menus, native clipboard/Finder/default-app requests, folder drag and drop, rename, ignore, cancellation and saving of affected drafts, destination conflicts, Collapse all folders in Changes, and menu placement in three window sizes. Filesystem mutations and file saves stay in memory.

The Sessions catalog combines `recent_sessions.sessions` with observed runtime/model durations calculated from `statistics_dataset`; context uses `board`. `capture-all.js` assigns fictional projects and groups using these existing session IDs only. [`../../scripts/session-workspace.test.js`](../../scripts/session-workspace.test.js) checks groups, favorites, bulk moves, drag/drop, undo, persistence, metrics, filtering, Control+1–7, pagination across 212 fictional sessions, failure recovery, and normal/small layouts. The former sidebar tests have been replaced by this workspace coverage. The legacy `/api/recent-sessions` preview remains available for read-only API tests.

[`../../scripts/git-repository-discovery.test.js`](../../scripts/git-repository-discovery.test.js) adds a synthetic long project history to the fixture response and checks discovery against Bun's real HTTP header limit. It verifies bounded request URLs, successful batches, merged roots, and a Git view without an error; it does not read real repositories.

Build the client with `cd engine/src/client && bun run build`, then start `bun docs/screenshots/preview.ts` from the repository root. The fixture-only server binds to `127.0.0.1:18796` (override with `KLIPRUN_PREVIEW_PORT`) and serves the built client without starting a live engine.

[`../../scripts/kanban-visibility.test.js`](../../scripts/kanban-visibility.test.js) checks project rename, cancellation and duplicate validation, project labels inherited by helpers, hide/restore in Kanban and Office, reload persistence and independently hidden helpers at 1440 and 600 pixels in dark and light themes. It uses only `mock-api.json` through the fixture preview on port 18857; review screenshots remain in `/private/tmp`.

[`../../scripts/office-environments.test.js`](../../scripts/office-environments.test.js) checks the five new Office scenes, saved selection, zoom, settings and normal/narrow/short windows using only the fixture preview on port 18858. `office-density.test.js` and `office-exit.test.js` cover all eight environments, including crowded floors and animated departures. Review screenshots stay in `/private/tmp`; the five Office gallery images use the same fixture. Append `?office=orbital`, `greenhouse`, `arcade`, `factory`, or `horde` to the preview's `/office` URL to open a specific scene directly; this parameter exists only in the fixture preview.

[`../../scripts/git-repository-picker.test.js`](../../scripts/git-repository-picker.test.js) checks the searchable Git dropdown, keyboard selection, empty searches, and popup bounds in three window sizes. [`../../scripts/statistics-latest.test.js`](../../scripts/statistics-latest.test.js) checks the latest-session count, ordering, saved selection, detail navigation, small layouts, and empty/error states. These checks and the committed screenshots use the same fictional dataset.

[`capture-all.js`](capture-all.js) is an async Playwright callback taking `(page, outputDirectory = "docs/screenshots", base = "http://127.0.0.1:18796")`. It captures the fifteen current non-Git images, checks the UI version and provider names, and rejects external requests. Invoke it with a directory on the Playwright host, or run from the repository root to use the default directory. [`capture-usage.js`](capture-usage.js) remains available for capturing Usage alone.

`desktop-terminal.png` uses [`terminal-demo.html`](terminal-demo.html), available at `/__demo/terminal-demo.html`, with a synthetic terminal on the left and the fixture-backed client in an iframe on the right. The capture selects **Implement search API** to show its details beside Kanban. The terminal transcript and tabs are static fictional content with white tab labels and the Graphite palette; this composition never launches an agent or captures a real terminal.

The `git` fixture supplies repository roots, status, history, commit files, source text, and diff patches for `/api/git/*`. The preview rejects Git actions and never invokes Git or accesses working repositories. [`capture-git.js`](capture-git.js) captures Changes, its display-settings menu, the branch popover, History, and shortcuts. The `git.status.branches` fixture includes only fictional author, date, and last-commit metadata. [`../../scripts/git-workspace.test.js`](../../scripts/git-workspace.test.js) covers direct commit submission, message-field scrolling, the UI workflow, and normal/small layouts with in-memory responses based on the same fixture; [`../../scripts/git-panel-resize.test.js`](../../scripts/git-panel-resize.test.js) covers panel resizing. [`../../scripts/git-session-follow.test.js`](../../scripts/git-session-follow.test.js) covers session-driven repository selection, sessions without Git, per-repository drafts, nested folders, and switching sessions during a commit. [`../../scripts/git-changes-settings.test.js`](../../scripts/git-changes-settings.test.js) covers display settings, partial staging, saved options, keyboard navigation, and popup placement. These tests use fixture responses without modifying repositories.

[`../../scripts/git-state.test.js`](../../scripts/git-state.test.js) checks Files and Changes state across tab switches, leaving Git, refreshes, reloads, repository switches, and restoration from the native snapshot without browser storage. It covers individually expanded folders, Collapse all folders, filters, open file tabs, active files, selected/closed diffs, and normal/small layouts. Its default preview port is 18816; pass another fixture preview URL as the second argument if needed.

`git.text_files` supplies fictional Python, SQL, Markdown, and TypeScript source for the Files tab. The preview serves `/api/git/files` and reads from `/api/git/file`; save requests are rejected. [`../../scripts/git-files.test.js`](../../scripts/git-files.test.js) is a Playwright callback `(page, fixture)` taking the parsed `mock-api.json`. It intercepts file requests and keeps simulated saves in memory, checking the right-hand project tree and its filter/keyboard controls, preview and permanent tabs, CodeMirror indentation/search/undo across tabs, save/close/cancel, Markdown preview, save conflicts, delayed responses, inactive drafts on repository changes, and normal/small windows.

The toolbar follows **Sessions → Kanban → Orchestrator → Office → Git → Usage → Statistics**, with a separate **Check for Updates → Keyboard shortcuts → Settings** utility group. Shortcuts use Control+1 Sessions, Control+2 Kanban, Control+3 Orchestrator, Control+4 Office, Control+5 Git, Control+6 Usage, and Control+7 Statistics. Capture callbacks made **zero external requests**.

The Office image now shows the Shared loft floor plan with the same fictional sessions. [`../../scripts/office.test.js`](../../scripts/office.test.js) checks all three floor plans, persistent settings, new and removed helpers, observed-state transitions and idle grace, selection, active-terminal highlighting, usage, zoom, and reduced motion in normal and constrained web-view sizes.

[`../../scripts/office-density.test.js`](../../scripts/office-density.test.js) expands the fictional fixture into 45 coworkers and 24 separate project rooms. It checks all three floor plans in five window sizes, including very short windows, for horizontal space use and clipping. Review screenshots stay in `/private/tmp`; they are not the committed demo screenshots.

Office includes an EXIT door in the lower central passage. [`../../scripts/office-exit.test.js`](../../scripts/office-exit.test.js) uses only fixture sessions and deterministic animation frames to check that roots and helpers remain visible while walking, disappear only at the door, cancel departure on reappearance, leave live counts immediately, and respect reduced motion. It also checks resizing during departure and delays the empty-office overlay until the last character has left. Review images are written to `/private/tmp`.

Klopik skin thumbnails in `engine/src/client/public/klopik-skins/` are generated from the live SVG `Mascot` component, with four fictional color/variant examples per set. Run `bun scripts/render-klopik-previews.tsx` from `engine/src/client`, then pass the emitted HTML to [`capture-klopik-skins.js`](capture-klopik-skins.js). This captures six transparent PNG strips; the app build copies them into `Resources/KlopikSkins` for native Appearance settings. [`../../scripts/office-skins.test.js`](../../scripts/office-skins.test.js) verifies six skins across 36 layout/size combinations, live preference changes, matching leaderboard avatars, stable variations, working animation, reduced motion, and restoration of Default artwork. Review screenshots contain only fixture sessions and are saved under `/private/tmp`.

[`../../scripts/git-review-layout.test.js`](../../scripts/git-review-layout.test.js) checks the compact repository toolbar, staging controls before filenames, loaded-commit search, keyboard navigation, automatic first-file diffs, persistent close, and small layouts using fixture data without Git writes.

[`capture-files.js`](capture-files.js) takes `(page, outputDirectory, fixture, base)` and captures Files, its context menu, Markdown, and Jupyter Notebook from `git.text_files` in `mock-api.json`, with all file reads intercepted and no writes. All current images were refreshed for 0.0.30.

The shortcut image includes the native File/Edit/View/Navigate/Terminal commands. `scripts/native-menus.test.js` verifies the real web command bridge using fixture files and in-memory saves, including CodeMirror history, native-menu capability updates, unsaved-state reporting, close/cancel and draft-preserving refresh. Native focus/routing and standard menu shortcuts are checked separately with Swift tests and a disposable menu probe.

The 0.0.27 refresh preserves the README and gallery ordering and includes the redesigned Usage overview with token history and provider capacity. Git workspace persistence is checked separately with the fixture-based state tests; native Agents settings and the terminal switcher are covered by Swift integration tests with disposable defaults and shells. HTML preview and status-popup checks use only fixture data through `scripts/html-preview.test.js` and `scripts/workspace-controls.test.js`; commit/history resizing is covered by `scripts/git-height-resize.test.js`.

The 0.0.27 refresh includes neutral Kanban card outlines, brighter Sessions status dots, Office without the redundant Back to board button, and Git Files with HEAD/current review blocks and muted ignored entries. The toolbar remains compact in the gallery; its persisted expanded variant is covered by `scripts/toolbar-labels.test.js` in normal and small layouts. All captures made zero external requests.

The 0.0.28 refresh retains the gallery order and shows the directory-by-directory
Files tree. Root/folder/search pagination and recovery after a temporary Sessions
startup failure are covered by regression tests; all captures use the fictional
fixture and make zero external requests.

Workflow preview uses only the `workflow` section of `mock-api.json`. Its in-memory
executor simulates one negative review, rework, approval, publication and a human
checkpoint; it never launches an agent or writes Git/hosting state. Run
`check-workflow.js` as a Playwright callback against the fixture preview to check
editing, saved positions, navigation during execution, result handoff, human
acceptance and the 1440×1000 / 620×780 layouts. Review captures belong in
`.playwright-mcp/`; the existing gallery images are unchanged.

`check-workflow-usability.js` checks the saved collapsible/resizable list and task
details, readable review responses, active agents, total time, review/Git presets,
and a 620-pixel window against the same fixture. Native Workflow notifications
use the existing notification preferences and have separate Swift regression tests.

`check-workflow-management.js` creates a second fictional workflow and verifies
that history stays scoped in both directions. It covers sidebar search,
rename/hide/restore, delete/cancel and active-run protection, clock times,
HH:MM:SS totals, Auto layout, Run order and a 620-pixel viewport. It only calls
the fixture preview's in-memory workflow API.

`check-usage-providers.js` verifies selected-only quota checks on startup, manual
refresh and timer ticks, reordering without extra checks, in-flight cancellation,
an empty selection, status-strip order and unchanged token-history/Statistics
filters. It uses only fixture provider responses. Native Usage settings are tested
with disposable UserDefaults and captured at 560×850 and 500×660; review captures
stay outside the committed gallery.

The 0.0.29 refresh updates all 19 existing gallery images and adds `workflow.png` and `workflow-review.png` through `capture-workflow.js`, using the workflow fixture and its in-memory executor. All 21 captures use only fixture data and make no external requests. Provider selection/order and native Settings are verified separately; the Usage gallery retains all five fixture providers.

The 0.0.30 refresh recaptures all 21 gallery images with the same callbacks and fixture, changing only the displayed version. The Claude Code session-linking and journal fixes are engine-side and covered by `engine/src/server/__tests__/claude.test.ts`. All captures made zero external requests.

`check-workflow-navigation.js` checks Control+3/5/6/7 navigation, opening a legacy run from the native bridge, plain-wheel zoom,
canvas drag panning and page-scroll isolation at 1440- and 620-pixel widths using
only the workflow fixture.

The 0.0.31 refresh recaptures all 21 gallery images using only `mock-api.json`,
including the corrected navigation shortcuts. Native terminal themes and controls
are checked separately at normal and small Settings sizes with disposable defaults;
review images remain in `/private/tmp`. All gallery captures made zero external requests.

The 0.0.32 refresh recaptures all 21 gallery images with `capture-all.js`, `capture-git.js`,
`capture-files.js` and `capture-workflow.js`, using only `mock-api.json`; all captures made
zero external requests. `scripts/session-workspace.test.js` now moves sessions through the
folder drop-down and checks that it fits at 1440, 980, 700 and 600 pixels.
`scripts/html-preview.test.js` covers the source shown beside the HTML preview at 1440, 900
and 500 pixels. Five checks that no longer matched the app were updated: Control+5–7
shortcuts in `session-workspace` and `toolbar-preferences`, the Kanban → Office → Git order
in `git-workspace`, lazily loaded folders in `git-notebook`, and the default Files tab in
`git-wrapping`. Visual HTML editing, the memory checks for 40 MB reports and middle-click
closing were verified in Chromium and WebKit against disposable repositories; review images
stay in `/private/tmp`.

The 0.0.33 refresh recaptures all 21 gallery images with the same fixture-only callbacks.
The Kanban screenshot shows the new per-card Question, Urgent, Warning and Blocked markers;
all captures use only `mock-api.json` and make zero external requests. `scripts/priority-menu.test.js`
checks the custom marker menu, selection, clearing and all available options.

The 0.0.34 refresh recaptures all 21 gallery images from the same fictional fixture.
Workflow shows full-width agent/model choices and Commit & Push with manual MR/PR creation.
The capture callbacks made zero external requests; normal/narrow task menus and push settings
were checked separately in Chromium and WebKit. Native settings and notification previews
were verified with disposable preferences; their review images stay in `/private/tmp`.

The 0.0.35 refresh recaptures all 21 gallery images from the same fixture, including
the high-contrast provider text in the lower-right Usage strip. Its labels, statuses,
periods and percentages are checked in all six themes at normal and narrow widths;
terminal Accessibility and text insertion are checked separately with disposable PTYs.

The 0.0.36 refresh recaptures all 21 gallery images from the same fixture with zero
external requests. The toolbar now includes **New OpenCode 2** and Statistics lists
OpenCode 2 in its history heading; `scripts/toolbar-labels.test.js` checks the expanded
and compact toolbar at 1440, 980, 700 and 500 pixels in dark and light themes. Codex
approval states and Control shortcuts on non-Latin layouts are checked separately with
disposable PTYs.

The 0.0.37 refresh recaptures all 21 gallery images from the same fixture with zero
external requests; only the displayed version changes. `capture-all.js` now waits two
animation frames before saving `office.png`, so the floor plan is captured after the
stage aspect from `ResizeObserver` is applied. The OpenCode 2 tab-linking fix is native
and covered by Swift tests with a stand-in CLI.

`scripts/status-usage.test.js` checks paired capacity/reset rings, weekly-only Codex alignment, missing-window placeholders, omitted monthly limits, compact/expanded and persisted state, native preference handoff, six themes and four window widths. All data comes from the fixture-only preview; review images remain in `/private/tmp`.

The Sessions workspace check now verifies flat, newest-first All sessions and No project views, their sidebar counts, removal of favorite controls, assigning/unassigning sessions with Undo, empty results, and pagination/search beyond the first page. Project groups remain covered. It uses only `mock-api.json`; review images stay in `/private/tmp`.

`scripts/session-dates.test.js` checks Sessions date presets, inclusive local-day ranges, invalid dates, combined search/agent filters, project and No project views, pagination reset and hidden selections, and 1440/980/620/500-pixel layouts. It uses only fixture sessions with fictional boundary dates; review images stay in `/private/tmp`.

`scripts/usage-overview.test.js` checks the redesigned Usage against fictional fixture data: daily/weekly/cumulative totals, rolling-year activity, linked source filters, unavailable history, quota independence, inclusive manual dates and URL restoration, model/project/calendar drilldowns, native dialogs, API failure/retry, cancellation of obsolete requests, weekly-only Codex, six themes and six widths. It also asserts that removed task-ranking requests are never sent. Review images stay in `/private/tmp`; the existing release gallery is unchanged.

The 0.0.38 release recaptures all 21 gallery images using the same fictional fixture. Usage shows compact plan cards, linked agent filters, Daily / Weekly / Cumulative token usage and an annual calendar; Sources, Top models and Top projects are separate cards. Sessions shows a flat updated-first list with No project and date presets. Weekly-only Codex, long detail titles and small layouts are verified separately. All capture callbacks made zero external requests.

The 0.0.39 release recaptures all 21 gallery images using only `mock-api.json`, with zero external requests. Sessions now shows assigned project names directly in rows, in a Project column at wide sizes and below the session title in narrow windows. Native notification countdowns and release notes for an up-to-date installation are checked separately with disposable preferences and mocked release metadata; review images remain in `/private/tmp`.

The 0.0.40 release refreshes all 21 existing images and adds five Office scenes, using only `mock-api.json` with zero external requests. Kanban now shows the same fictional project assignments as Sessions. The hide/restore, project rename, saved Office selection, narrow layouts, crowded floors and animated departures are checked separately with the fixture callbacks; review images stay in `/private/tmp`.

The 0.0.41 release refreshes all 26 screenshots using only `mock-api.json`, with zero external requests. Kanban shows the search field and project, agent, and model filters. Sessions shows the project rename controls in the sidebar. Browser checks cover project reordering, filtering and search, and narrow layouts.

The 0.0.42 release refreshes all 26 screenshots from the same fixture with zero external requests. The toolbar includes Antigravity, and Usage shows Gemini's shared 5-hour and weekly limits. Browser checks cover the Antigravity launch action, provider selection, and regular and narrow layouts.

The 0.0.43 release recaptures all 26 screenshots from the same fictional fixture with zero external requests; only the displayed version changes. The Antigravity WAL index and transient-error fixes are engine-side and covered by `engine/src/server/__tests__/antigravity.test.ts`.

The 0.0.44 release recaptures all 26 screenshots from the same fictional fixture with zero external requests; only the displayed version changes. Antigravity transcript indexing, model/token breakdowns, and Kanban context-window resolution are engine-side and covered by `engine/src/server/__tests__/antigravity.test.ts`, `engine/src/server/__tests__/modelLimits.test.ts`, and `engine/src/server/__tests__/usageImport.test.ts`.

The 0.0.45 gallery shows a single OpenCode launch action and source. All 26 images were refreshed from `mock-api.json` with zero external requests.

The Orchestrator images use the `orchestrator` entries in `mock-api.json`. Run the `scripts/orchestrator.test.js` Playwright callback against the fixture preview to check three viewports in Graphite and Daybreak.
