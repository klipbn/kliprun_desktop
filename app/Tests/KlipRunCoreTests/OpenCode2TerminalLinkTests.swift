import Foundation
import Testing
import KlipRunCore
@testable import KlipRunDesktop

/// OpenCode 2 reports no terminal process links, so a new tab must own the session ID it launched with.
@MainActor @Test func newOpenCodeTabsInOneDirectoryOwnTheirCards() async throws {
    let suite = "local.kliprun.opencode2-link-\(UUID().uuidString)", defaults = UserDefaults(suiteName: suite)!
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent(suite)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    // A stand-in CLI records its arguments, so no real agent starts.
    let cli = directory.appendingPathComponent("agent")
    try "#!/bin/sh\nprintf '%s\\n' \"$@\" > \"$0.$$.tmp\" && mv \"$0.$$.tmp\" \"$0.$$.args\"\nexec sleep 60\n"
        .write(to: cli, atomically: true, encoding: .utf8)
    try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: cli.path)
    for source in AgentSettings.sources { AgentSettings(cliPath: cli.path).save(source: source, to: defaults) }
    let store = DesktopStore(defaults: defaults)
    defer { store.stop(); defaults.removePersistentDomain(forName: suite); try? FileManager.default.removeItem(at: directory) }

    for source in ["opencode", "opencode", "codex", "claude"] { store.startAgent(source: source, directory: directory.path) }
    #expect(store.terminals.map(\.source) == ["opencode", "opencode", "codex", "claude"])
    let first = store.terminals[0], second = store.terminals[1]
    let firstID = try #require(first.sessionID), secondID = try #require(second.sessionID)
    #expect(firstID.range(of: "^opencode2:ses_[0-9a-f]{12}[0-9A-Za-z]{14}$", options: .regularExpression) != nil)
    #expect(firstID != secondID)
    #expect(first.explicitSessionID == firstID)
    #expect(store.terminals.dropFirst(2).allSatisfy { $0.sessionID == nil && $0.explicitSessionID == nil })

    // The refresh loop never observes OpenCode 2 processes; the launched session stays linked.
    first.updateSessionLink(observed: [])
    #expect(first.sessionID == firstID)

    // Kanban and Office cards select through the same bridge call.
    store.selectWebSession(firstID)
    #expect(store.selectedTerminalID == first.id)
    store.selectWebSession(secondID)
    #expect(store.selectedTerminalID == second.id)
    store.selectWebSession(firstID)
    #expect(store.selectedTerminalID == first.id)

    let migratedID = String(secondID.dropFirst("opencode2:".count))
    store.selectWebSession(migratedID)
    #expect(store.selectedTerminalID == second.id)
    store.resumeSession(String(firstID.dropFirst("opencode2:".count)))
    #expect(store.selectedTerminalID == first.id)
    #expect(store.terminals.count == 4)

    store.hideTerminal()
    store.selectWebSession(secondID)
    #expect(store.selectedTerminalID == nil)

    func recorded() throws -> [[String]] {
        try FileManager.default.contentsOfDirectory(atPath: directory.path).filter { $0.hasSuffix(".args") }.map {
            try String(contentsOf: directory.appendingPathComponent($0), encoding: .utf8).split(separator: "\n").map(String.init)
        }
    }
    for _ in 0..<200 where try recorded().count < 4 { try await Task.sleep(for: .milliseconds(50)) }
    let expected: [[String]] = [["--session", String(firstID.dropFirst(10))], ["--session", String(secondID.dropFirst(10))],
                                ["-c", "tui.terminal_title=[\"session-id\"]"], []]
    #expect(try recorded().sorted { $0.joined(separator: " ") < $1.joined(separator: " ") }
            == expected.sorted { $0.joined(separator: " ") < $1.joined(separator: " ") })
}

@MainActor @Test func openCode2LaunchArgumentsThatChooseASessionKeepTheirOwnChoice() throws {
    let suite = "local.kliprun.opencode2-continue-\(UUID().uuidString)", defaults = UserDefaults(suiteName: suite)!
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent(suite)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    AgentSettings(cliPath: "/usr/bin/true", arguments: "--continue").save(source: "opencode", to: defaults)
    let store = DesktopStore(defaults: defaults)
    defer { store.stop(); defaults.removePersistentDomain(forName: suite); try? FileManager.default.removeItem(at: directory) }
    store.startAgent(source: "opencode", directory: directory.path)
    let terminal = try #require(store.terminals.first)
    #expect(terminal.sessionID == nil && terminal.explicitSessionID == nil)
}
