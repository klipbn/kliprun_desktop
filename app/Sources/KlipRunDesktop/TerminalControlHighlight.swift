import SwiftUI

struct TerminalControlHighlight: ViewModifier {
    var compact = false
    @State private var hovered = false
    @Environment(\.isEnabled) private var enabled

    func body(content: Content) -> some View {
        let active = hovered && enabled
        let accent = SettingsStyle.accent
        content
            .frame(minWidth: compact ? 18 : 26, minHeight: compact ? 18 : 26)
            .padding(.horizontal, compact ? 1 : 4)
            .foregroundStyle(Color.primary.opacity(enabled ? (active ? 1 : 0.8) : 0.35))
            .background(active ? accent.opacity(0.22) : .clear, in: RoundedRectangle(cornerRadius: 5))
            .overlay(RoundedRectangle(cornerRadius: 5).stroke(active ? accent.opacity(0.5) : .clear))
            .contentShape(RoundedRectangle(cornerRadius: 5))
            .onHover { hovered = $0 }
            .animation(.easeOut(duration: 0.13), value: hovered)
    }
}
