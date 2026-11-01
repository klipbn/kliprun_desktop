import AppKit
import Carbon.HIToolbox
import Testing
import SwiftTerm
@testable import KlipRunCore
@testable import KlipRunDesktop

@Test func codexRunStateParsesOnlyCodexOSC7501Payloads() {
    #expect(CodexRunState.parse("state=blocked:app=codex:kind=permission", at: 5) == CodexRunState(state: .blocked, kind: "permission", since: 5))
    #expect(CodexRunState.parse("state=working:app=codex", at: 6) == CodexRunState(state: .working, kind: nil, since: 6))
    #expect(CodexRunState.parse("state=idle:app=codex", at: 7)?.state == .idle)
    // A kind only describes a blocked state.
    #expect(CodexRunState.parse("state=working:app=codex:kind=permission", at: 8)?.kind == nil)
    for invalid in ["state=blocked:app=other:kind=permission", "state=paused:app=codex", "app=codex", "",
                    "state=blocked:app=codex:kind=Permission!", "state=blocked:state=idle:app=codex",
                    "state=blocked:app=codex:" + String(repeating: "x", count: 300)] {
        #expect(CodexRunState.parse(invalid, at: 1) == nil)
    }
}

@MainActor @Test func codexTerminalPublishesTheRunStateItsTUIAnnounces() async throws {
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: directory) }
    // A disposable stand-in for the Codex TUI: it only prints the OSC 7501 sequences Codex 0.166 emits.
    let script = "printf '\\033]7501;state=working:app=codex\\007'; sleep 0.2; printf '\\033]7501;state=blocked:app=codex:kind=permission\\007READY'; sleep 5"
    let launch = AgentLaunch(arguments: ["-f", "-c", script], environment: ["PATH": "/usr/bin:/bin", "HOME": directory.path, "TERM": "xterm-256color"])
    let codex = TerminalSession(id: 1, source: "codex", directory: directory.path, launch: launch)
    let shell = TerminalSession(id: 2, source: "terminal", directory: directory.path, launch: launch)
    defer { codex.terminate(); shell.terminate() }
    for _ in 0..<150 where codex.codexRunState?.state != .blocked { try await Task.sleep(for: .milliseconds(20)) }
    let state = try #require(codex.codexRunState)
    #expect(state.state == .blocked)
    #expect(state.kind == "permission")
    #expect(abs(state.since - Date().timeIntervalSince1970 * 1000) < 10_000)
    // Plain terminals do not interpret Codex's private sequence.
    for _ in 0..<50 where !String(decoding: shell.view.getBufferAsData(), as: UTF8.self).contains("READY") { try await Task.sleep(for: .milliseconds(20)) }
    #expect(shell.codexRunState == nil)
    // States arriving out of order never replace a newer one.
    codex.applyCodexRunState(CodexRunState(state: .working, kind: nil, since: state.since - 1))
    #expect(codex.codexRunState == state)
}

@MainActor @Test func codexObservationCarriesTheTerminalRunState() throws {
    let process = try JSONDecoder().decode(CodexTerminalProcess.self, from: Data(#"{"pid":42,"generation":"g1"}"#.utf8))
    let plain = DesktopAPI.codexObservationBody(process, prefix: nil, runState: nil)
    #expect(plain["run_state"] == nil)
    #expect(plain["session_prefix"] is NSNull)
    let blocked = DesktopAPI.codexObservationBody(process, prefix: "01900000-0000-7000-8000-00000", runState: CodexRunState(state: .blocked, kind: "permission", since: 1_800_000_000_000))
    #expect(blocked["run_state"] as? String == "blocked")
    #expect(blocked["run_kind"] as? String == "permission")
    #expect(blocked["run_state_since"] as? Double == 1_800_000_000_000)
    let working = DesktopAPI.codexObservationBody(process, prefix: nil, runState: CodexRunState(state: .working, kind: nil, since: 2))
    #expect(working["run_kind"] is NSNull)
}

@Test func kittyControlShortcutsUseTheUSLayoutKeyOnNonLatinLayouts() {
    let v = UnicodeScalar("v"), em = UnicodeScalar(0x043C)!  // Ctrl+V on the Russian layout types "м"
    #expect(KittyControlShortcut.reportedKey(layoutKey: em, baseLayoutKey: v, control: true) == v)
    #expect(KittyControlShortcut.reportedKey(layoutKey: v, baseLayoutKey: v, control: true) == v)
    // Text typed without Control keeps the layout's character.
    #expect(KittyControlShortcut.reportedKey(layoutKey: em, baseLayoutKey: v, control: false) == em)
    #expect(KittyControlShortcut.reportedKey(layoutKey: em, baseLayoutKey: nil, control: true) == em)
}

@MainActor @Test func controlVReachesKittyApplicationsAsTheVKey() async throws {
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: directory) }
    // Like Codex, enable the kitty keyboard protocol with alternate keys, then dump what Ctrl+V sends.
    let expected = "\u{1b}[118;5u"
    let script = "stty raw -echo; printf '\\033[>5uREADY\\r\\n'; /bin/dd bs=1 count=\(expected.utf8.count) 2>/dev/null | /usr/bin/od -An -v -tx1; printf 'DONE\\r\\n'"
    let launch = AgentLaunch(arguments: ["-f", "-c", script], environment: ["PATH": "/usr/bin:/bin", "HOME": directory.path, "TERM": "xterm-256color"])
    let session = TerminalSession(id: 3, source: "codex", directory: directory.path, launch: launch)
    defer { session.terminate() }
    func screen() -> String { String(decoding: session.view.getBufferAsData(), as: UTF8.self) }
    for _ in 0..<100 where !screen().contains("READY") { try await Task.sleep(for: .milliseconds(20)) }
    try #require(screen().contains("READY"))
    for _ in 0..<50 where session.view.keyboardEnhancementFlags.isEmpty { try await Task.sleep(for: .milliseconds(20)) }
    let event = try #require(NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: .control, timestamp: ProcessInfo.processInfo.systemUptime,
                                              windowNumber: 0, context: nil, characters: "\u{16}", charactersIgnoringModifiers: "v",
                                              isARepeat: false, keyCode: UInt16(kVK_ANSI_V)))
    session.view.keyDown(with: event)
    for _ in 0..<100 where !screen().contains("DONE") { try await Task.sleep(for: .milliseconds(20)) }
    let output = screen()
    let start = try #require(output.range(of: "READY")).upperBound
    let end = try #require(output.range(of: "DONE")).lowerBound
    #expect(output[start..<end].filter { !$0.isWhitespace } == expected.utf8.map { String(format: "%02x", $0) }.joined())
}
