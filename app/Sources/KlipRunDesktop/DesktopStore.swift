import AppKit
import Combine
import Foundation
import KlipRunCore
import WebKit

@MainActor
final class DesktopStore: ObservableObject {
    /// Only the store reads the board; publishing it would re-render every observing view and menu on each poll.
    private(set) var board: DesktopBoard?
    @Published var selectedID: String?
    @Published private(set) var terminalDock = TerminalDockState() {
        didSet { publishTerminalSelection() }
    }
    var selectedTerminalID: Int? { terminalDock.visibleID }
    @Published var terminalExpanded = false
    @Published private(set) var preferences: AppPreferences
    @Published private(set) var agentSettings: [String: AgentSettings]
    var interfaceZoom: InterfaceZoom { InterfaceZoom(percent: preferences.interfaceZoomPercent) }
    @Published var showingSettings = false
    @Published var terminals: [TerminalSession] = []
    @Published private(set) var pinnedTerminalIDs: Set<Int> = []
    @Published var error: String?
    let runtime = EngineRuntime()
    lazy var menu = DesktopMenuController(store: self)
    let updater: AppUpdater
    weak var webView: WKWebView?

    private var links: [String: Int32] = [:]
    private var tracker = NotificationTracker()
    private var workflowTracker = WorkflowNotificationTracker()
    private var pendingWorkflowNotice: WorkflowNotice?
    let notifications: PopupNotifications
    private let defaults: UserDefaults
    private var loop: Task<Void, Never>?
    private var updateSubscription: AnyCancellable?
    private var nextTerminalID = 1
    private var pendingWebSessionID: String?
    private var pendingWebPage: String?
    private var webReady = false
    private var publishedTerminalSessionID: String?
    private var terminalSelectionPublished = false
    private var projectPanel: NSOpenPanel?
    private var resumingSessions = Set<String>()
    private var openCode2SessionIDs = OpenCode2SessionIDs()
    private var workflowTerminals: [String: Int] = [:]
    private var orchestratorTabs: [String: (task: String, terminal: Int)] = [:]
    private var orchestratorMonitor: Any?
    private var handledLaunches = Set<String>()
    private var shownAttention = Set<String>()

    init(defaults: UserDefaults = .standard, updater: AppUpdater = AppUpdater()) {
        self.defaults = defaults
        self.updater = updater
        preferences = AppPreferences(defaults: defaults)
        agentSettings = Dictionary(uniqueKeysWithValues: AgentSettings.sources.map { ($0, AgentSettings(source: $0, defaults: defaults)) })
        notifications = PopupNotifications(defaults: defaults)
        updateSubscription = updater.$availableVersion.sink { [weak self] version in
            self?.webView?.evaluateJavaScript(AppUpdater.webScript(version: version))
        }
    }

    func updatePreferences(_ change: (inout AppPreferences) -> Void) {
        var updated = preferences
        change(&updated)
        updated = updated.validated()
        guard updated != preferences else { return }
        preferences = updated
        updated.save(to: defaults)
        terminals.forEach { $0.applyPreferences(updated) }
        webView?.pageZoom = CGFloat(interfaceZoom.factor)
        if let controller = webView?.configuration.userContentController {
            let current = WKUserScript(source: updated.webScript, injectionTime: .atDocumentStart, forMainFrameOnly: true)
            var found = false
            let scripts = controller.userScripts.map { script in
                guard script.source.hasPrefix("window.kliprunPreferences = ") else { return script }
                found = true
                return current
            }
            controller.removeAllUserScripts()
            scripts.forEach(controller.addUserScript)
            if !found { controller.addUserScript(current) }
        }
        webView?.evaluateJavaScript(updated.webScript)
    }

    func updateAgentSettings(source: String, _ change: (inout AgentSettings) -> Void) {
        guard var settings = agentSettings[source] else { return }
        change(&settings)
        guard settings != agentSettings[source] else { return }
        agentSettings[source] = settings
        settings.save(source: source, to: defaults)
        Task { await runtime.updateAgentSettings(agentSettings) }
    }

