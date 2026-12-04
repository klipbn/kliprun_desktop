# KlipRun Desktop

A macOS app for running and watching AI coding agents — **OpenCode**, **Codex**, **Claude Code**, and **Antigravity** — in one window.

- **Kanban** — every agent session as a card: running, needs attention, idle.
- **Embedded terminals** — start agents in tabs; click a card to jump to its terminal.
- **Office** — the same sessions as characters in a pixel-art office.
- **Orchestrator** — plan, implement and review tasks in interactive agent sessions.
- **Files** — open a folder with **⌘O** and browse or edit its files. KlipRun remembers the folder across sessions and restarts. **Recent** lists the last 15 folders you opened. Pin the current folder for one-click access. When the pins outgrow the toolbar, open them from **Pinned**.
- **Sessions, Usage, Statistics** — searchable history, provider limits, and token usage. Click the chevron before the version in the bottom status bar to show a separate provider strip aligned to the right, with paired rings for remaining limits and time until reset; hide it to restore compact limits. The expanded state is remembered locally.

In **Files** (Control+5), a Git working tree also has **Changes** and **History**. Opening a subfolder of a working tree opens its repository root. For a plain folder, **Initialize Git repository** runs `git init` in place.

The Usage page puts current plan limits first, followed by a compact token total, Daily / Weekly / Cumulative charts and a 12-month activity calendar. Both visualizations share their agent filter; periods, calendar cells and model/project rankings narrow recorded history without changing provider limits. Sources, Top models and Top projects each have their own card. Token composition and data notes open on demand.

The expanded strip shows 5-hour and weekly limits together. Missing windows keep their row aligned with other providers; monthly limits are omitted from the strip.

Long session titles wrap in the details panel opened from Kanban or Office.

Kanban cards show their assigned Sessions project, or **No project**. Use the eye-off button to hide a card and its helpers from Kanban and Office; **Hidden (N) → Restore** brings them back. Hidden sessions remain in Sessions, and the choice survives restarts.

Use **Search board** to find cards by text such as title, project, agent, model, or Git branch. Search works with the project, agent, and model filters next to **Hidden**. Each list uses values from visible Kanban cards. **No project** appears when the board has unassigned cards. **Clear filters** clears the search and filters and enables card reordering.

Office includes eight environments: Shared loft, Team rooms, Long studio, **Orbital Station**, **Greenhouse**, **Neon Arcade**, **Soviet Factory**, and **Golden Horde**. The new scenes include their own scenery and furniture, from flight consoles and arcade cabinets to metal lathes and steppe yurts. Choose one in the Office toolbar; narrow windows use a drop-down, and the choice survives restarts.

In Sessions, **All sessions** and **No project** show flat lists sorted by last update. Assigned project names appear directly in each session row, including in narrow windows. Under **Projects**, drag a project onto another project to move it to that position, or focus a project and press Option+↑ or Option+↓. Click the pencil beside a project to rename it. KlipRun remembers the order and names, keeps project groups and session assignments in place, and shows the new names on Kanban. Filter sessions by their last update with Today, Last 3 days, Last 7 days, or an inclusive custom date range in local time.

Notifications show a shrinking bar until automatic dismissal. Dragging pauses dismissal and starts a fresh countdown when released; notifications set to stay open have no countdown bar.

## Orchestrator

Open **Orchestrator** with Control+3. Choose **New task**, describe the work, select its folder, and choose Claude Code, Codex, OpenCode 2 or Antigravity for each stage. **Save to To Do** keeps a draft. **Save & Start** opens the first stage in a terminal tab. You can answer questions directly in that tab. The model menu shows the current choice with a checkmark. Search the list or enter a custom ID. Switching agents selects the new agent’s default model. Drag the New task title bar to move the form within KlipRun. Drag its lower-right grip to resize it.

For a straightforward task, Plan drafts one to three steps and an acceptance check from the brief. It can inspect a relevant reference when a specific unknown changes the approach. Data collection and verification belong to Implementation. If you want research during Plan, name the question in the task description.

Plan and Review pause for your approval by default. Open **Files** at a gate to edit the completed stage file, then choose **Approve & continue** or **Return…** with a comment. A reviewer can request another round in the same implementation session. The return limit defaults to three. Use **Hold after this stage** to add a one-time checkpoint.

