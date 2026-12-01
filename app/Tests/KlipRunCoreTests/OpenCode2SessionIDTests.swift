import Foundation
import Testing
@testable import KlipRunCore

// Expected values come from `@opencode/schema` 2.2.5 `Identifier.create(true, timestamp)` with these random bytes.
private let bytes: [UInt8] = [0, 1, 61, 62, 63, 124, 200, 255, 7, 99, 128, 33, 250, 61]

@Test func openCode2SessionIDsMatchTheOpenCodeGenerator() {
    #expect(OpenCode2SessionIDs.identifier(timestamp: 1_793_729_680_294, counter: 1, randomBytes: bytes) == "ses_e5d612c59ffe01z010E77b4X2z")
    #expect(OpenCode2SessionIDs.identifier(timestamp: 1_793_729_680_294, counter: 2, randomBytes: bytes) == "ses_e5d612c59ffd01z010E77b4X2z")
    #expect(OpenCode2SessionIDs.identifier(timestamp: 1_793_729_680_295, counter: 1, randomBytes: bytes) == "ses_e5d612c58ffe01z010E77b4X2z")
    #expect(OpenCode2SessionIDs.identifier(timestamp: 0, counter: 1, randomBytes: bytes) == "ses_fffffffffffe01z010E77b4X2z")
}

@Test func openCode2SessionIDsCountWithinAMillisecondAndSortNewestFirst() throws {
    var ids = OpenCode2SessionIDs()
    let now = Date(timeIntervalSince1970: 1_793_729_680.294)
    let first = ids.next(now: now) { _ in bytes }, second = ids.next(now: now) { _ in bytes }
    let later = ids.next(now: now.addingTimeInterval(0.001)) { _ in bytes }
    #expect(first == "opencode2:ses_e5d612c59ffe01z010E77b4X2z")
    #expect(second == "opencode2:ses_e5d612c59ffd01z010E77b4X2z")
    #expect(later == "opencode2:ses_e5d612c58ffe01z010E77b4X2z")
    #expect(later < second && second < first)
    let random = ids.next()
    #expect(random.range(of: "^opencode2:ses_[0-9a-f]{12}[0-9A-Za-z]{14}$", options: .regularExpression) != nil)
    let launch = try #require(AgentLaunch.make(source: "opencode", home: "/Users/test", inherited: [:], sessionID: random))
    #expect(launch.arguments == ["-lic", "exec opencode --session \(random.dropFirst("opencode2:".count))"])
}

@Test func openCode2SessionIDIsNotAssignedWhenLaunchArgumentsChooseASession() throws {
    #expect(OpenCodeSessionArguments(["--prompt", "--session"]).picksSession == false)
    #expect(OpenCodeSessionArguments(["-s", "ses_user"]).sessionID == "opencode2:ses_user")
    #expect(OpenCodeSessionArguments(["--session=ses_user", "--auto"]).remaining == ["--auto"])
    for arguments in ["", "--auto", "--prompt 'continue the plan'", "'--session'x"] {
        #expect(!OpenCodeSessionArguments(try #require(AgentSettings(arguments: arguments).parsedArguments)).picksSession, "\(arguments)")
    }
    for arguments in ["-c", "--continue", "--auto -s ses_abc", "--session ses_abc", "--session=ses_abc"] {
        #expect(OpenCodeSessionArguments(try #require(AgentSettings(arguments: arguments).parsedArguments)).picksSession, "\(arguments)")
    }
}
