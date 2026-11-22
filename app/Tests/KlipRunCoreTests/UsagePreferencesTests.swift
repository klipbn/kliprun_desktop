import Foundation
import Testing
@testable import KlipRunCore

@Test func usageProvidersDefaultToAllAndPreserveAnExplicitEmptySelection() {
    let suite = "usage-providers-\(UUID().uuidString)", defaults = UserDefaults(suiteName: suite)!
    defer { defaults.removePersistentDomain(forName: suite) }
    var value = AppPreferences(defaults: defaults)
    #expect(value.usageProviderOrder == ["openai", "codex", "claude", "zai", "kimi", "gemini"])
    #expect(value.usageEnabledProviders == value.usageProviderOrder)
    value.usageEnabledProviders = []
    value.save(to: defaults)
    #expect(AppPreferences(defaults: defaults).usageEnabledProviders.isEmpty)
}

@Test func usageProviderOrderingAndVisibilityPersistWithoutChangingOtherPreferences() {
    let suite = "usage-provider-order-\(UUID().uuidString)", defaults = UserDefaults(suiteName: suite)!
    defer { defaults.removePersistentDomain(forName: suite) }
    var value = AppPreferences(defaults: defaults)
    value.usageProviderOrder = ["claude", "codex", "openai", "kimi", "zai"]
    value.usageEnabledProviders = ["codex", "claude"]
    value.save(to: defaults)
    let saved = AppPreferences(defaults: defaults)
    #expect(saved.usageProviderOrder == ["claude", "codex", "openai", "kimi", "zai", "gemini"])
    #expect(saved.usageEnabledProviders == ["claude", "codex"])
    #expect(saved.startupPage == "/sessions")
    #expect(saved.theme == "graphite")
    var invalid = saved
    invalid.usageProviderOrder = ["codex", "codex", "unknown"]
    invalid.usageEnabledProviders = ["claude", "unknown", "codex", "codex"]
    let normalized = invalid.validated()
    #expect(normalized.usageProviderOrder == ["codex", "openai", "claude", "zai", "kimi", "gemini"])
    #expect(normalized.usageEnabledProviders == ["codex", "claude"])
}

@Test func geminiAppearsWhenUpgradingAnAllProvidersSelection() {
    let suite = "usage-gemini-upgrade-\(UUID().uuidString)", defaults = UserDefaults(suiteName: suite)!
    defer { defaults.removePersistentDomain(forName: suite) }
    let previous = ["kimi", "claude", "openai", "codex", "zai"]
    defaults.set(previous, forKey: "usage.providerOrder")
    defaults.set(previous, forKey: "usage.enabledProviders")
    var value = AppPreferences(defaults: defaults)
    #expect(value.usageEnabledProviders == previous + ["gemini"])
    value.usageEnabledProviders.removeAll { $0 == "gemini" }
    value.save(to: defaults)
    #expect(AppPreferences(defaults: defaults).usageEnabledProviders == previous)
}
