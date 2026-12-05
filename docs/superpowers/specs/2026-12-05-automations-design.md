# KlipRun Desktop — Automations Design

Date: 2026-12-05
Status: Approved

## Goal

Add an **Automations** tab next to **Files** in KlipRun Desktop so users can schedule recurring or one-shot agent prompts (morning digests, repo/CI checks, daily changelogs, custom checks) without creating stage files in project folders or forcing a 3-stage Orchestrator pipeline.

## Scope & Decisions

- **Placement:** New top-level tab **Automations** directly to the right of **Files** (`Control+6`; `Usage` becomes `Control+7`, `Statistics` becomes `Control+8`), reflected in both the web navigation bar and the macOS `Navigate` menu.
- **Execution modes:** Per-automation `mode`:
  - `background` (default): runs headlessly via the selected agent CLI, captures Markdown output, optional `sessionId`, and optional Git diff.
  - `terminal`: opens a visible native SwiftTerm tab via the desktop launch channel, sends the prompt, and records completion.
- **Triggers & runtime:** Time schedules (`interval`, `daily`, `weekly`, `once`, `cron`) plus manual **Run now**, running while KlipRun is open. No macOS `launchd` plists in v1.
- **Missed runs:** Per-automation `missedRunPolicy`: `skip` (default) or `catch_up_once` (runs once after wake/restart and advances to the next future slot).
- **Concurrency:** Non-overlapping per automation (skip scheduled fire if already `running`) and capped at 3 concurrent background runs globally.
- **Notifications:** Per-automation `notify`: `alert_or_error` (default), `always`, or `never`. In `alert_or_error` mode, the prompt includes a short marker instruction (`[ALERT]` on the first line when attention is needed) so clean routine checks stay quiet while issues raise a macOS popup notification and highlight in the Inbox.

## Architecture

### 1. Shared contract (`engine/src/shared/automations.ts`)
- Types: `Automation`, `AutomationInput`, `AutomationSchedule`, `AutomationRun`, `AutomationStatus`, `AutomationTrigger`, `AutomationBoard`.
- Schedule helpers: `nextRunAfter(schedule, fromMs)` for `interval`, `daily` (with `weekdaysOnly`), `weekly` (days `0..6`), `once`, and 5-field local `cron` (`min hour dom month dow`); human-readable `describeSchedule(schedule)`; `validateAutomation(input)`.

### 2. Server subsystem (`engine/src/server/automations/`)
- `store.ts`: SQLite database at `~/.kliprun_bun/automations.sqlite3` (`automations` + `runs` tables, WAL mode, `0o600`, retains latest 50 runs per automation).
- `runner.ts`:
  - 15s scheduler loop checking due automations and enforcing per-automation non-overlap and global concurrency (3).
  - Background runner: invokes `claude`, `codex`, `opencode`, or `antigravity` headlessly in `automation.directory` (reusing `workflow/agents.ts` & `orchestrator/launcher.ts` CLI/effort helpers), writes prompt to `~/.kliprun_bun/automations/runs/<runId>/` (never touching project files), snapshots Git tree before/after when inside a repo to capture `gitDiff`, parses `[ALERT]` marker, enforces `timeoutMinutes`, and supports manual `stop`.
  - Terminal runner: queues a visible `AutomationLaunch` (polled by `DesktopStore.swift`) with title `⚡ <Title> · <Model>`, tracks completion via Claude/Codex turn hooks or OpenCode/Antigravity stored turns, and supports **Continue in terminal** on any completed run (resuming `sessionId` when available, or starting with run output context).
  - Notices: produces popup notifications routed to `/automations?run=<runId>`.
- `routes.ts`: `/api/automations` endpoints (CSRF/Origin + JSON checks matching Orchestrator):
  - `GET /` (automations + recent inbox runs + unread count)
  - `GET /status` (desktop polling for terminal launches + notices)
  - `POST /` (create/update automation)
  - `DELETE /:id`
  - `POST /:id/toggle`, `POST /:id/run`
  - `GET /:id/runs`, `POST /runs/:runId/stop`, `POST /runs/:runId/read`, `POST /runs/read-all`, `POST /runs/:runId/continue`
  - `POST /visible/:action` (`claim`, `reject`, `session`)

### 3. Native macOS integration (`app/Sources/KlipRunDesktop/`)
- `KlipRunApp.swift`: Add `Automations` (`Control+6`) to `Navigate` menu; shift `Usage` to `Control+7` and `Statistics` to `Control+8`.
- `DesktopStore.swift`: Poll `/api/automations/status?host=desktop` alongside Orchestrator polling, open visible terminal tabs for `launches`, claim/reject launches, and surface `notices` via existing `PopupNotifications`.

### 4. Web UI (`engine/src/client/src/automations/`)
- Master-detail layout matching KlipRun's dark design tokens and all 6 themes:
  - Left rail: `+ New automation`, `Inbox` (with unread badge), list of automations with schedule summary, next run countdown, status dot, and inline On/Off switch.
  - Right pane: Inbox view (`All` / `Unread` / `Alerts & errors` filters, Markdown preview, optional Git `DiffView`, `Continue in terminal`) or selected automation view (`Run now` / `Stop`, `Edit`, `Delete`, `Runs` tab, `Configuration` tab).
  - `AutomationForm.tsx`: Modal with quick templates (*Morning digest*, *Repo & CI check*, *Daily changelog*, *Custom*), folder picker (`WorkflowPicker`), agent/model/effort selector, mode toggle, visual schedule builder with next-run preview, missed-run policy, notification rule, and timeout.

## Verification

- Unit tests: `engine/src/shared/__tests__/automations.test.ts` (schedule calculation, cron parsing, validation).
- Server tests: `engine/src/server/__tests__/automationsRunner.test.ts` (SQLite persistence, non-overlap, catch-up vs skip, headless fake CLI, `[ALERT]` vs `ok` vs `error` vs `stop`, git diff, visible launch + continue, notices, origin check).
- Client tests: `engine/src/client/src/__tests__/automations.test.tsx` (templates, form validation, inbox filters, run detail, toggle/run actions).
- Swift tests: `zsh scripts/test.sh`.
