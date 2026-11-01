import Foundation

/// Run state the Codex TUI announces to its terminal with `OSC 7501`,
/// for example `state=blocked:app=codex:kind=permission`.
///
/// Approval prompts are not written to the Codex session journal, so this
/// terminal signal is the only local evidence that Codex is waiting for the
/// user while a command or edit is pending.
public struct CodexRunState: Equatable, Sendable {
    public static let oscCode = 7501

    public enum State: String, Sendable { case working, blocked, idle }

    public let state: State
    /// What blocks the turn (`permission` for approvals); nil for other states.
    public let kind: String?
    /// Milliseconds since 1970 when the terminal received the signal.
    public let since: Double

    public init(state: State, kind: String?, since: Double) {
        self.state = state; self.kind = kind; self.since = since
    }

    /// Parses the payload after `OSC 7501;`. Other applications' payloads and malformed fields are ignored.
    public static func parse(_ payload: String, at since: Double) -> CodexRunState? {
        guard payload.utf8.count <= 256 else { return nil }
        var fields: [String: String] = [:]
        for part in payload.split(separator: ":", omittingEmptySubsequences: false) {
            let pair = part.split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false)
            guard pair.count == 2, fields[String(pair[0])] == nil else { return nil }
            fields[String(pair[0])] = String(pair[1])
        }
        guard fields["app"] == "codex", let raw = fields["state"], let state = State(rawValue: raw) else { return nil }
        var kind: String?
        if state == .blocked, let value = fields["kind"] {
            guard value.range(of: "^[a-z][a-z0-9_-]{0,31}$", options: .regularExpression) != nil else { return nil }
            kind = value
        }
        return CodexRunState(state: state, kind: kind, since: since)
    }
}