    func start() {
        pendingWebPage = preferences.startupPage
        updater.restoreAfterUpdate()
        updater.startBackgroundChecks()
        runtime.start()
        orchestratorMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            MainActor.assumeIsolated {
                if let self, let terminal = self.terminal(for: self.selectedTerminalID),
                   event.window === terminal.view.window, !event.modifierFlags.contains(.command),
                   terminal.view.window?.firstResponder === terminal.view { terminal.orchestratorInput?() }
            }
            return event
        }
        loop = Task { [weak self] in
            while !Task.isCancelled {
                await self?.refresh()
                try? await Task.sleep(for: .seconds(2))
            }
        }
    }

    func stop() {
        loop?.cancel(); loop = nil
        if let orchestratorMonitor { NSEvent.removeMonitor(orchestratorMonitor); self.orchestratorMonitor = nil }
        updater.stopBackgroundChecks()
        terminals.forEach { $0.terminate() }
        runtime.stop()
    }

    private func refresh() async {
        guard let baseURL = runtime.baseURL else { if error != runtime.error { error = runtime.error }; return }
        let api = DesktopAPI(baseURL: baseURL, token: runtime.token)
        await refreshOrchestrator(api)
        await refreshAutomations(api)
        // Workflow notifications must not depend on the visible web view or session-store health.
        if let workflows: WorkflowStatusSnapshot = try? await api.get("api/workflows/status?host=desktop") {
            for notice in workflowTracker.observe(workflows.notices) {
                notifications.show(notice.notification) { [weak self] in self?.openWorkflowNotice(notice) }
            }
            for launch in workflows.launches where handledLaunches.insert(launch.attemptId).inserted {
                await openWorkflowTerminal(launch, api: api)
            }
            // Bring the failed card's terminal forward once so its diagnostics can be reviewed.
            for attemptID in workflows.attention where shownAttention.insert(attemptID).inserted {
                showWorkflowTerminal(attemptID: attemptID, activate: false)
            }
        }
        do {
            let (snapshot, notificationSnapshot) = try await api.board()
            board = snapshot
            if error != nil { error = nil }
            var linkPayload: TerminalLinks = try await api.get("api/terminal-links")
            let parents = terminals.contains(where: \.isRunning) ? await Self.processParents() : [:]
            var reported = false
            for terminal in terminals where terminal.isRunning && terminal.hasCodexSessionTitle {
                let processes = (linkPayload.codex_terminals ?? []).filter {
                    ProcessTree.owns(pid: $0.pid, terminalPID: terminal.pid, parents: parents)
                }
                guard processes.count == 1, let process = processes.first else { continue }
                let prefix = terminal.codexSessionPrefix
                let runState = terminal.codexRunState
                let observation = "\(process.pid):\(process.generation):\(prefix ?? ""):\(runState.map { "\($0.state.rawValue):\($0.kind ?? ""):\($0.since)" } ?? "")"
                guard terminal.reportedCodexObservation != observation else { continue }
                let resolved = try await api.observeCodexSession(process, prefix: prefix, runState: runState)
                // The TUI may switch chats or change state while the request is in flight.
                if resolved && terminal.codexSessionPrefix == prefix && terminal.codexRunState == runState { terminal.reportedCodexObservation = observation }
                reported = true
            }
            if reported { linkPayload = try await api.get("api/terminal-links") }
            links = Dictionary(uniqueKeysWithValues: linkPayload.links.map { ($0.session_id, $0.pid) })
            for terminal in terminals where terminal.isRunning {
                if terminal.hasCodexSessionTitle && terminal.reportedCodexObservation == nil {
                    terminal.updateSessionLink(observed: [])
                    continue
                }
                let observed = Set(linkPayload.links.filter {
                    ProcessTree.owns(pid: $0.pid, terminalPID: terminal.pid, parents: parents)
                }.map(\.session_id))
                terminal.updateSessionLink(observed: observed)
            }
            publishTerminalSelection()
            if let selectedID, let terminalID = ownedTerminals()[selectedID] {
                var dock = terminalDock
                dock.selectCard(terminalID)
                if dock != terminalDock { terminalDock = dock }
            }
            if NSRunningApplication.runningApplications(withBundleIdentifier: "local.kliprun.notifications").isEmpty {
                for event in tracker.observe(notificationSnapshot.cards) {
                    notifications.show(event) { [weak self] in self?.openNotification(event) }
                }
            } else { _ = tracker.observe(notificationSnapshot.cards) }
        } catch {
            let message = error.localizedDescription
            if self.error != message { self.error = message }
            tracker = NotificationTracker()
        }
    }

    func selectWebSession(_ id: String?) {
        selectedID = id
        guard let id else { return }
        switch NotificationRoute.resolve(sessionID: id, owned: ownedTerminals()) {
        case .terminal(_, let terminalID):
            var dock = terminalDock
            dock.selectCard(terminalID)
            terminalDock = dock
        case .activity: break
        }
    }

    func openNotification(_ event: AgentNotification) {
        NSApp.activate(ignoringOtherApps: true)
        NSApp.windows.first(where: { $0.canBecomeKey })?.makeKeyAndOrderFront(nil)
        selectWebSession(event.sessionID)
        if let terminalID = ownedTerminals()[event.sessionID] { selectTerminalTab(terminalID) }
        openInWeb(event.sessionID)
    }

    /// Workflow agents run in visible tabs: the user sees the work and can approve tool permissions there.
    private func openWorkflowTerminal(_ launch: WorkflowLaunch, api: DesktopAPI) async {
        var isDirectory: ObjCBool = false
        guard let agentLaunch = launch.agentLaunch(home: FileManager.default.homeDirectoryForCurrentUser.path, inherited: ProcessInfo.processInfo.environment) else {
            await api.rejectWorkflowLaunch(attemptId: launch.attemptId, reason: "the agent launch request is invalid"); return
        }
        guard FileManager.default.fileExists(atPath: launch.directory, isDirectory: &isDirectory), isDirectory.boolValue else {
            await api.rejectWorkflowLaunch(attemptId: launch.attemptId, reason: "the working folder no longer exists"); return
        }
        guard FileManager.default.fileExists(atPath: launch.promptFile) else {
            await api.rejectWorkflowLaunch(attemptId: launch.attemptId, reason: "the prompt file is missing"); return
        }
        let terminal = TerminalSession(id: nextTerminalID, source: launch.source, directory: launch.directory, launch: agentLaunch,
                                       name: launch.tabName, preferences: preferences,
                                       onExit: { [weak self] id in self?.closeTerminal(id) })
        nextTerminalID += 1
        terminals.append(terminal)
        workflowTerminals[launch.attemptId] = terminal.id
        var dock = terminalDock
        dock.show(terminal.id)
        terminalDock = dock
        // If the engine already gave up on this request, keep the app from running a stray agent.
        if (try? await api.claimWorkflowLaunch(attemptId: launch.attemptId, pid: terminal.pid)) != true {
            workflowTerminals[launch.attemptId] = nil
            terminal.terminate()
        }
    }

    func showWorkflowTerminal(attemptID: String, activate: Bool = true) {
        guard let id = workflowTerminals[attemptID], terminal(for: id) != nil else { return }
        if activate { NSApp.activate(ignoringOtherApps: true) }
        selectTerminalTab(id)
    }

    func openWorkflowNotice(_ notice: WorkflowNotice) {
        NSApp.activate(ignoringOtherApps: true)
        NSApp.windows.first(where: { $0.canBecomeKey })?.makeKeyAndOrderFront(nil)
        guard webReady, let webView else { pendingWorkflowNotice = notice; return }
        showPage("/workflow")
        guard let data = try? JSONEncoder().encode(["workflowId": notice.workflowId, "runId": notice.runId, "nodeId": notice.nodeId ?? ""]),
              let literal = String(data: data, encoding: .utf8) else { return }
        webView.evaluateJavaScript("window.kliprunPendingWorkflow = \(literal); window.dispatchEvent(new CustomEvent('kliprun:workflow', { detail: \(literal) }));")
    }

    func openInWeb(_ id: String) {
        guard webReady, let webView, let literal = try? String(data: JSONEncoder().encode(id), encoding: .utf8) else {
            pendingWebSessionID = id; return
        }
        let script = """
        window.history.pushState(null, '', (['/office', '/sessions'].includes(window.location.pathname) ? window.location.pathname : '/') + '?session=' + encodeURIComponent(\(literal)));
        window.dispatchEvent(new PopStateEvent('popstate'));
        """
        webView.evaluateJavaScript(script)
    }

    func webDidStartLoading() { webReady = false; terminalSelectionPublished = false }
    func webDidFinishLoading() {
        webReady = true
        webView?.evaluateJavaScript(preferences.webScript)
        webView?.evaluateJavaScript(AppUpdater.webScript(version: updater.availableVersion))
        publishTerminalSelection()
        if let pendingWebPage { self.pendingWebPage = nil; showPage(pendingWebPage) }
        if let pendingWebSessionID { self.pendingWebSessionID = nil; openInWeb(pendingWebSessionID) }
        if let pendingWorkflowNotice { self.pendingWorkflowNotice = nil; openWorkflowNotice(pendingWorkflowNotice) }
    }

    func showPage(_ path: String) {
        let linkedTask = path.hasPrefix("/orchestrator?task=") && UUID(uuidString: String(path.dropFirst("/orchestrator?task=".count))) != nil
        let linkedRun = path.hasPrefix("/automations?run=") && UUID(uuidString: String(path.dropFirst("/automations?run=".count))) != nil
        guard linkedTask || linkedRun || ["/sessions", "/", "/git", "/automations", "/stats", "/office", "/usage", "/workflow", "/orchestrator"].contains(path) else { return }
        terminalExpanded = false
        guard webReady, let webView else { pendingWebPage = path; return }
        webView.evaluateJavaScript("window.kliprunPendingNavigation = '\(path)'; window.dispatchEvent(new CustomEvent('kliprun:navigate', { detail: '\(path)' }));")
    }

    private func publishTerminalSelection() {
        guard webReady, let webView else { return }
        let id = terminal(for: selectedTerminalID)?.sessionID
        guard !terminalSelectionPublished || publishedTerminalSessionID != id else { return }
        let literal = id.flatMap { try? String(data: JSONEncoder().encode($0), encoding: .utf8) } ?? "null"
        webView.evaluateJavaScript("window.kliprunTerminalSessionId = \(literal); window.dispatchEvent(new CustomEvent('kliprun:terminal-selection', { detail: \(literal) }));")
        publishedTerminalSessionID = id
        terminalSelectionPublished = true
    }

    func terminal(for id: Int?) -> TerminalSession? { terminals.first { $0.id == id } }
    var activeTerminalCount: Int { max(terminals.filter(\.isRunning).count, attachedTerminalChildCount()) }

    func openRepository() {
        guard projectPanel == nil else { return }
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.prompt = "Open Folder"
        panel.message = "Choose a folder to open in Files."
        projectPanel = panel
        let completion: (NSApplication.ModalResponse) -> Void = { [weak self] response in
            Task { @MainActor in
                guard let self else { return }
                self.projectPanel = nil
                guard response == .OK, let path = panel.url?.path,
                      let literal = try? String(data: JSONEncoder().encode(path), encoding: .utf8) else { return }
                self.showPage("/git")
                try? await self.webView?.evaluateJavaScript("window.kliprunPendingRepository = \(literal); window.dispatchEvent(new CustomEvent('kliprun:repository', { detail: \(literal) }));")
            }
        }
        if let window = NSApp.keyWindow ?? NSApp.mainWindow { panel.beginSheetModal(for: window, completionHandler: completion) }
        else { panel.begin(completionHandler: completion) }
    }

    func launch(source: String) {
        guard projectPanel == nil, AgentSettings.sources.contains(source) else { return }
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true; panel.canChooseFiles = false
        panel.prompt = "Open Project"
        projectPanel = panel
        NSApp.activate(ignoringOtherApps: true)
        let completion: (NSApplication.ModalResponse) -> Void = { [weak self] response in
            Task { @MainActor in
                guard let self else { return }
                self.projectPanel = nil
                guard response == .OK, let directory = panel.url?.path else { return }
                self.startAgent(source: source, directory: directory)
            }
        }
        if let window = NSApp.keyWindow ?? NSApp.mainWindow {
            panel.beginSheetModal(for: window, completionHandler: completion)
        } else {
            panel.begin(completionHandler: completion)
        }
    }

    func newTerminal() {
        let directory = terminal(for: terminalDock.preferredID)?.directory ?? FileManager.default.homeDirectoryForCurrentUser.path
        startTerminal(source: "terminal", directory: directory)
    }

    func chooseNewTerminal() {
        guard projectPanel == nil else { return }
        let alert = NSAlert()
        alert.messageText = "New Terminal"
        alert.informativeText = "Choose what to open."
        let sources = AgentSettings.sources + ["terminal"]
        for source in sources { alert.addButton(withTitle: AgentSettings.name(for: source)) }
        alert.addButton(withTitle: "Cancel")
        NSApp.activate(ignoringOtherApps: true)
        let index = alert.runModal().rawValue - NSApplication.ModalResponse.alertFirstButtonReturn.rawValue
        guard sources.indices.contains(index) else { return }
        if sources[index] == "terminal" { newTerminal() }
        else { launch(source: sources[index]) }
    }

    /// Give each new OpenCode tab the same exact session identity used by its board card.
    func startAgent(source: String, directory: String) {
        let settings = agentSettings[source] ?? AgentSettings()
        var sessionID: String?
        if source == "opencode", let args = settings.parsedArguments {
            let selection = OpenCodeSessionArguments(args)
            sessionID = selection.picksSession ? selection.sessionID : openCode2SessionIDs.next()
        }
        startTerminal(source: source, directory: directory, resumeSessionID: sessionID)
    }

    private func startTerminal(source: String, directory: String, resumeSessionID: String? = nil) {
        let settings = agentSettings[source] ?? AgentSettings()
        if let message = settings.validationMessage {
            let alert = NSAlert()
            alert.messageText = "Check agent settings"
            alert.informativeText = message
            alert.runModal()
            showingSettings = true
            return
        }
        guard let terminal = TerminalSession(id: nextTerminalID, source: source, directory: directory, resumeSessionID: resumeSessionID,
                                              agentSettings: settings, preferences: preferences,
                                              onExit: { [weak self] id in self?.closeTerminal(id) }) else { return }
        nextTerminalID += 1
        terminals.append(terminal)
        selectedID = nil
        var dock = terminalDock
        dock.show(terminal.id)
        terminalDock = dock
    }

    func resumeSession(_ id: String) {
        let source = AgentSettings.sources.first { id.hasPrefix("\($0):") } ?? "opencode"
        guard AgentLaunch.make(source: source, home: "", inherited: [:], sessionID: id) != nil else { return }
        // The current OpenCode service reports migrated sessions under their namespaced board ID.
        let boardID = source == "opencode" && id.hasPrefix("ses_") ? "opencode2:" + id : id
        if let terminal = terminals.first(where: { $0.isRunning && ($0.sessionID == boardID || $0.sessionID == id || ($0.sessionID == nil && $0.resumeSessionID == boardID)) }) {
            selectTerminalTab(terminal.id)
            return
        }
        guard let baseURL = runtime.baseURL, resumingSessions.insert(boardID).inserted else { return }
        Task {
            defer { resumingSessions.remove(boardID) }
            do {
                let detail: ResumeSessionDetail = try await DesktopAPI(baseURL: baseURL, token: runtime.token).get("api/session/\(id)")
                var isDirectory: ObjCBool = false
                guard detail.exists, detail.session_id == id, detail.source == source,
                      detail.directory.hasPrefix("/"),
                      FileManager.default.fileExists(atPath: detail.directory, isDirectory: &isDirectory), isDirectory.boolValue else {
                    throw NSError(domain: "KlipRun", code: 1, userInfo: [NSLocalizedDescriptionKey: "The session or its original project folder is no longer available."])
                }
                startTerminal(source: source, directory: detail.directory, resumeSessionID: boardID)
            } catch {
                let alert = NSAlert()
                alert.messageText = "Could not resume session"
                alert.informativeText = error.localizedDescription
                alert.runModal()
            }
        }
    }

    func closeTerminal(_ id: Int) {
        guard let terminal = terminal(for: id) else { return }
        if terminal.isRunning {
            let alert = NSAlert()
            alert.messageText = "End this agent session?"
            alert.informativeText = "Closing this tab ends its running process."
            alert.addButton(withTitle: "End Session"); alert.addButton(withTitle: "Cancel")
            guard alert.runModal() == .alertFirstButtonReturn else { return }
            terminal.terminate()
        }
        orchestratorTabs = orchestratorTabs.filter { $0.value.terminal != id }
        terminals.removeAll { $0.id == id }
        pinnedTerminalIDs.remove(id)
        var dock = terminalDock
        dock.remove(id, availableIDs: terminals.map(\.id))
        terminalDock = dock
        if terminals.isEmpty { terminalExpanded = false }
    }

    @discardableResult func moveTerminal(_ id: Int, to targetID: Int) -> Bool {
        guard id != targetID, let from = terminals.firstIndex(where: { $0.id == id }),
              let to = terminals.firstIndex(where: { $0.id == targetID }),
              pinnedTerminalIDs.contains(id) == pinnedTerminalIDs.contains(targetID) else { return false }
        let terminal = terminals.remove(at: from)
        terminals.insert(terminal, at: to)
        return true
    }

    func toggleTerminalPin(_ id: Int) {
        guard let index = terminals.firstIndex(where: { $0.id == id }) else { return }
        let terminal = terminals.remove(at: index)
        if pinnedTerminalIDs.contains(id) { pinnedTerminalIDs.remove(id) }
        else { pinnedTerminalIDs.insert(id) }
        let position = terminals.prefix { pinnedTerminalIDs.contains($0.id) }.count
        terminals.insert(terminal, at: position)
    }

    func linkTerminalToSelectedSession(_ id: Int) {
        guard let selectedID, let terminal = terminal(for: id), terminal.isRunning else { return }
        // Explicit user evidence is scoped to this running tab, never guessed from its folder.
        for other in terminals where other.id != id && other.explicitSessionID == selectedID {
            other.explicitSessionID = nil
            if other.sessionID == selectedID { other.sessionID = nil }
        }
        terminal.explicitSessionID = selectedID
        terminal.sessionID = selectedID
        selectWebSession(selectedID)
        publishTerminalSelection()
    }

    func selectTerminalTab(_ id: Int) {
        guard let terminal = terminal(for: id) else { return }
        var dock = terminalDock
        dock.show(id)
        terminalDock = dock
        selectedID = terminal.sessionID
    }

    func selectTerminalTab(number: Int) {
        guard (1...9).contains(number), terminals.count >= number else { return }
        selectTerminalTab(terminals[number - 1].id)
    }

    func renameSelectedTerminal() {
        guard let id = selectedTerminalID else { return }
        renameTerminal(id)
    }

    func renameTerminal(_ id: Int) {
        guard let terminal = terminal(for: id) else { return }
        let alert = NSAlert()
        alert.messageText = "Rename Terminal Tab"
        alert.informativeText = "Leave the name empty to use the agent's title."
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 320, height: 24))
        field.stringValue = terminal.title
        alert.accessoryView = field
        alert.addButton(withTitle: "Rename")
        alert.addButton(withTitle: "Cancel")
        NSApp.activate(ignoringOtherApps: true)
        guard alert.runModal() == .alertFirstButtonReturn else { return }
        terminal.rename(field.stringValue)
    }

    func hideTerminal() {
        var dock = terminalDock
        dock.hide()
        terminalDock = dock
        terminalExpanded = false
    }

    func toggleTerminal() {
        var dock = terminalDock
        if dock.toggle(availableIDs: terminals.map(\.id)) {
            terminalDock = dock
            if dock.visibleID == nil { terminalExpanded = false }
            return
        }
        chooseNewTerminal()
    }

    func toggleTerminalExpanded() {
        if selectedTerminalID == nil {
            var dock = terminalDock
            guard dock.toggle(availableIDs: terminals.map(\.id)) else { return }
            terminalDock = dock
            terminalExpanded = true
        } else {
            terminalExpanded.toggle()
        }
    }

    func zoomIn() { var zoom = interfaceZoom; zoom.increase(); setZoom(zoom) }
    func zoomOut() { var zoom = interfaceZoom; zoom.decrease(); setZoom(zoom) }
    func resetZoom() { var zoom = interfaceZoom; zoom.reset(); setZoom(zoom) }

    var diagnostics: String {
        """
        KlipRun \(updater.installedVersion)
        macOS: \(ProcessInfo.processInfo.operatingSystemVersionString)
        Architecture: \(AppUpdateClient.architecture)
        Engine: \(runtime.baseURL == nil ? "offline" : "running on loopback")
        Active terminals: \(activeTerminalCount)
        Interface scale: \(interfaceZoom.percent)%
        Terminal position: \(preferences.terminalPosition)
        """
    }

    private func setZoom(_ zoom: InterfaceZoom) {
        updatePreferences { $0.interfaceZoomPercent = zoom.percent }
    }

    func showSettings() {
        NSApp.activate(ignoringOtherApps: true)
        updater.isPresented = false
        showingSettings = true
    }

    func checkForUpdates() {
        NSApp.activate(ignoringOtherApps: true)
        showingSettings = false
        updater.show()
    }

    func previewNotification() {
        notifications.preview { [weak self] in
            self?.showingSettings = false
            NSApp.activate(ignoringOtherApps: true)
            self?.webView?.evaluateJavaScript("window.history.pushState(null, '', '/'); window.dispatchEvent(new PopStateEvent('popstate'));")
        }
    }

    func openSelectedInITerm() {
        guard let selectedID else { return }
        if let message = ExternalTerminal.open(pid: terminalPID(for: selectedID)) {
            let alert = NSAlert(); alert.messageText = message; alert.runModal()
        }
    }

    private func terminalPID(for sessionID: String) -> Int32? {
        let parents = Self.parents(of: board?.cards ?? [])
        var id: String? = sessionID
        while let current = id {
            if let pid = links[current] { return pid }
            id = parents[current] ?? nil
        }
        return nil
    }

    /// Parent of each board card, built once instead of flattening the board for every ancestor.
    /// The first card with an ID wins, as in `DesktopBoard.card(_:)`.
    private static func parents(of cards: [BoardCard]) -> [String: String?] {
        Dictionary(cards.map { ($0.id, $0.parentID) }, uniquingKeysWith: { first, _ in first })
    }

    private func ownedTerminals() -> [String: Int] {
        var direct: [String: Int] = [:]
        for terminal in terminals where terminal.isRunning {
            if let sessionID = terminal.sessionID, direct[sessionID] == nil { direct[sessionID] = terminal.id }
        }
        var result = direct
        // Saved history and workflow selections can still refer to the pre-migration ID.
        for (id, terminalID) in direct where id.hasPrefix("opencode2:ses_") {
            let oldID = String(id.dropFirst("opencode2:".count))
            if result[oldID] == nil { result[oldID] = terminalID }
        }
        let cards = board?.cards ?? []
        let parents = Self.parents(of: cards)
        for card in cards {
            var ancestor = card.parentID
            while let id = ancestor {
                if let terminalID = direct[id] { result[card.id] = terminalID; break }
                ancestor = parents[id] ?? nil
            }
        }
        return result
    }

    /// Runs `ps` off the main thread: waiting for it on the main actor stalls terminal drawing on every poll.
    private nonisolated static func processParents() async -> [Int32: Int32] {
        await Task.detached(priority: .utility) {
            let command = Process()
            command.executableURL = URL(fileURLWithPath: "/bin/ps")
            command.arguments = ["-axo", "pid=,ppid="]
            let pipe = Pipe()
            command.standardOutput = pipe
            command.standardError = FileHandle.nullDevice
            do {
                try command.run()
                let output = pipe.fileHandleForReading.readDataToEndOfFile()
                command.waitUntilExit()
                return ProcessTree.parents(from: String(decoding: output, as: UTF8.self))
            } catch { return [:] }
        }.value
    }

    private func attachedTerminalChildCount() -> Int {
        let command = Process()
        command.executableURL = URL(fileURLWithPath: "/bin/ps")
        command.arguments = ["-axo", "pid=,ppid=,tty=,command="]
        let pipe = Pipe()
        command.standardOutput = pipe
        command.standardError = FileHandle.nullDevice
        do {
            try command.run()
            let output = pipe.fileHandleForReading.readDataToEndOfFile()
            command.waitUntilExit()
            return ProcessTree.terminalChildren(of: ProcessInfo.processInfo.processIdentifier,
                                                in: String(decoding: output, as: UTF8.self))
        } catch { return 0 }
    }
}

