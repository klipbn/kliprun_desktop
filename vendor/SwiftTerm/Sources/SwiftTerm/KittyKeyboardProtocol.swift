//
//  KittyKeyboardProtocol.swift
//  SwiftTerm
//
//  Implements state and shared types for the kitty keyboard protocol.
//

#if !SWIFTTERM_EMBEDDED
import Foundation
#endif

public struct KittyKeyboardFlags: OptionSet, Sendable {
    public let rawValue: Int

    public init(rawValue: Int) {
        self.rawValue = rawValue
    }

    public static let disambiguate = KittyKeyboardFlags(rawValue: 1 << 0)
    public static let reportEvents = KittyKeyboardFlags(rawValue: 1 << 1)
    public static let reportAlternates = KittyKeyboardFlags(rawValue: 1 << 2)
    public static let reportAllKeys = KittyKeyboardFlags(rawValue: 1 << 3)
    public static let reportText = KittyKeyboardFlags(rawValue: 1 << 4)

    public static let knownMask: Int = [
        KittyKeyboardFlags.disambiguate,
        KittyKeyboardFlags.reportEvents,
        KittyKeyboardFlags.reportAlternates,
        KittyKeyboardFlags.reportAllKeys,
        KittyKeyboardFlags.reportText
    ].reduce(0) { $0 | $1.rawValue }
}

/// Key code reported for a Control shortcut.
///
/// On a non-Latin layout, Ctrl+V types "м" (Russian) instead of "v". Legacy
/// encoding sends the physical key's control code (0x16) on every layout, but
/// the kitty encoding reported the layout character and left "v" only in the
/// base-layout field, which crossterm-based applications such as Codex ignore:
/// their Ctrl+V image paste and other Control shortcuts stopped working.
/// Report the US-layout key instead, as legacy encoding effectively does.
/// (KlipRun change to the vendored SwiftTerm.)
public enum KittyControlShortcut {
    public static func reportedKey(layoutKey: UnicodeScalar, baseLayoutKey: UnicodeScalar?, control: Bool) -> UnicodeScalar {
        guard control, !layoutKey.isASCII, let baseLayoutKey, baseLayoutKey.isASCII else { return layoutKey }
        return baseLayoutKey
    }
}

public enum KittyKeyboardEventType: Int, Sendable {
    case press = 1
    case repeatPress = 2
    case release = 3
}

public struct KittyKeyboardModifiers: OptionSet, Sendable {
    public let rawValue: Int

    public init(rawValue: Int) {
        self.rawValue = rawValue
    }

    public static let shift = KittyKeyboardModifiers(rawValue: 1 << 0)
    public static let alt = KittyKeyboardModifiers(rawValue: 1 << 1)
    public static let ctrl = KittyKeyboardModifiers(rawValue: 1 << 2)
    public static let `super` = KittyKeyboardModifiers(rawValue: 1 << 3)
    public static let hyper = KittyKeyboardModifiers(rawValue: 1 << 4)
    public static let meta = KittyKeyboardModifiers(rawValue: 1 << 5)
    public static let capsLock = KittyKeyboardModifiers(rawValue: 1 << 6)
    public static let numLock = KittyKeyboardModifiers(rawValue: 1 << 7)
}
