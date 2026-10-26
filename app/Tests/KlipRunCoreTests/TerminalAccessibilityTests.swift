import AppKit
import Testing
@testable import KlipRunCore
@testable import KlipRunDesktop

@MainActor @Test func everyTerminalIsAnAccessibleTextInput() throws {
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: directory) }
    let launch = AgentLaunch(arguments: ["-f", "-c", "exec /bin/cat"],
                             environment: ["PATH": "/usr/bin:/bin", "HOME": directory.path, "TERM": "xterm-256color"])
    let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 600, height: 300),
                          styleMask: [.titled], backing: .buffered, defer: false)
    defer { window.orderOut(nil) }
    for (id, source) in ["codex", "opencode", "claude", "terminal"].enumerated() {
        let session = TerminalSession(id: id, source: source, directory: directory.path, launch: launch)
        defer { session.terminate() }
        let host = TerminalHostView(frame: window.contentView!.bounds)
        host.show(session.view)
        window.contentView = host
        window.makeKeyAndOrderFront(nil)
        #expect(window.makeFirstResponder(session.view))
        #expect(NSApplication.shared.accessibilityFocusedUIElement as? NSView === session.view)
        #expect(session.view.isAccessibilityElement())
        #expect(session.view.accessibilityRole() == .textArea)
        #expect(session.view.isAccessibilityFocused())
        #expect(session.view.isAccessibilitySelectorAllowed(#selector(NSView.accessibilityRole)))
        #expect(session.view.isAccessibilitySelectorAllowed(#selector(NSView.accessibilityValue)))
        #expect(session.view.isAccessibilitySelectorAllowed(#selector(NSView.setAccessibilitySelectedText(_:))))
        window.makeFirstResponder(nil)
        #expect(!session.view.isAccessibilityFocused())
        session.view.setAccessibilityFocused(true)
        #expect(window.firstResponder === session.view)
    }
}

@MainActor @Test(arguments: [false, true]) func accessibilityDictationReachesThePTY(bracketed: Bool) async throws {
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: directory) }
    let expected = bracketed ? "\u{1b}[200~Привет 👋\nnext\u{1b}[201~" : "Привет 👋\rnext"
    let mode = bracketed ? "\\033[?2004h" : ""
    let script = "stty raw -echo; printf '\(mode)READY\\r\\n'; /bin/dd bs=1 count=\(expected.utf8.count) 2>/dev/null | /usr/bin/od -An -v -tx1; printf 'DONE\\r\\n'"
    let launch = AgentLaunch(arguments: ["-f", "-c", script],
                             environment: ["PATH": "/usr/bin:/bin", "HOME": directory.path, "TERM": "xterm-256color"])
    let session = TerminalSession(id: 1, source: "terminal", directory: directory.path, launch: launch)
    defer { session.terminate() }
    func screen() -> String { String(decoding: session.view.getBufferAsData(), as: UTF8.self) }
    for _ in 0..<100 where !screen().contains("READY") { try await Task.sleep(for: .milliseconds(20)) }
    try #require(screen().contains("READY"))
    session.view.setAccessibilitySelectedText("Привет 👋\nnext")
    for _ in 0..<100 where !screen().contains("DONE") { try await Task.sleep(for: .milliseconds(20)) }
    let output = screen()
    let start = try #require(output.range(of: "READY")).upperBound
    let end = try #require(output.range(of: "DONE")).lowerBound
    let received = output[start..<end].filter { !$0.isWhitespace }
    #expect(received == expected.utf8.map { String(format: "%02x", $0) }.joined())
}

@MainActor @Test func accessibleTerminalOutputAndSelectionRemainReadable() throws {
    let view = AccessibleTerminalView(frame: NSRect(x: 0, y: 0, width: 600, height: 300))
    view.feed(text: "Ready\r\nПривет 👋")
    let value = try #require(view.accessibilityValue() as? String)
    #expect(value.hasPrefix("Ready\nПривет 👋"))
    #expect(!view.isAccessibilitySelectorAllowed(#selector(NSView.setAccessibilityValue(_:))))
    #expect(view.accessibilitySelectedText() == "")
    view.selectAll()
    #expect(view.accessibilitySelectedText()?.contains("Привет 👋") == true)
}
