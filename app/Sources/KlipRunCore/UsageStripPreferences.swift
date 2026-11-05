import Foundation

public struct UsageStripPreferences {
    private let defaults: UserDefaults
    private let key = "usage.expanded"

    public init(defaults: UserDefaults = .standard) { self.defaults = defaults }
    public var expanded: Bool { defaults.bool(forKey: key) }
    public func setExpanded(_ value: Bool) { defaults.set(value, forKey: key) }
    public var webScript: String { "window.kliprunUsageExpanded = \(expanded);" }
}
