import { lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Clock, ListTree, ArrowDownToLine, BarChart3, Building2, Columns3, Folder, Gauge, FolderOpen, PanelRightOpen, PanelTopClose, PanelTopOpen, Settings2, SquareTerminal } from "lucide-react";
import type { CardPayload, ColumnKey } from "@shared/types";
import { sessionCards } from "@shared/readTracker";
import { linkedSessionId } from "@shared/sessionLink";
import { availableUpdateVersion, hasDesktopBridge, notifyNativeAction, notifyNativeSelection, notifyNativeResume, observeNativeNavigation, observeNativeTerminalSelection, observeNativeUpdate } from "./nativeBridge";
import { useBoard, useNow } from "./hooks/useBoard";
import { useDesktopPreferences } from "./hooks/useDesktopPreferences";
import { useReadTracker } from "./hooks/useReadTracker";
import { BoardColumn } from "./components/BoardColumn";
import { DetailsPanel } from "./components/DetailsPanel";
import { StatusBar } from "./components/StatusBar";
import { ShortcutHelp } from "./components/ShortcutHelp";
import { HarnessIcon } from "./components/HarnessIcon";
import { useStatsRequest } from "./statistics/useStatsRequest";
import type { SessionCatalogPayload } from "@shared/usage";
import { formatRelativeTimeVerbose } from "@shared/format";
import { useQuotas } from "./quota/useQuotas";
import { StatusQuota } from "./quota/StatusQuota";
import { loadCardPriorities, saveCardPriorities, updateCardPriority, type CardPriority } from "./cardPriorities";
import { loadCardOrder, saveCardOrder, type CardOrder } from "./cardOrder";
import { loadWorkspace, projectFor, saveWorkspace } from "./sessions/model";
import { visibleBoard } from "./cardVisibility";
import { HiddenCards } from "./components/HiddenCards";
import { EMPTY_KANBAN_FILTERS, FILTER_FIELDS, filterKanban, kanbanFacets } from "./kanbanFilters";

import { installWebMenuBridge } from "./webMenu";
import "./styles/toolbar.css";

// Pages without a live clock skip the app's one-second re-render; Office and Usage receive `now` and stay plain.
const Sessions = lazy(() => import("./sessions/Sessions").then(page => ({ default: memo(page.default) })));
const Statistics = lazy(() => import("./statistics/Statistics").then(page => ({ default: memo(page.default) })));
const Office = lazy(() => import("./office/Office"));
const Usage = lazy(() => import("./quota/Usage"));
const Git = lazy(() => import("./git/Git").then(page => ({ default: memo(page.default) })));
const Automations = lazy(() => import("./automations/Automations").then(page => ({ default: memo(page.default) })));
const Orchestrator = lazy(() => import("./orchestrator/Orchestrator").then(page => ({ default: memo(page.default) })));
const Workflow = lazy(() => import("./workflow/Workflow").then(page => ({ default: memo(page.default) })));
const MemoBoardColumn = memo(BoardColumn);
const resumeInTerminal = (id: string) => notifyNativeResume(id);
const HEADER_BUTTON = "toolbar-button flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition-all duration-150 hover:border-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60";
const FILTER_LABELS = { project: "All projects", agent: "All agents", model: "All models" };
const FILTER_CONTROL = "min-w-0 rounded-md border border-border bg-surface px-2.5 py-1.5 text-xs text-text-secondary transition-colors duration-150 hover:border-accent/50 hover:text-text-primary focus-visible:outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/30";

function currentPage() {
  return window.location.pathname === "/orchestrator" ? "orchestrator" : window.location.pathname === "/automations" ? "automations" : window.location.pathname === "/workflow" ? "workflow" : window.location.pathname === "/sessions" ? "sessions" : window.location.pathname === "/git" ? "git" : window.location.pathname === "/stats" ? "stats" : window.location.pathname === "/office" ? "office" : window.location.pathname === "/usage" ? "usage" : "board";
}

