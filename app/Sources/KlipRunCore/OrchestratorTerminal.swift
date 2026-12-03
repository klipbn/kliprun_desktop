import Foundation

public enum OrchestratorInput {
    public static func paste(_ text: String, owned: Bool, idle: TimeInterval) -> String? {
        guard owned, idle >= 10, !text.isEmpty, text.utf8.count <= 65_536,
              text.rangeOfCharacter(from: .controlCharacters) == nil else { return nil }
        return "\u{1b}[200~" + text + "\u{1b}[201~\r"
    }
}

public struct OrchestratorManualInput {
    private var context: String?
    private var reported = false
    public init() {}
    public mutating func observeStage(_ context: String?) {
        if context != self.context { self.context = context; reported = false }
    }
    public mutating func firstInput() -> Bool {
        guard context != nil, !reported else { return false }
        reported = true
        return true
    }
    public mutating func retry() { reported = false }
}
