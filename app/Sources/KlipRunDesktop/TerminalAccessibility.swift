import AppKit
import SwiftTerm

@MainActor
final class AccessibleTerminalView: LocalProcessTerminalView {
    var onPaste: (() -> Void)?
    override func paste(_ sender: Any) {
        onPaste?()
        super.paste(sender)
    }
    override func isAccessibilityElement() -> Bool { true }
    override func accessibilityRole() -> NSAccessibility.Role? { .textArea }
    override func accessibilityLabel() -> String? { "Terminal" }

    override func isAccessibilityFocused() -> Bool { window?.firstResponder === self }
    override func setAccessibilityFocused(_ focused: Bool) {
        if focused { window?.makeFirstResponder(self) }
    }

    override func accessibilityValue() -> Any? {
        terminalStateSnapshot().visibleRows.map(\.text).joined(separator: "\n")
    }

    override func accessibilitySelectedText() -> String? { getSelection() ?? "" }
    override func setAccessibilitySelectedText(_ text: String?) {
        if let text { onPaste?(); pasteText(text) }
    }

    override func isAccessibilitySelectorAllowed(_ selector: Selector) -> Bool {
        if selector == #selector(setAccessibilitySelectedText(_:)) { return true }
        // The screen is process output; dictation inserts through AXSelectedText.
        if selector == #selector(setAccessibilityValue(_:)) { return false }
        return super.isAccessibilitySelectorAllowed(selector)
    }
}
