import Foundation
import KlipRunCore

struct TerminalLink: Decodable { let session_id: String; let pid: Int32 }
struct CodexTerminalProcess: Decodable { let pid: Int32; let generation: String }
struct TerminalLinks: Decodable { let links: [TerminalLink]; let codex_terminals: [CodexTerminalProcess]? }
struct ResumeSessionDetail: Decodable {
    let source: String
    let session_id: String
    let directory: String
    let exists: Bool
}

@MainActor final class DesktopAPI {
    let baseURL: URL
    let token: String
    init(baseURL: URL, token: String) { self.baseURL = baseURL; self.token = token }

    func get<T: Decodable>(_ path: String, as type: T.Type = T.self) async throws -> T {
        guard let url = DesktopURL.make(base: baseURL, pathAndQuery: path) else { throw URLError(.badURL) }
        var request = URLRequest(url: url)
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.timeoutInterval = 10
        let (data, response) = try await URLSession.shared.data(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
        return try JSONDecoder().decode(type, from: data)
    }

    func orchestrator(_ action: String, _ body: [String: Any]) async -> Bool {
        guard let url = DesktopURL.make(base: baseURL, pathAndQuery: "api/orchestrator/visible/" + action),
              let data = try? JSONSerialization.data(withJSONObject: body) else { return false }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.timeoutInterval = 10
        request.httpBody = data
        let result = try? await URLSession.shared.data(for: request)
        return (result?.1 as? HTTPURLResponse)?.statusCode == 200
    }

    func automation(_ action: String, _ body: [String: Any]) async -> Bool {
        guard let url = DesktopURL.make(base: baseURL, pathAndQuery: "api/automations/visible/" + action),
              let data = try? JSONSerialization.data(withJSONObject: body) else { return false }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.timeoutInterval = 10
        request.httpBody = data
        let result = try? await URLSession.shared.data(for: request)
        return (result?.1 as? HTTPURLResponse)?.statusCode == 200
    }

    func board() async throws -> (DesktopBoard, BoardSnapshot) {
        var request = URLRequest(url: DesktopURL.make(base: baseURL, pathAndQuery: "api/board")!)
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.timeoutInterval = 10
        let (data, response) = try await URLSession.shared.data(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
        return (try JSONDecoder().decode(DesktopBoard.self, from: data), try JSONDecoder().decode(BoardSnapshot.self, from: data))
    }

    /// False when the engine no longer waits for this terminal, for example after falling back to a headless run.
    func claimWorkflowLaunch(attemptId: String, pid: Int32) async throws -> Bool {
        guard let url = DesktopURL.make(base: baseURL, pathAndQuery: "api/workflows/visible/claim") else { throw URLError(.badURL) }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.timeoutInterval = 10
        request.httpBody = try JSONSerialization.data(withJSONObject: ["attemptId": attemptId, "pid": pid])
        let (_, response) = try await URLSession.shared.data(for: request)
        return (response as? HTTPURLResponse)?.statusCode == 200
    }

    func rejectWorkflowLaunch(attemptId: String, reason: String) async {
        guard let url = DesktopURL.make(base: baseURL, pathAndQuery: "api/workflows/visible/reject"),
              let body = try? JSONSerialization.data(withJSONObject: ["attemptId": attemptId, "reason": reason]) else { return }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.timeoutInterval = 10
        request.httpBody = body
        _ = try? await URLSession.shared.data(for: request)
    }

    func observeCodexSession(_ process: CodexTerminalProcess, prefix: String?, runState: CodexRunState? = nil) async throws -> Bool {
        guard let url = DesktopURL.make(base: baseURL, pathAndQuery: "api/codex/terminal-observation") else { throw URLError(.badURL) }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.timeoutInterval = 10
        request.httpBody = try JSONSerialization.data(withJSONObject: Self.codexObservationBody(process, prefix: prefix, runState: runState))
        let (_, response) = try await URLSession.shared.data(for: request)
        return (response as? HTTPURLResponse)?.statusCode == 200
    }

    static func codexObservationBody(_ process: CodexTerminalProcess, prefix: String?, runState: CodexRunState?) -> [String: Any] {
        var body: [String: Any] = ["pid": process.pid, "generation": process.generation, "session_prefix": prefix as Any? ?? NSNull()]
        if let runState {
            body["run_state"] = runState.state.rawValue
            body["run_kind"] = runState.kind as Any? ?? NSNull()
            body["run_state_since"] = runState.since
        }
        return body
    }
}
