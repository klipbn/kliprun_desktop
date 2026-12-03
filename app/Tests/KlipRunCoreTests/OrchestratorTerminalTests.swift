import Foundation
import Testing
@testable import KlipRunCore

@Test func orchestratorPasteRequiresAnOwnedIdleTerminal() {
    #expect(OrchestratorInput.paste("Read the prompt.", owned: false, idle: 90) == nil)
    #expect(OrchestratorInput.paste("Read the prompt.", owned: true, idle: 9) == nil)
    #expect(OrchestratorInput.paste("Read the prompt.", owned: true, idle: 10) == "\u{1b}[200~Read the prompt.\u{1b}[201~\r")
    #expect(OrchestratorInput.paste("end\u{1b}[201~", owned: true, idle: 15) == nil)
}
@Test func orchestratorLaunchQuotesInitialPrompt() {
    let launch = AgentLaunch.interactive(source: "codex", argv: ["codex", "--model", "model"], message: "Read 'one'.", home: "/tmp", inherited: [:])
    #expect(launch?.arguments.last == "exec codex --model model 'Read '\\''one'\\''.'")
}

@Test func fourAgentLaunchesPreserveSettingsAndInteractivePrompts() throws {
    let config = ["antigravity": AgentSettings(model: "fixture", cliPath: "/tmp/fixture agy", arguments: "--effort low")]
    let data = try #require(AgentSettings.workflowJSON(config, sources: AgentSettings.sources))
    let json = try #require(JSONSerialization.jsonObject(with: data) as? [String:[String:Any]])
    #expect(json["antigravity"]?["arguments"] as? [String] == ["--effort", "low"])
    for (source, flag) in [("opencode", "--prompt"), ("antigravity", "--prompt-interactive")] {
        let launch = try #require(AgentLaunch.interactive(source: source, argv: [source,flag], message: "Read the file.", home: "/tmp", inherited: [:]))
        #expect(launch.arguments.last?.contains(flag+" 'Read the file.'") == true)
    }
}

@Test func takeoverReportsOncePerCompletedTabAndActiveStage() {
    var input = OrchestratorManualInput()
    var reports = [input.firstInput()]
    input.observeStage("plan-gate")
    reports.append(input.firstInput())
    reports.append(input.firstInput())
    input.observeStage("implementation-running")
    reports.append(input.firstInput())
    input.observeStage(nil)
    reports.append(input.firstInput())
    #expect(reports == [false, true, false, true, false])
}