private struct OrchestratorStatus: Decodable {
    struct Launch: Decodable {
        let launchId, taskId, source, directory, title, message, promptFile: String
        let argv: [String]
        let foreground: Bool
    }
    struct Send: Decodable { let sendId, launchId, text: String; let interrupt: Bool }
    struct Rename: Decodable { let launchId, title: String; let done: Bool; let inputContext: String? }
    struct Notice: Decodable { let id, taskId, text: String }
    let launches: [Launch]
    let sends: [Send]
    let closes: [String]
    let renames: [Rename]
    let notices: [Notice]
}

extension DesktopStore {
    func showOrchestratorTerminal(_ launchID: String) {
        guard let tab = orchestratorTabs[launchID] else { return }
        selectTerminalTab(tab.terminal)
    }

    private func refreshOrchestrator(_ api: DesktopAPI) async {
        guard let status: OrchestratorStatus = try? await api.get("api/orchestrator/status?host=desktop") else { return }
        for launch in status.launches {
            if let tab = orchestratorTabs[launch.launchId], let terminal = terminal(for: tab.terminal) {
                _ = await api.orchestrator("claim", ["launchId": launch.launchId, "pid": terminal.pid])
                continue
            }
            guard UUID(uuidString: launch.launchId) != nil, UUID(uuidString: launch.taskId) != nil,
                  launch.directory.hasPrefix("/"), FileManager.default.fileExists(atPath: launch.promptFile),
                  let agent = AgentLaunch.interactive(source: launch.source, argv: launch.argv, message: launch.message,
                    home: FileManager.default.homeDirectoryForCurrentUser.path, inherited: ProcessInfo.processInfo.environment) else {
                _ = await api.orchestrator("reject", ["launchId": launch.launchId, "reason": "Invalid launch or missing prompt file."])
                continue
            }
            let select = launch.foreground || orchestratorTabs.values.contains { $0.task == launch.taskId && $0.terminal == selectedTerminalID }
            let tab = TerminalSession(id: nextTerminalID, source: launch.source, directory: launch.directory, launch: agent,
                name: launch.title, preferences: preferences, onExit: { [weak self] id in
                    self?.closeTerminal(id)
                    Task { _ = await api.orchestrator("closed", ["launchId": launch.launchId]) }
                })
            nextTerminalID += 1
            orchestratorTabs[launch.launchId] = (launch.taskId, tab.id)
            tab.orchestratorInput = { [weak tab] in
                guard let tab else { return }
                tab.lastHumanInput = Date()
                if tab.manualInput.firstInput() {
                    Task { if !(await api.orchestrator("input", ["launchId": launch.launchId])) { tab.manualInput.retry() } }
                }
            }
            tab.view.onPaste = tab.orchestratorInput
            terminals.append(tab)
            if select { selectTerminalTab(tab.id) }
            if !(await api.orchestrator("claim", ["launchId": launch.launchId, "pid": tab.pid])) {
                tab.terminate()
            }
        }
        for rename in status.renames {
            guard let owned = orchestratorTabs[rename.launchId], let tab = terminal(for: owned.terminal) else { continue }
            if tab.title != rename.title { tab.rename(rename.title) }
            tab.manualInput.observeStage(rename.done ? rename.inputContext : nil)
            if ["codex", "antigravity"].contains(tab.source), let id = tab.sessionID, id != tab.reportedOrchestratorSession,
               await api.orchestrator("session", ["launchId": rename.launchId, "sessionId": id]) { tab.reportedOrchestratorSession = id }
        }
        for send in status.sends {
            let key = "orchestrator.sent." + send.sendId
            if defaults.bool(forKey: key) { _ = await api.orchestrator("sent", ["sendId": send.sendId, "ok": true]); continue }
            guard let owned = orchestratorTabs[send.launchId], let tab = terminal(for: owned.terminal), tab.isRunning else {
                _ = await api.orchestrator("sent", ["sendId": send.sendId, "ok": false, "reason": "The terminal closed."])
                continue
            }
            let idle = Date().timeIntervalSince(tab.lastHumanInput)
            if idle < 10 { continue }
            guard let text = OrchestratorInput.paste(send.text, owned: true, idle: idle) else {
                _ = await api.orchestrator("sent", ["sendId": send.sendId, "ok": false, "reason": "Invalid terminal message."])
                continue
            }
            if send.interrupt {
                tab.view.send(txt: "\u{1b}")
                try? await Task.sleep(for: .milliseconds(500))
                guard tab.isRunning, Date().timeIntervalSince(tab.lastHumanInput) >= 10 else { continue }
            }
            defaults.set(true, forKey: key)
            tab.view.send(txt: text)
            _ = await api.orchestrator("sent", ["sendId": send.sendId, "ok": true])
        }
        for id in status.closes {
            if let owned = orchestratorTabs[id], let tab = terminal(for: owned.terminal) { tab.terminate() }
            _ = await api.orchestrator("closed", ["launchId": id])
        }
        for notice in status.notices {
            guard UUID(uuidString: notice.taskId) != nil else { continue }
            let key = "orchestrator.notice." + notice.id
            guard !defaults.bool(forKey: key) else { continue }
            defaults.set(true, forKey: key)
            let popup = AgentNotification(sessionID: "orchestrator:" + notice.taskId, title: notice.text, kind: .input,
                revision: Date().timeIntervalSince1970 * 1000, actionLabel: "Open task")
            notifications.show(popup) { [weak self] in
                NSApp.activate(ignoringOtherApps: true)
                self?.showPage("/orchestrator?task=" + notice.taskId)
            }
        }
    }

