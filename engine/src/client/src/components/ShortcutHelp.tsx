import { useRef } from "react";
import { CircleHelp, X } from "lucide-react";

const groups = [
  { title: "Navigate", shortcuts: [
    ["Sessions", "⌃ 1"], ["Kanban board", "⌃ 2"], ["Orchestrator", "⌃ 3"], ["Office", "⌃ 4"], ["Files", "⌃ 5"], ["Automations", "⌃ 6"], ["Usage", "⌃ 7"], ["Statistics", "⌃ 8"],
    ["Find session", "⌘ ⇧ F"], ["Settings", "⌘ ,"],
  ] },
  { title: "Files & editing", shortcuts: [
    ["Open folder", "⌘ O"], ["New project", "⌘ ⇧ N"], ["Save file", "⌘ S"],
    ["Close active item", "⌘ W"], ["Close window", "⌘ ⇧ W"],
    ["Undo / Redo", "⌘ Z / ⌘ ⇧ Z"], ["Find", "⌘ F"], ["Next / previous match", "⌘ G / ⌘ ⇧ G"],
    ["Refresh data", "⌘ ⇧ R"],
  ] },
  { title: "Terminals", shortcuts: [
    ["Choose a new terminal", "⌘ T"], ["Show or hide terminal", "⌘ J"],
    ["Expand or restore terminal", "⌘ ↩"], ["Select terminal tab 1–9", "⌘ 1–9"],
    ["Rename active tab", "⌘ R"],
    ["Next / previous tab", "⌃ Tab / ⌃ ⇧ Tab"],
  ] },
  { title: "Agents", shortcuts: [
    ["New OpenCode", "⌘ ⇧ O"], ["New Codex", "⌘ ⇧ C"], ["New Claude Code", "⌘ ⇧ A"],
  ] },
  { title: "Zoom", shortcuts: [
    ["Zoom in", "⌘ +"], ["Zoom out", "⌘ −"], ["Actual size", "⌘ 0"], ["Full screen", "⌃ ⌘ F"],
  ] },
];

export function ShortcutHelp() {
  const dialog = useRef<HTMLDialogElement>(null);
  return <>
    <button type="button" onClick={() => dialog.current?.showModal()} aria-label="Keyboard shortcuts" title="Keyboard shortcuts"
      className="toolbar-button flex shrink-0 items-center justify-center w-8 h-8 rounded-lg border border-border text-text-primary hover:border-accent/40 hover:bg-white/10 transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
      data-testid="keyboard-shortcuts-button">
      <CircleHelp className="w-4 h-4" />
      <span className="toolbar-label" aria-hidden="true">Shortcuts</span>
    </button>
    <dialog ref={dialog} aria-labelledby="keyboard-shortcuts-title"
      className="w-full max-w-lg max-h-[85vh] rounded-xl border border-border bg-surface p-0 text-text-primary shadow-[var(--shadow-dialog)]">
      <div className="max-h-[85vh] overflow-y-auto p-5">
        <header className="flex items-center justify-between gap-4 mb-4">
          <h2 id="keyboard-shortcuts-title" className="text-base font-semibold text-white">Keyboard shortcuts</h2>
          <button type="button" onClick={() => dialog.current?.close()} aria-label="Close keyboard shortcuts"
            className="p-1.5 rounded-md text-text-secondary transition-colors duration-150 hover:text-text-primary hover:bg-background">
            <X className="w-4 h-4" />
          </button>
        </header>
        <div className="grid gap-5 sm:grid-cols-2">
          {groups.map(group => <section key={group.title}>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-accent">{group.title}</h3>
            <ul className="space-y-2">
              {group.shortcuts.map(([action, keys]) => <li key={action} className="flex items-center justify-between gap-3 text-xs">
                <span className="text-text-secondary min-w-0">{action}</span>
                <kbd className="shrink-0 rounded-md border border-border bg-background px-1.5 py-0.5 font-mono text-[11px] text-text-primary shadow-[0_1px_0_var(--theme-border)]">{keys}</kbd>
              </li>)}
            </ul>
          </section>)}
        </div>
        <p className="mt-5 border-t border-border pt-3 text-[11px] text-text-secondary">⌘ Command · ⌃ Control · ⇧ Shift · ↩ Return · Esc closes this window</p>
      </div>
    </dialog>
  </>;
}
