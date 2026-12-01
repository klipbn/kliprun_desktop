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
}

// Keep an explicit session choice in new tabs, and let a history selection override it on resume.
public struct OpenCodeSessionArguments {
    public private(set) var picksSession = false
    public private(set) var sessionID: String?
    public private(set) var remaining: [String] = []

    public init(_ arguments: [String]) {
        var args = arguments[...]
        while let option = args.popFirst() {
            if option == "--" { remaining.append(option); remaining.append(contentsOf: args); break }
            let flag = String(option.prefix { $0 != "=" })
            if ["-s", "--session", "-c", "--continue"].contains(flag) {
                let value: String?
                if flag == "-s" || flag == "--session" {
                    value = option == flag ? args.popFirst() : String(option.dropFirst(flag.count + 1))
                } else { value = nil }
                sessionID = nil
                if !picksSession, let value,
                   value.range(of: #"\Ases_[a-zA-Z0-9_-]+\z"#, options: .regularExpression) != nil {
                    sessionID = "opencode2:" + value
                }
                picksSession = true
            } else {
                remaining.append(option)
                if ["--server", "--prompt", "--log-level"].contains(option), let value = args.popFirst() { remaining.append(value) }
            }
        }
    }
}
