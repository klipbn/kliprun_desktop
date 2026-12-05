# KlipRun Desktop

A macOS app for running and watching AI coding agents — **OpenCode**, **Codex**, **Claude Code**, and **Antigravity** — in one window.

- **Kanban** — every agent session as a card: running, needs attention, idle.
- **Embedded terminals** — start agents in tabs; click a card to jump to its terminal.
- **Office** — the same sessions as characters in a pixel-art office.
- **Orchestrator** — plan, implement, and review tasks in interactive agent sessions, with an agent, model, and reasoning effort for each stage.
- **Files** — browse and edit folders, review Git diffs, inspect history, and commit.
- **Automations** — schedule recurring or one-shot agent routines in the background or a terminal tab, with an Inbox for Markdown reports, Git diffs, and smart alert notifications.
- **Sessions, Usage, Statistics** — searchable history, provider limits, and token usage.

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

1. Download `KlipRun-1.1.0-macos-arm64.zip` from the [latest release](https://github.com/klipbn/kliprun_desktop/releases/latest).
2. Unzip it and move `KlipRun.app` to **Applications**.
3. Open the app. If macOS blocks it, go to **System Settings → Privacy & Security → Open Anyway** (the build is signed locally, not notarized).

Install and sign in to the agents you use separately: [OpenCode](https://opencode.ai/), [Codex CLI](https://github.com/openai/codex), [Claude Code](https://code.claude.com/docs/en/overview), [Antigravity](https://antigravity.google/). Git features need the macOS command line tools (`xcode-select --install`).

To update, use **Check for Updates** in the app, or quit KlipRun and replace `KlipRun.app` with the new version.

## Build from source

Requires Swift 6 (Xcode or Command Line Tools) and [Bun 1.4+](https://bun.sh/).

```sh
git clone https://github.com/klipbn/kliprun_desktop.git
cd kliprun_desktop
zsh scripts/build.sh
open dist/KlipRun.app
```

[Changelog](CHANGELOG.md) · [MIT license](LICENSE) · Based on [KlipRun](https://github.com/klipbn/kliprun) and [SwiftTerm](vendor/SwiftTerm/LICENSE).