function ConnectionIndicator(state: "connecting" | "live" | "polling", error: string | null) {
  let dot = "bg-warning animate-pulse";
  let text = "Connecting…";
  if (error && state !== "live") {
    dot = "bg-error";
    text = "Offline";
  } else if (state === "live") {
    dot = "bg-success animate-live-dot";
    text = "Connected";
  } else if (state === "polling") {
    dot = "bg-success";
    text = "Connected (polling)";
  }
  return (
    <div className="flex items-center gap-1.5 text-xs text-text-secondary" data-testid="connection">
      <span className={`inline-block w-2 h-2 rounded-full ${dot}`} aria-hidden="true" />
      {text}
    </div>
  );
}

export default function App() {
  const preferences = useDesktopPreferences();
  const { board, connection, error } = useBoard();
  const desktop = hasDesktopBridge();
  const [updateVersion, setUpdateVersion] = useState(availableUpdateVersion);
  const [catalogRefresh, setCatalogRefresh] = useState(0);
  const recent = useStatsRequest<SessionCatalogPayload>("/api/session-catalog", catalogRefresh);
  const now = useNow();
  const quotaState = useQuotas(preferences.usageProviders);
  const { isRead, counts, markRead } = useReadTracker(board);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [boardDetailsHidden, setBoardDetailsHidden] = useState(false);
  const [priorities, setPriorities] = useState(loadCardPriorities);
  const [cardOrder, setCardOrder] = useState(loadCardOrder);
  const [workspace, setWorkspace] = useState(loadWorkspace);
  const [visibilityError, setVisibilityError] = useState<string | null>(null);
  const shownBoard = useMemo(() => board ? visibleBoard(board, workspace.hiddenSessions ?? []) : null, [board, workspace.hiddenSessions]);
  const [boardFilters, setBoardFilters] = useState(EMPTY_KANBAN_FILTERS);
  const [boardSearch, setBoardSearch] = useState("");
  const { options: filterOptions, projectNames, values: filterValues } = useMemo(() => kanbanFacets(shownBoard, workspace), [shownBoard, workspace]);
  const activeFilters = useMemo(() => {
    const next = { ...boardFilters };
    for (const field of FILTER_FIELDS) if (!filterOptions[field].has(next[field])) next[field] = "";
    return FILTER_FIELDS.every(field => next[field] === boardFilters[field]) ? boardFilters : next;
  }, [boardFilters, filterOptions]);
  useEffect(() => {
    if (activeFilters !== boardFilters) setBoardFilters(activeFilters);
  }, [activeFilters, boardFilters]);
  const filtering = Boolean(boardSearch.trim()) || FILTER_FIELDS.some(field => activeFilters[field]);
  const kanban = useMemo(() => shownBoard ? filterKanban(shownBoard, filterValues, activeFilters, boardSearch) : null, [shownBoard, filterValues, activeFilters, boardSearch]);
  const [activeTerminalId, setActiveTerminalId] = useState<string | null>(null);
  const [linkedId, setLinkedId] = useState(() => linkedSessionId(window.location.search));
  const [page, setPage] = useState(currentPage);
  const [sessionMenuRequest, setSessionMenuRequest] = useState<"new-project" | "find" | null>(null);
  const showStatistics = page === "stats";
  // The Kanban stays mounted while another page is open; freeze its clock there so hidden cards do not re-render every second.
  const boardClock = page === "board" ? now : page;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const boardNow = useMemo(() => now, [boardClock]);
  const statisticsSearch = useRef(showStatistics ? window.location.search : "");
  const gitDirectories = useMemo(() => [...new Set([
    ...(board ? sessionCards(Object.values(board.columns).flatMap(column => column.cards)).map(card => card.directory) : []),
    ...(recent.data?.sessions.map(session => session.directory) ?? []),
  ])].filter(Boolean), [board, recent.data]);
  const catalogCards = useMemo(() => new Map(board ? sessionCards(Object.values(board.columns).flatMap(column => column.cards)).map(card => [card.session_id, card]) : []), [board]);
  const catalogSessions = useMemo(() => {
    const rows = new Map((recent.data?.sessions ?? []).map(session => [session.id, session]));
    for (const card of catalogCards.values()) if (!card.parent_id && !rows.has(card.session_id)) rows.set(card.session_id, {
      id: card.session_id, source: card.source, parent_id: null, title: card.title, directory: card.directory,
      created_at: card.last_event_at, updated_at: card.last_event_at, running_ms: null, top_model: null, top_model_ms: null,
    });
    return [...rows.values()];
  }, [recent.data, catalogCards]);
  const activeSessionIds = useMemo(() => new Set(board ? sessionCards([
    ...board.columns.attention.cards,
    ...board.columns.running.cards,
    ...board.columns.idle.cards,
  ]).map((card) => card.session_id) : []), [board]);

  useEffect(() => {
    return observeNativeTerminalSelection(id => {
      setActiveTerminalId(id);
      if (id) setSelectedId(id);
    });
  }, []);
  useEffect(() => observeNativeUpdate(setUpdateVersion), []);
  useEffect(() => saveCardPriorities(priorities), [priorities]);
  useEffect(() => saveCardOrder(cardOrder), [cardOrder]);
  useEffect(() => {
    const navigate = () => {
      setPage(currentPage());
      setLinkedId(linkedSessionId(window.location.search));
    };
    window.addEventListener("popstate", navigate);
    return () => window.removeEventListener("popstate", navigate);
  }, []);
  useEffect(() => {
    if (!board || !linkedId) return;
    const card = findCard(board, linkedId);
    if (card) markRead(card);
    setSelectedId(linkedId);
    setLinkedId(null);
  }, [board, linkedId, markRead]);
  const openStatistics = useCallback(() => {
    window.history.pushState(null, "", `/stats${statisticsSearch.current}`);
    setPage("stats");
  }, []);
  const backToBoard = useCallback(() => {
    if (window.location.pathname === "/stats") statisticsSearch.current = window.location.search;
    window.history.pushState(null, "", "/");
    setPage("board");
  }, []);
  const openSessions = useCallback(() => {
    if (window.location.pathname === "/stats") statisticsSearch.current = window.location.search;
    window.history.pushState(null, "", "/sessions"); setPage("sessions");
  }, []);
  const openOffice = useCallback(() => {
    if (window.location.pathname === "/stats") statisticsSearch.current = window.location.search;
    window.history.pushState(null, "", "/office");
    setPage("office");
  }, []);
  const openUsage = useCallback(() => {
    if (window.location.pathname === "/stats") statisticsSearch.current = window.location.search;
    window.history.pushState(null, "", "/usage");
    setPage("usage");
  }, []);
  const openGit = useCallback(() => {
    if (window.location.pathname === "/stats") statisticsSearch.current = window.location.search;
    window.history.pushState(null, "", "/git");
    setPage("git");
  }, []);
  const openAutomations = useCallback((path = "/automations") => {
    if (window.location.pathname === "/stats") statisticsSearch.current = window.location.search;
    window.history.pushState(null, "", path);
    setPage("automations");
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, []);
  const openOrchestrator = useCallback((path = "/orchestrator") => {
    if (window.location.pathname === "/stats") statisticsSearch.current = window.location.search;
    window.history.pushState(null, "", path); setPage("orchestrator");
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, []);
  const openWorkflow = useCallback(() => {
    if (window.location.pathname === "/stats") statisticsSearch.current = window.location.search;
    window.history.pushState(null, "", "/workflow"); setPage("workflow");
  }, []);
  useEffect(() => observeNativeNavigation(path => {
    if (path === "/sessions") openSessions();
    else if (path === "/") backToBoard();
    else if (path === "/stats") openStatistics();
    else if (path === "/office") openOffice();
    else if (path === "/usage") openUsage();
    else if (path === "/git") openGit();
    else if (path.split("?")[0] === "/automations") openAutomations(path);
    else if (path.split("?")[0] === "/orchestrator") openOrchestrator(path);
    else if (path === "/workflow") openWorkflow();
  }), [backToBoard, openStatistics, openOffice, openUsage, openGit, openAutomations, openSessions, openWorkflow, openOrchestrator]);
  useEffect(() => {
    const navigate = (event: KeyboardEvent) => {
      if (!event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || document.querySelector("dialog[open]")) return;
      const action = [openSessions, backToBoard, openOrchestrator, openOffice, openGit, openAutomations, openUsage, openStatistics][Number(event.key) - 1];
      if (action) { event.preventDefault(); action(); }
    };
    window.addEventListener("keydown", navigate);
    return () => window.removeEventListener("keydown", navigate);
  }, [openSessions, backToBoard, openOrchestrator, openOffice, openGit, openAutomations, openUsage, openStatistics]);
  const menuActions = useRef({ newProject: () => {}, findSession: () => {}, refresh: () => {} });
  menuActions.current = {
    newProject: () => { openSessions(); setSessionMenuRequest("new-project"); },
    findSession: () => { openSessions(); setSessionMenuRequest("find"); },
    refresh: () => {
      window.dispatchEvent(new Event("kliprun:board-refresh"));
      window.dispatchEvent(new Event("kliprun:data-refresh"));
      if (page === "usage") quotaState.onRefresh();
    },
  };
  useEffect(() => installWebMenuBridge({ newProject: () => menuActions.current.newProject(), findSession: () => menuActions.current.findSession(), refresh: () => menuActions.current.refresh() }), []);
  const rememberStatisticsSearch = useCallback((search: string) => {
    statisticsSearch.current = search;
  }, []);
  const openBoardSession = useCallback((id: string) => {
    if (!activeSessionIds.has(id)) return;
    const card = board ? findCard(board, id) : null;
    if (card) markRead(card);
    notifyNativeSelection(id);
    setSelectedId(id);
    backToBoard();
  }, [activeSessionIds, backToBoard, board, markRead]);

  const select = useCallback(
    (id: string) => {
      // A new idle completion needs marking even when its details are already selected.
      const card = board ? findCard(board, id) : null;
      if (card?.terminal?.session_id === null) return;
      if (card?.column === "idle") markRead(card);
      notifyNativeSelection(id);
      setSelectedId(id);
    },
    [board, markRead],
  );

  const changePriority = useCallback((id: string, priority: CardPriority | null) => {
    setPriorities(current => updateCardPriority(current, id, priority));
  }, []);

  const changeCardOrder = useCallback((column: ColumnKey, ids: string[]) => {
    setCardOrder((current: CardOrder) => ({ ...current, [column]: ids }));
  }, []);

  const closeDetails = useCallback(() => {
    setSelectedId(null);
    setBoardDetailsHidden(false);
    notifyNativeSelection(null);
  }, []);
  const hideDetails = useCallback(() => setBoardDetailsHidden(true), []);
  const finishMenuRequest = useCallback(() => setSessionMenuRequest(null), []);
  const retryCatalog = useCallback(() => setCatalogRefresh(value => value + 1), []);
  const openOrchestratorSession = useCallback((id: string) => { openSessions(); select(id); }, [openSessions, select]);

  const changeVisibility = useCallback((id: string, hide: boolean) => {
    const hiddenSessions = hide ? [...new Set([...(workspace.hiddenSessions ?? []), id])] : (workspace.hiddenSessions ?? []).filter(hidden => hidden !== id);
    const next = { ...workspace, hiddenSessions };
    try {
      saveWorkspace(next); setWorkspace(next); setVisibilityError(null);
      if (hide && selectedId && board && findCard(board, selectedId) && !findCard(visibleBoard(board, hiddenSessions), selectedId)) closeDetails();
    } catch (err) { setVisibilityError(err instanceof Error ? err.message : "Unable to save hidden cards."); }
  }, [workspace, selectedId, board, closeDetails]);
  const hideCard = useCallback((id: string) => changeVisibility(id, true), [changeVisibility]);
  const hiddenCards = (workspace.hiddenSessions ?? []).map(id => {
    const card = catalogCards.get(id);
    const session = catalogSessions.find(session => session.id === id);
    return { id, title: card?.title || session?.title || id,
      project: projectFor(workspace, id)?.name ?? (card?.parent_id ? projectFor(workspace, card.parent_id)?.name : undefined) ?? "No project" };
  });

  const loading = board === null;

  return (
    <div className={`h-screen flex flex-col bg-background text-text-primary ${preferences.reduceMotion ? "reduce-office-motion" : ""}`}>
      <header className={`app-toolbar relative shrink-0 flex flex-wrap items-center gap-3 px-4 py-2.5 border-b border-border bg-surface ${desktop ? "md:grid md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]" : ""} ${desktop && preferences.toolbarExpanded ? "toolbar-expanded" : ""}`}>
        <div className="toolbar-brand flex items-center gap-3 min-w-0">
          <div className="flex items-center gap-2 shrink-0">
            <img src="/kliprun-icon.png" alt="" className="w-6 h-6 rounded-md" />
            <h1 className="font-semibold text-base tracking-tight text-white">KlipRun</h1>
          </div>
          {error && <span className={`text-xs text-error ${desktop ? "hidden 2xl:inline" : ""}`}>{error}</span>}
          {desktop ? <div className="hidden 2xl:flex">{ConnectionIndicator(connection, error)}</div> : ConnectionIndicator(connection, error)}
          {board && (
            <span className={`text-xs text-text-secondary ${desktop ? "hidden 2xl:inline" : ""}`}>
              updated {formatRelativeTimeVerbose(board.generated_at)}
            </span>
          )}
        </div>
        {desktop && <div id="toolbar-agents" className="toolbar-agents order-last w-full flex justify-center items-center gap-1.5 md:order-none md:w-auto" aria-label="Agent terminals">
          <button type="button" onClick={() => notifyNativeAction("new-opencode")} data-testid="new-opencode-button"
            aria-label="New OpenCode" title="New OpenCode (⌘⇧O)" className={`${HEADER_BUTTON} border-border text-text-primary hover:bg-white/10`}>
            <HarnessIcon source="opencode" className="w-4 h-4" />
            <span className="toolbar-label" aria-hidden="true">OpenCode</span>
          </button>
          <button type="button" onClick={() => notifyNativeAction("new-codex")} data-testid="new-codex-button"
            aria-label="New Codex" title="New Codex (⌘⇧C)" className={`${HEADER_BUTTON} border-border text-text-primary hover:bg-white/10`}>
            <HarnessIcon source="codex" className="w-4 h-4" />
            <span className="toolbar-label" aria-hidden="true">Codex</span>
          </button>
          <button type="button" onClick={() => notifyNativeAction("new-claude")} data-testid="new-claude-button"
            aria-label="New Claude Code" title="New Claude Code (⌘⇧A)" className={`${HEADER_BUTTON} border-border text-text-primary hover:bg-white/10`}>
            <HarnessIcon source="claude" className="w-4 h-4" />
            <span className="toolbar-label" aria-hidden="true">Claude Code</span>
          </button>
          <button type="button" onClick={() => notifyNativeAction("new-antigravity")} data-testid="new-antigravity-button"
            aria-label="New Antigravity" title="New Antigravity" className={`${HEADER_BUTTON} border-border text-text-primary hover:bg-white/10`}>
            <HarnessIcon source="antigravity" className="w-4 h-4" />
            <span className="toolbar-label" aria-hidden="true">Antigravity</span>
          </button>
          <button type="button" onClick={() => notifyNativeAction("show-terminal")} data-testid="show-terminal-button"
            aria-label="Terminal" title="Show or hide terminal (⌘J)" className={`${HEADER_BUTTON} border-border text-text-primary hover:bg-white/10`}>
            <SquareTerminal className="w-4 h-4" />
            <span className="toolbar-label" aria-hidden="true">Terminal</span>
          </button>
        </div>}
        <div className={`toolbar-controls ml-auto flex max-w-full flex-wrap items-center justify-end gap-2 ${desktop ? "md:ml-0" : ""}`}>
          <nav id="toolbar-views" className="toolbar-views flex items-center gap-1.5" aria-label="Views">
            <span className="toolbar-workspace-label" aria-hidden="true">Workspace</span>
            {[
              { id: "sessions", label: "Sessions", page: "sessions", icon: Folder, shortcut: 1, onClick: openSessions },
              { id: "kanban", label: "Kanban", page: "board", icon: Columns3, shortcut: 2, onClick: backToBoard },
              { id: "orchestrator", label: "Orchestrator", page: "orchestrator", icon: ListTree, shortcut: 3, onClick: () => openOrchestrator() },
              { id: "office", label: "Office", page: "office", icon: Building2, shortcut: 4, onClick: page === "office" ? backToBoard : openOffice },
              { id: "git", label: "Files", page: "git", icon: FolderOpen, shortcut: 5, onClick: openGit },
              { id: "automations", label: "Automations", page: "automations", icon: Clock, shortcut: 6, onClick: () => openAutomations() },
              { id: "usage", label: "Usage", page: "usage", icon: Gauge, shortcut: 7, onClick: page === "usage" ? backToBoard : openUsage },
              { id: "statistics", label: "Statistics", page: "stats", icon: BarChart3, shortcut: 8, onClick: showStatistics ? backToBoard : openStatistics },
            ].map(item => <button key={item.id} type="button" onClick={item.onClick} aria-label={item.label}
              aria-pressed={page === item.page} data-testid={`${item.id}-button`} title={`${item.label} (Control+${item.shortcut})`}
              className={`${HEADER_BUTTON} text-text-primary hover:bg-white/10 ${page === item.page ? "border-accent/40 bg-accent/10" : "border-border"}`}>
              <item.icon className="w-4 h-4" />
              <span className="toolbar-label" aria-hidden="true">{item.label}</span>
            </button>)}
          </nav>
          {desktop && <div id="toolbar-utilities" className="toolbar-utilities flex items-center gap-1.5 border-l border-border pl-2" aria-label="Utilities">
            <button type="button" onClick={() => notifyNativeAction("check-updates")} data-testid="check-updates-button"
              aria-label={updateVersion ? `Update available: KlipRun ${updateVersion}` : "Check for Updates"}
              title={updateVersion ? `KlipRun ${updateVersion} is available` : "Check for Updates…"}
              className={`relative ${HEADER_BUTTON} ${updateVersion ? "border-warning/60 bg-warning/10 text-warning hover:bg-warning/20" : "border-border text-text-primary hover:bg-white/10"}`}>
              <ArrowDownToLine className="w-4 h-4" />
              <span className="toolbar-label" aria-hidden="true">Updates</span>
              {updateVersion && <span aria-hidden="true" className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-warning" />}
            </button>
            <ShortcutHelp />
            <button type="button" onClick={() => notifyNativeAction("settings")} data-testid="settings-button"
              aria-label="Settings" title="Settings (⌘,)" className={`${HEADER_BUTTON} border-border text-text-primary hover:bg-white/10`}>
              <Settings2 className="w-4 h-4" />
              <span className="toolbar-label" aria-hidden="true">Settings</span>
            </button>
          </div>}
          {desktop && <button type="button" onClick={() => notifyNativeAction("toggle-toolbar-labels")} data-testid="toolbar-labels-button"
            aria-label={preferences.toolbarExpanded ? "Hide labels" : "Show labels"} title={preferences.toolbarExpanded ? "Hide labels" : "Show labels"}
            aria-expanded={preferences.toolbarExpanded} aria-controls="toolbar-agents toolbar-views toolbar-utilities"
            className={`${HEADER_BUTTON} toolbar-toggle border-accent/40 text-accent hover:bg-accent/10`}>
            {preferences.toolbarExpanded ? <PanelTopClose className="w-4 h-4" /> : <PanelTopOpen className="w-4 h-4" />}
          </button>}
        </div>
      </header>

      {page === "sessions" && <main className="flex-1 min-h-0 flex">
        <Suspense fallback={<div className="p-4 text-text-secondary">Loading sessions…</div>}>
          <Sessions workspace={workspace} onWorkspaceChange={setWorkspace} menuRequest={sessionMenuRequest} onMenuRequestHandled={finishMenuRequest} sessions={catalogSessions} cards={catalogCards} pending={recent.pending} error={recent.error} selectedId={selectedId}
            onRetry={retryCatalog}
            onSelect={select}
            onResume={desktop ? resumeInTerminal : undefined} />
        </Suspense>
        {selectedId && <DetailsPanel sessionId={selectedId} onClose={closeDetails} />}
      </main>}

      {page === "orchestrator" && <Suspense fallback={<div className="p-4">Loading tasks…</div>}>
        <Orchestrator directories={gitDirectories} cards={catalogCards} openSession={openOrchestratorSession} />
      </Suspense>}

      {page === "workflow" && <Suspense fallback={<div className="p-4 text-text-secondary">Loading workflows…</div>}>
        <Workflow directories={gitDirectories} onGit={openGit} />
      </Suspense>}

      {page === "git" && <Suspense fallback={<div className="flex-1 flex items-center justify-center text-text-secondary">Loading files…</div>}>
        <Git />
      </Suspense>}

      {page === "automations" && <Suspense fallback={<div className="flex-1 flex items-center justify-center text-text-secondary">Loading automations…</div>}>
        <Automations directories={gitDirectories} />
      </Suspense>}

      {showStatistics && (
        <Suspense fallback={<div className="flex-1 flex items-center justify-center gap-3 text-text-secondary"><Loader2Impl /><span>Loading statistics…</span></div>}>
          <Statistics activeSessionIds={activeSessionIds} onBoard={openBoardSession} onQueryChange={rememberStatisticsSearch} />
        </Suspense>
      )}

      {page === "office" && <main className="office-view flex-1 min-h-0 flex">
        <Suspense fallback={<div className="flex-1 flex items-center justify-center text-text-secondary">Loading office…</div>}>
          <Office board={shownBoard} now={now} isRead={isRead} activeTerminalId={activeTerminalId} selectedId={selectedId} reduceMotion={preferences.reduceMotion} skin={preferences.klopikSkin} onSelect={select} />
        </Suspense>
        {selectedId && <DetailsPanel sessionId={selectedId} onClose={closeDetails} />}
      </main>}

      {page === "usage" && <Suspense fallback={<div className="flex-1 flex items-center justify-center text-text-secondary">Loading usage…</div>}>
        <Usage {...quotaState} now={now} />
      </Suspense>}

      <main className="flex-1 min-h-0 flex" style={page !== "board" ? { display: "none" } : undefined}>
        {loading ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-3 text-text-secondary" data-testid="loading-screen">
            <Loader2Impl />
            <p className="text-sm">Loading sessions…</p>
            {error && <p className="text-xs text-error">{error}</p>}
          </div>
        ) : (
          <>
            <div className="flex-1 min-w-0 min-h-0 flex flex-col">
              <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 px-3 pt-2">
                {visibilityError && <p role="alert" className="text-xs text-error">{visibilityError}</p>}
                <div role="group" aria-label="Kanban filters" className="flex min-w-0 max-w-full flex-wrap items-center justify-end gap-2">
                  <input type="search" aria-label="Search board" placeholder="Search board"
                    className={`${FILTER_CONTROL} w-32 max-w-full placeholder:text-text-secondary`}
                    value={boardSearch} onChange={event => setBoardSearch(event.target.value)} />
                  {FILTER_FIELDS.map(field => <select key={field} aria-label={`Filter by ${field}`}
                    className={`${FILTER_CONTROL} max-w-[180px]`} value={activeFilters[field]} disabled={!filterOptions[field].size}
                    onChange={event => setBoardFilters({ ...activeFilters, [field]: event.target.value })}>
                    <option value="">{FILTER_LABELS[field]}</option>
                    {[...filterOptions[field]].sort(([a, labelA], [b, labelB]) => field === "project" && (a === "none" || b === "none")
                      ? Number(a === "none") - Number(b === "none") : labelA.localeCompare(labelB)).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                  </select>)}
                  {filtering && <button type="button" className={`${FILTER_CONTROL} hover:bg-background hover:text-text-primary`}
                    onClick={() => { setBoardSearch(""); setBoardFilters(EMPTY_KANBAN_FILTERS); }}>Clear filters</button>}
                  <HiddenCards cards={hiddenCards} onRestore={id => changeVisibility(id, false)} />
                </div>
              </div>
              <div className={`flex-1 min-h-0 min-w-0 grid gap-3 p-3 ${selectedId && !boardDetailsHidden ? "grid-cols-1 xl:grid-cols-3" : "grid-cols-1 md:grid-cols-3"}`}>
                {(["attention", "running", "idle"] as ColumnKey[]).map((key) => (
                  <MemoBoardColumn
                    key={key}
                    columnKey={key}
                    order={cardOrder[key]}
                    onOrderChange={filtering ? undefined : changeCardOrder}
                    column={kanban?.columns[key] ?? { title: key, count: 0, cards: [] }}
                    selectedId={selectedId}
                    activeTerminalId={activeTerminalId}
                    now={boardNow}
                    isRead={isRead}
                    priorities={priorities}
                    onPriorityChange={changePriority}
                    onSelect={select}
                    projectNames={projectNames}
                    onHide={hideCard}
                  />
                ))}
              </div>
            </div>
            {page === "board" && selectedId && (boardDetailsHidden ? (
              <button type="button" onClick={() => setBoardDetailsHidden(false)} aria-label="Show details" title="Show details"
                className="z-10 flex w-9 shrink-0 items-center justify-center border-l border-border bg-surface text-text-secondary transition-colors duration-150 hover:bg-background hover:text-text-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-accent">
                <PanelRightOpen className="w-4 h-4" />
              </button>
            ) : (
              <DetailsPanel sessionId={selectedId} onClose={closeDetails} onHide={hideDetails} />
            ))}
          </>
        )}
      </main>

      <StatusBar
        sessionCount={
          board ? board.columns.attention.count + board.columns.running.count + board.columns.idle.count : 0
        }
        projectCount={board?.project_count ?? 0}
        running={counts.running}
        agentsRunning={counts.agents_running}
        subagentsRunning={counts.subagents_running}
        unread={counts.unread}
        agents={board?.agents ?? []}
        cards={[...catalogCards.values()]}
        isRead={isRead}
        onSelect={id => { select(id); if (page !== "board" && page !== "sessions" && page !== "office") backToBoard(); }}
        usage={<StatusQuota {...quotaState} now={now} onOpen={openUsage} />}
      />
    </div>
  );
}

function Loader2Impl() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="28"
      height="28"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      className="text-accent animate-spin"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" pathLength="100" strokeDasharray="75 25" />
    </svg>
  );
}

function findCard(
  board: NonNullable<ReturnType<typeof useBoard>["board"]>,
  sessionId: string,
): CardPayload | null {
  for (const key of ["attention", "running", "idle"] as ColumnKey[]) {
    const found = sessionCards(board.columns[key].cards).find((card) => card.session_id === sessionId);
    if (found) return found;
  }
  return null;
}

export type { CardPayload };