KlipRun stores handoff files and round diffs in `.kliprun/tasks/<task>/` and adds `.kliprun/` to the repository’s local Git exclude file. Implementation takes a baseline of the current tree, including uncommitted changes. Other tasks in the same repository queue for the writer until Done or Stop. You retain control of commits and publication.

The optional **Supervisor** checks a running Implementation at the interval you choose. Its read-only checks are recorded in `SUPERVISOR.md`. Choose notification or a hold after consecutive alerts. **Send to agent** and **Interrupt and send** let you pass a suggestion to the implementation session.

Claude and Codex report turn completion through CLI hooks. OpenCode and Antigravity report it through the confirmed session’s own execution state. A current stage file is required in both cases. For an OpenCode stage, enter a model as `provider/model` or use the CLI default.

The app needs to be running to open terminal tabs. For unattended stages, configure the commands you want to permit in the agent’s own settings. **Finish stage** handles a missing turn hook. **Resume session** reopens an interrupted stage when its session is available.

## Screenshots

![Kanban](docs/screenshots/kanban.png)

![Embedded terminal, Kanban, and session details](docs/screenshots/desktop-terminal.png)

![Office](docs/screenshots/office.png)

![Sessions](docs/screenshots/sessions.png)

![Orchestrator](docs/screenshots/orchestrator.png)

![Files](docs/screenshots/git-files.png)

![Statistics](docs/screenshots/statistics.png)

[More screenshots](docs/screenshots/README.md). All examples use fictional data.

## Install

Requires an **Apple Silicon Mac with macOS 13 or later**.

1. Download `KlipRun-0.0.48-macos-arm64.zip` from the [latest release](https://github.com/klipbn/kliprun_desktop/releases/latest).
2. Unzip it and move `KlipRun.app` to **Applications**.
3. Open the app. If macOS blocks it, go to **System Settings → Privacy & Security → Open Anyway** (the build is signed locally, not notarized).

Install and sign in to the agents you use separately. Git features need the macOS command line tools (`xcode-select --install`). [OpenCode](https://opencode.ai/) · [Codex CLI](https://github.com/openai/codex) · [Claude Code](https://code.claude.com/docs/en/overview) · [Antigravity](https://antigravity.google/)

Choose **New OpenCode** (⌘⇧O) to start the current `opencode` CLI in a project. With the terminal dock visible, click a Kanban card or its Office character to select that session’s tab, even when several OpenCode tabs share the same folder. Sessions, Usage, and Statistics include both current and legacy history under **OpenCode**.

Choose **New Antigravity** to open the `agy` CLI in a project. Set a model, CLI path, or launch arguments in **Settings → Agents → Antigravity**. Antigravity handles Google sign-in and project trust inside the terminal. KlipRun reads the local conversation index and transcripts to show live cards, searchable history, model breakdowns, and token statistics, and resumes a selected conversation in its original project.

The **Gemini** card in **Usage** and the status bar show the shared 5-hour and weekly plan limits and reset times reported by `agy /usage`. Sign in to Google in Antigravity CLI 1.1.11 or later and enable or reorder the card in **Settings → Usage**.

To update, use **Check for Updates** in the app, or quit KlipRun and replace `KlipRun.app` with the new version. Checking also shows the latest stable release's notes when you're already up to date.

## Build from source

Requires Swift 6 (Xcode or Command Line Tools) and [Bun 1.4+](https://bun.sh/).

The build and test scripts use the SDK for your macOS version. If its SwiftUI needs a compiler plugin that your toolchain lacks, they fall back to the newest installed SDK that works and say so. This happens with Command Line Tools 27.2, whose SDK needs a plugin that only Xcode includes. To choose an SDK yourself, set `KLIPRUN_MACOS_SDK` to its path.

```sh
git clone https://github.com/klipbn/kliprun_desktop.git
cd kliprun_desktop
zsh scripts/build.sh
open dist/KlipRun.app
```

[Changelog](CHANGELOG.md) · [MIT license](LICENSE) · Based on [KlipRun](https://github.com/klipbn/kliprun) and [SwiftTerm](vendor/SwiftTerm/LICENSE).
