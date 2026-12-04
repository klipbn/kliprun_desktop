import SwiftUI
import KlipRunCore

enum SettingsStyle {
    private static var colors: (UInt32, UInt32, UInt32, UInt32) {
        switch AppPreferences().theme {
        case "ember": (0x0d1016, 0x1f2127, 0x3f4043, 0x5ac1fe)
        case "dusk": (0x242835, 0x353944, 0x53565d, 0x72cffe)
        case "graphite": (0x282c33, 0x2f343e, 0x464b57, 0x74ade8)
        case "daybreak": (0xfcfcfc, 0xececed, 0xcfd1d2, 0x3b9ee5)
        case "paper": (0xfafafa, 0xebebec, 0xc9c9ca, 0x5c78e2)
        default: (0x0d1117, 0x161b22, 0x30363d, 0x58a6ff)
        }
    }

    private static func color(_ hex: UInt32) -> Color {
        Color(red: Double((hex >> 16) & 0xff) / 255,
              green: Double((hex >> 8) & 0xff) / 255,
              blue: Double(hex & 0xff) / 255)
    }

    static var background: Color { color(colors.0) }
    static var surface: Color { color(colors.1) }
    static var border: Color { color(colors.2) }
    static var accent: Color { color(colors.3) }
}

struct SettingsButtonStyle: ButtonStyle {
    var primary = false
    func makeBody(configuration: Configuration) -> some View {
        BodyView(configuration: configuration, primary: primary)
    }

    private struct BodyView: View {
        let configuration: Configuration
        let primary: Bool
        @State private var hovered = false
        @Environment(\.isEnabled) private var enabled

        var body: some View {
            let active = hovered && enabled
            configuration.label
                .font(.system(size: 12, weight: .medium))
                .padding(.horizontal, 12).padding(.vertical, 8)
                .foregroundStyle(primary ? SettingsStyle.accent : Color.primary)
                .background(
                    primary
                        ? SettingsStyle.accent.opacity(configuration.isPressed ? 0.26 : (active ? 0.19 : 0.12))
                        : Color.primary.opacity(configuration.isPressed ? 0.12 : (active ? 0.08 : 0.04)),
                    in: RoundedRectangle(cornerRadius: 7)
                )
                .overlay(
                    RoundedRectangle(cornerRadius: 7)
                        .stroke(primary ? SettingsStyle.accent.opacity(active ? 0.7 : 0.45) : (active ? SettingsStyle.accent.opacity(0.45) : SettingsStyle.border))
                )
                .scaleEffect(configuration.isPressed ? 0.98 : 1.0)
                .opacity(enabled ? 1 : 0.4)
                .contentShape(RoundedRectangle(cornerRadius: 7))
                .onHover { hovered = $0 }
                .animation(.easeOut(duration: 0.13), value: hovered)
                .animation(.easeOut(duration: 0.09), value: configuration.isPressed)
        }
    }
}

struct SettingsToggleStyle: ToggleStyle {
    func makeBody(configuration: Configuration) -> some View {
        BodyView(configuration: configuration)
    }

    private struct BodyView: View {
        let configuration: Configuration
        @State private var hovered = false

        var body: some View {
            Button { configuration.isOn.toggle() } label: {
                HStack(spacing: 12) {
                    configuration.label.foregroundStyle(.primary)
                    Spacer(minLength: 8)
                    Capsule()
                        .fill(configuration.isOn ? SettingsStyle.accent : (hovered ? SettingsStyle.border.opacity(1.2) : SettingsStyle.border))
                        .frame(width: 32, height: 18)
                        .overlay(
                            Circle()
                                .fill(.white)
                                .shadow(color: .black.opacity(0.2), radius: 1, y: 0.5)
                                .frame(width: 13, height: 13)
                                .offset(x: configuration.isOn ? 7 : -7)
                        )
                        .animation(.spring(response: 0.22, dampingFraction: 0.78), value: configuration.isOn)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .onHover { hovered = $0 }
            .accessibilityValue(configuration.isOn ? "On" : "Off")
            .accessibilityAddTraits(configuration.isOn ? .isSelected : [])
        }
    }
}

struct SettingsCard<Content: View>: View {
    let title: String
    let subtitle: String
    var compact = false
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: compact ? 8 : 14) {
            VStack(alignment: .leading, spacing: 4) {
                Text(title).font(.system(size: 13, weight: .semibold))
                if !subtitle.isEmpty {
                    Text(subtitle).font(.system(size: 11)).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                }
            }
            content
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(compact ? 10 : 16)
        .background(SettingsStyle.surface, in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).stroke(SettingsStyle.border))
    }
}
