import Foundation

public struct AgentLaunch {
    public let arguments: [String]
    public let environment: [String: String]

    public static func make(source: String, home: String, inherited: [String: String], sessionID: String? = nil,
                            settings: AgentSettings = AgentSettings(),
                            isExecutable: (String) -> Bool = { FileManager.default.isExecutableFile(atPath: $0) }) -> Self? {
        guard AgentSettings.sources.contains(source) || source == "terminal" else { return nil }
        if source != "terminal", settings.validationMessage != nil { return nil }
        let configured = settings.cliPath.trimmingCharacters(in: .whitespacesAndNewlines)
        var command = source == "codex" && isExecutable("\(home)/.local/bin/codex-vk") ? "codex-vk" : AgentSettings.command(for: source)
        if !configured.isEmpty { command = configured.hasPrefix("~/") ? home + "/" + configured.dropFirst(2) : configured }
        var resume = ""
        if let sessionID {
            switch source {
            case "codex":
                guard sessionID.hasPrefix("codex:"), UUID(uuidString: String(sessionID.dropFirst(6))) != nil else { return nil }
                resume = " resume \(sessionID.dropFirst(6))"
            case "opencode":
                let rawID = sessionID.hasPrefix("opencode2:") ? String(sessionID.dropFirst("opencode2:".count)) : sessionID
                guard rawID.range(of: #"\Ases_[a-zA-Z0-9_-]+\z"#, options: .regularExpression) != nil else { return nil }
                resume = " --session \(rawID)"
            case "claude":
                guard sessionID.hasPrefix("claude:"), UUID(uuidString: String(sessionID.dropFirst(7))) != nil else { return nil }
                resume = " --resume \(sessionID.dropFirst(7))"
            case "antigravity":
                let prefix = "antigravity:"
                let id = String(sessionID.dropFirst(prefix.count))
                guard sessionID.hasPrefix(prefix), UUID(uuidString: id) != nil else { return nil }
                resume = " --conversation \(id)"
            default: return nil
            }
        }
        let environment = Self.environment(source: source, home: home, inherited: inherited)
        let title = source == "codex" ? " -c 'tui.terminal_title=[\"session-id\"]'" : ""
        let model = AgentSettings.supportsModel(source: source) ? settings.model.trimmingCharacters(in: .whitespacesAndNewlines) : ""
        var arguments = settings.parsedArguments ?? []
        if source == "opencode", sessionID != nil { arguments = OpenCodeSessionArguments(arguments).remaining }
        let options = (model.isEmpty ? [] : ["--model", model])
            + (source == "antigravity" && sessionID != nil ? antigravityResumeArguments(arguments) : arguments)
        let extra = options.isEmpty ? "" : " " + options.map(shellQuote).joined(separator: " ")
        return Self(arguments: source == "terminal" ? ["-l", "-i"] : ["-lic", "exec \(shellQuote(command))\(title)\(resume)\(extra)"], environment: environment)
    }

    private static func antigravityResumeArguments(_ arguments: [String]) -> [String] {
        // The Sessions selection wins over session-selection flags configured for new tabs.
        let valueFlags: Set<String> = ["--add-dir", "--agent", "--effort", "--input-format", "--json-schema", "--log-file",
                                       "--mode", "--model", "--output-format", "--print-timeout", "--project", "--settings",
                                       "-p", "--print", "--prompt", "-i", "--prompt-interactive"]
        var result: [String] = []
        var args = arguments[...]
        while let option = args.popFirst() {
            let flag = String(option.prefix { $0 != "=" })
            if flag == "-c" || flag == "--continue" { continue }
            let value = option == flag && (flag == "--conversation" || valueFlags.contains(flag)) ? args.popFirst() : nil
            if flag == "--conversation" { continue }
            result.append(option)
            if let value { result.append(value) }
        }
        return result
    }

    /// The CLI reads the task file itself, keeping long workflow histories out of exec's argument limit.
    public static func workflow(source: String, argv: [String], promptFile: String, home: String, inherited: [String: String]) -> Self? {
        guard source == "claude" || source == "codex", !argv.isEmpty,
              argv.allSatisfy({ !$0.isEmpty && !$0.contains("\0") }),
              promptFile.hasPrefix("/"), !promptFile.contains("\0") else { return nil }
        let prompt = "Read the full Workflow task from \(promptFile). Follow all its instructions and complete the task."
        return interactive(source: source, argv: argv, message: prompt, home: home, inherited: inherited)
    }

    public static func interactive(source: String, argv: [String], message: String, home: String, inherited: [String: String]) -> Self? {
        guard AgentSettings.sources.contains(source), !argv.isEmpty,
              argv.allSatisfy({ !$0.isEmpty && !$0.contains("\0") }),
              !message.isEmpty, message.rangeOfCharacter(from: .controlCharacters) == nil else { return nil }
        let command = (argv + [message]).map(shellQuote).joined(separator: " ")
        return Self(arguments: ["-lic", "exec \(command)"], environment: environment(source: source, home: home, inherited: inherited))
    }

    private static func environment(source: String, home: String, inherited: [String: String]) -> [String: String] {
        var environment = inherited
        // The app launcher may disable colors for its own logs; the embedded PTY supports colors.
        environment.removeValue(forKey: "NO_COLOR")
        if source == "claude" {
            environment.removeValue(forKey: "CLAUDECODE")
            environment.removeValue(forKey: "CLAUDE_CODE_ENTRYPOINT")
        }
        let search = ["\(home)/.local/bin", "\(home)/.opencode/bin", "\(home)/.bun/bin", "/opt/homebrew/bin", "/usr/local/bin"]
        environment["PATH"] = (search + [inherited["PATH"] ?? "/usr/bin:/bin:/usr/sbin:/sbin"]).joined(separator: ":")
        environment["HOME"] = home
        environment["TERM"] = "xterm-256color"
        environment["COLORTERM"] = "truecolor"
        if environment["LANG"]?.isEmpty != false { environment["LANG"] = "en_US.UTF-8" }
        return environment
    }

    private static func shellQuote(_ value: String) -> String {
        if value.range(of: "^[a-zA-Z0-9_./:@%+=,-]+$", options: .regularExpression) != nil { return value }
        return "'" + value.replacingOccurrences(of: "'", with: "'\\''") + "'"
    }
}
