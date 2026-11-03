import Foundation

/// New OpenCode 2 tabs get their session ID from the app, because the OpenCode 2 service has no
/// evidence of which TUI process shows which session. `opencode --session <id>` creates the session
/// with that ID on its first message, so the tab owns its card exactly instead of by folder guesswork.
///
/// IDs follow `@opencode/schema` `SessionID.create()`: `ses_`, twelve hex digits of the inverted
/// millisecond clock and per-millisecond counter (newest sorts first), then fourteen base62 characters.
public struct OpenCode2SessionIDs {
    private static let alphabet = Array("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz")
    private var lastTimestamp: UInt64?
    private var counter: UInt64 = 0

    public init() {}

    /// The board ID (`opencode2:ses_…`) that `AgentLaunch` turns into `--session ses_…`.
    public mutating func next(now: Date = Date(), randomBytes: (Int) -> [UInt8] = Self.systemRandomBytes) -> String {
        let timestamp = UInt64(max(0, (now.timeIntervalSince1970 * 1000).rounded(.down)))
        if timestamp != lastTimestamp { lastTimestamp = timestamp; counter = 0 }
        counter += 1
        return "opencode2:" + Self.identifier(timestamp: timestamp, counter: counter, randomBytes: randomBytes(14))
    }

    static func identifier(timestamp: UInt64, counter: UInt64, randomBytes: [UInt8]) -> String {
        let time = ~(timestamp &* 0x1000 &+ counter) & 0xFFFF_FFFF_FFFF
        let hex = String(time, radix: 16)
        return "ses_" + String(repeating: "0", count: 12 - hex.count) + hex
            + String(randomBytes.prefix(14).map { alphabet[Int($0) % alphabet.count] })
    }

    public static func systemRandomBytes(_ count: Int) -> [UInt8] {
        var generator = SystemRandomNumberGenerator()
        return (0..<count).map { _ in UInt8.random(in: .min ... .max, using: &generator) }
    }

    /// Launch arguments that already pick a session (`--continue`, `--session`) keep their own choice.
    public static func canAssign(to settings: AgentSettings) -> Bool {
        guard let arguments = settings.parsedArguments else { return false }
        return !arguments.contains { argument in
            ["-c", "--continue", "-s", "--session"].contains(argument)
                || argument.hasPrefix("--session=") || argument.hasPrefix("--continue=")
        }
    }
}
