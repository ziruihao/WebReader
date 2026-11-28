import SwiftUI
import UIKit

/// Faithful mocks of the screens the setup steps visit, built from the same controls as
/// Settings so they match the system's look in light and dark mode at any width.

struct MockScreen<Content: View>: View {
    var back: String
    var title: String
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ZStack {
                Text(title)
                    .font(.system(size: 17, weight: .semibold))
                HStack {
                    Image(systemName: "chevron.left")
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundColor(.primary)
                        .frame(width: 38, height: 38)
                        .background(Circle().fill(Color(UIColor.secondarySystemGroupedBackground)))
                        .overlay(Circle().stroke(Color.primary.opacity(0.06)))
                        .accessibilityLabel(back)
                    Spacer()
                }
            }
            .padding(.horizontal, 14)
            .padding(.top, 14)
            .padding(.bottom, 18)

            content
                .padding(.horizontal, 14)
        }
        .padding(.bottom, 14)
        .frame(maxWidth: .infinity, alignment: .topLeading)
        .background(Color(UIColor.systemGroupedBackground))
        .clipShape(RoundedRectangle(cornerRadius: 30, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 30, style: .continuous).stroke(Color.primary.opacity(0.14), lineWidth: 1))
        .shadow(color: Color.black.opacity(0.10), radius: 12, x: 0, y: 6)
        .allowsHitTesting(false)
    }
}

struct MockGroup<Content: View>: View {
    var header: String?
    var footer: String?
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let header {
                Text(header)
                    .font(.system(size: 13))
                    .foregroundColor(.secondary)
                    .padding(.leading, 18)
            }
            VStack(spacing: 0) { content }
                .background(RoundedRectangle(cornerRadius: 24, style: .continuous)
                    .fill(Color(UIColor.secondarySystemGroupedBackground)))
            if let footer {
                Text(footer)
                    .font(.system(size: 13))
                    .foregroundColor(.secondary)
                    .padding(.horizontal, 18)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.bottom, 18)
    }
}

struct MockRow: View {
    var title: String
    var toggle: Bool?
    var value: String?
    var target: String?
    var divider = true

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                Text(title)
                    .font(.system(size: 17))
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
                Spacer(minLength: 8)
                if let toggle {
                    tagged(Toggle("", isOn: .constant(toggle)).labelsHidden().fixedSize())
                } else if let value {
                    tagged(HStack(spacing: 6) {
                        Text(value).font(.system(size: 17)).foregroundColor(.secondary)
                        Image(systemName: "chevron.right")
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundColor(Color(UIColor.tertiaryLabel))
                    })
                }
            }
            .padding(.horizontal, 16)
            .frame(minHeight: 52)
            if divider {
                Divider().padding(.leading, 16)
            }
        }
    }

    @ViewBuilder
    private func tagged<V: View>(_ view: V) -> some View {
        if let target { view.markerTarget(target) } else { view }
    }
}

// MARK: - Step screens

/// Settings › Apps › Safari › Extensions › Web Reader for Duo
struct ExtensionSettingsMock: View {
    var body: some View {
        MockScreen(back: "Extensions", title: "Web Reader for Duo") {
            MockGroup {
                MockRow(title: "Allow Extension", toggle: true, target: "allow", divider: false)
            }
            Color.clear.frame(height: 40)
            MockGroup {
                MockRow(title: "Allow in Private Browsing", toggle: false, divider: false)
            }
            MockGroup(header: "PERMISSIONS FOR “WEB READER”") {
                MockRow(title: "All Websites", value: "Allow", target: "websites", divider: false)
            }
            Color.clear.frame(height: 84)
        }
        .markerNotes([
            MarkerNote(targets: ["allow"], label: "Turn on", labelAt: UnitPoint(x: 0.42, y: 0.355), tilt: -6, bend: 0.3, seed: 11),
            MarkerNote(targets: ["websites"], label: "Allow", labelAt: UnitPoint(x: 0.32, y: 0.9), tilt: -4, bend: -0.3, seed: 29),
        ])
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Web Reader for Duo’s page in Safari’s extension settings: Allow Extension is on, and All Websites is set to Allow.")
    }
}

