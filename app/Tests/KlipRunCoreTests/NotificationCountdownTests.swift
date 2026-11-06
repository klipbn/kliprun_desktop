import AppKit
import SwiftUI
import Testing
import KlipRunCore
@testable import KlipRunDesktop

@MainActor @Test func notificationCountdownTracksExpirationDraggingAndPersistentMode() async throws {
    let suite = "local.kliprun.notification-countdown.\(UUID().uuidString)"
    let defaults = UserDefaults(suiteName: suite)!
    defer { defaults.removePersistentDomain(forName: suite) }
    let notifications = PopupNotifications(defaults: defaults)
    defer { notifications.setPaused(true) }
    #expect(notifications.setDisplaySeconds(2))
    notifications.preview(open: {})
    let host = try #require(NSApp.windows.compactMap { $0.contentView as? NSHostingView<NotificationView> }.first)
    host.layoutSubtreeIfNeeded()
    try await Task.sleep(for: .milliseconds(100))
    let bitmap = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
    host.cacheDisplay(in: host.bounds, to: bitmap)
    try #require(bitmap.representation(using: .png, properties: [:])).write(to: URL(fileURLWithPath: "/private/tmp/kliprun-notification-countdown-start.png"))
    let expiration = try #require(host.rootView.expiration)
    #expect(expiration.duration == 2)
    #expect(expiration.end.timeIntervalSinceNow > 1.5)
    try await Task.sleep(for: .milliseconds(500))
    #expect(host.rootView.expiration == expiration)
    #expect(expiration.end.timeIntervalSinceNow < 1.5)
    host.cacheDisplay(in: host.bounds, to: bitmap)
    try #require(bitmap.representation(using: .png, properties: [:])).write(to: URL(fileURLWithPath: "/private/tmp/kliprun-notification-countdown.png"))
    host.rootView.dragging(true)
    #expect(host.rootView.expirationPaused)
    try await Task.sleep(for: .milliseconds(2200))
    #expect(host.window?.isVisible == true)
    host.rootView.dragging(false)
    try await Task.sleep(for: .milliseconds(100))
    #expect(!host.rootView.expirationPaused)
    #expect(try #require(host.rootView.expiration).end > expiration.end)
    #expect(try #require(host.rootView.expiration).end.timeIntervalSinceNow > 1.5)
    #expect(notifications.setDisplaySeconds(0))
    try await Task.sleep(for: .milliseconds(100))
    #expect(host.rootView.expiration == nil)
    #expect(notifications.setDisplaySeconds(1))
    try await Task.sleep(for: .milliseconds(1300))
    #expect(host.window?.isVisible != true)
}