    private func refreshAutomations(_ api: DesktopAPI) async {
        guard let status: AutomationStatus = try? await api.get("api/automations/status?host=desktop") else { return }
        for launch in status.launches {
            guard UUID(uuidString: launch.launchId) != nil, UUID(uuidString: launch.automationId) != nil,
                  launch.directory.hasPrefix("/"), FileManager.default.fileExists(atPath: launch.promptFile),
                  let agent = AgentLaunch.interactive(source: launch.source, argv: launch.argv, message: launch.message,
                    home: FileManager.default.homeDirectoryForCurrentUser.path, inherited: ProcessInfo.processInfo.environment) else {
                _ = await api.automation("reject", ["launchId": launch.launchId, "reason": "Invalid launch or missing prompt file."])
                continue
            }
            let tab = TerminalSession(id: nextTerminalID, source: launch.source, directory: launch.directory, launch: agent,
                name: launch.title, preferences: preferences, onExit: { [weak self] id in
                    self?.closeTerminal(id)
                })
            nextTerminalID += 1
            terminals.append(tab)
            if launch.foreground { selectTerminalTab(tab.id) }
            if !(await api.automation("claim", ["launchId": launch.launchId])) {
                tab.terminate()
            }
        }
        for notice in status.notices {
            guard UUID(uuidString: notice.runId) != nil else { continue }
            let key = "automation.notice." + notice.id
            guard !defaults.bool(forKey: key) else { continue }
            defaults.set(true, forKey: key)
            let kind: AgentNotification.Kind = notice.kind == "done" ? .finished : .input
            let popup = AgentNotification(sessionID: "automation:" + notice.runId, title: notice.title + ": " + notice.text, kind: kind,
                revision: Date().timeIntervalSince1970 * 1000, actionLabel: "Open run")
            notifications.show(popup) { [weak self] in
                NSApp.activate(ignoringOtherApps: true)
                self?.showPage("/automations?run=" + notice.runId)
            }
        }
    }
}

private struct AutomationStatus: Decodable {
    struct Launch: Decodable {
        let launchId, automationId, runId, source, directory, title, message, promptFile: String
        let argv: [String]
        let foreground: Bool
    }
    struct Notice: Decodable { let id, automationId, runId, title, text, kind: String }
    let launches: [Launch]
    let notices: [Notice]
}