/// Settings › Apps › Safari › Advanced › Feature Flags
struct FeatureFlagsMock: View {
    var body: some View {
        MockScreen(back: "Advanced", title: "Feature Flags") {
            MockGroup {
                MockRow(title: "Declarative Web Push", toggle: true)
                MockRow(title: "Device Posture API", toggle: true, target: "posture")
                MockRow(title: "Digital Credentials API", toggle: false, divider: false)
            }
            Color.clear.frame(height: 64)
            MockGroup {
                MockRow(title: "View Transitions", toggle: true)
                MockRow(title: "Viewport Segments API", toggle: true, target: "segments")
                MockRow(title: "Visual Viewport API", toggle: true, divider: false)
            }
        }
        .markerNotes([
            MarkerNote(targets: ["posture", "segments"], label: "Switch both on", labelAt: UnitPoint(x: 0.36, y: 0.5), tilt: -3, bend: 0.28, seed: 47),
        ])
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Safari’s Feature Flags list with Device Posture API and Viewport Segments API switched on.")
    }
}

/// iPhone Duo folded like a book, an article open as two pages, and the corner book button.
struct BookPoseMock: View {
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        VStack(spacing: 0) {
            Color.clear.frame(height: 58)
            HStack(spacing: 0) {
                page(leading: true)
                hinge
                page(leading: false)
            }
            .padding(9)
            .background(RoundedRectangle(cornerRadius: 30, style: .continuous).fill(Color(white: 0.11)))
            .overlay(RoundedRectangle(cornerRadius: 30, style: .continuous).stroke(Color.white.opacity(scheme == .dark ? 0.22 : 0), lineWidth: 1))
            .shadow(color: Color.black.opacity(0.18), radius: 14, x: 0, y: 8)
            .aspectRatio(1.32, contentMode: .fit)
            .padding(.horizontal, 6)
            Color.clear.frame(height: 66)
        }
        .frame(maxWidth: .infinity)
        .markerNotes([
            MarkerNote(targets: ["hinge"], label: "Fold like a book", labelAt: UnitPoint(x: 0.5, y: 0.07), loop: false, tilt: -3, bend: 0.18, seed: 5),
            MarkerNote(targets: ["bookButton"], label: "or tap", labelAt: UnitPoint(x: 0.62, y: 0.94), tilt: -6, bend: 0.3, seed: 17),
        ])
        .allowsHitTesting(false)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("iPhone Duo folded like a book showing an article as two pages, with the book button in the corner.")
    }

    private var paper: Color { scheme == .dark ? .black : .white }
    private var ink: Color { scheme == .dark ? Color(white: 0.69) : Color(white: 0.11) }

    private var hinge: some View {
        LinearGradient(colors: [Color.black.opacity(0.0), Color.black.opacity(0.55), Color.black.opacity(0.0)],
                       startPoint: .leading, endPoint: .trailing)
            .frame(width: 10)
            .markerTarget("hinge")
    }

    private func page(leading: Bool) -> some View {
        GeometryReader { geo in
            let w = geo.size.width
            ZStack(alignment: .topLeading) {
                paper
                LinearGradient(colors: [Color.black.opacity(0), Color.black.opacity(scheme == .dark ? 0.0 : 0.07)],
                               startPoint: leading ? .leading : .trailing, endPoint: leading ? .trailing : .leading)
                VStack(alignment: .leading, spacing: 0) {
                    if leading {
                        Capsule().fill(ink).frame(width: w * 0.62, height: 7).padding(.bottom, 5)
                        Capsule().fill(ink).frame(width: w * 0.4, height: 7).padding(.bottom, 10)
                    }
                    ForEach(0..<(leading ? 9 : 12), id: \.self) { i in
                        Capsule()
                            .fill(ink.opacity(0.42))
                            .frame(width: w * (i % 4 == 3 ? 0.55 : 0.8), height: 3.5)
                            .padding(.bottom, 6)
                    }
                    Spacer(minLength: 0)
                }
                .padding(.top, w * 0.12)
                .padding(.horizontal, w * 0.1)
                if !leading {
                    Circle()
                        .fill(scheme == .dark ? Color(red: 0.11, green: 0.11, blue: 0.12) : Color(white: 0.07))
                        .overlay(Circle().stroke(Color.white.opacity(scheme == .dark ? 0.28 : 0.12), lineWidth: 1))
                        .overlay(Image(systemName: "book").font(.system(size: 12, weight: .medium)).foregroundColor(.white))
                        .frame(width: 26, height: 26)
                        .markerTarget("bookButton")
                        .position(x: w - 19, y: geo.size.height - 19)
                }
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
    }
}
