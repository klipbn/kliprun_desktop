import Foundation
import Testing
@testable import KlipRunCore

@Test func usageStripRestoresExpandedAndCollapsedAcrossLaunches() {
    let suite = "KlipRun-usage-strip-\(UUID().uuidString)"
    let defaults = UserDefaults(suiteName: suite)!
    defer { defaults.removePersistentDomain(forName: suite) }
    let preferences = UsageStripPreferences(defaults: defaults)
    #expect(!preferences.expanded)
    preferences.setExpanded(true)
    #expect(UsageStripPreferences(defaults: defaults).expanded)
    #expect(UsageStripPreferences(defaults: defaults).webScript == "window.kliprunUsageExpanded = true;")
    preferences.setExpanded(false)
    #expect(!UsageStripPreferences(defaults: defaults).expanded)
}
