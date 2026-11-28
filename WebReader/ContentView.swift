import SwiftUI
import UIKit

/// The app's only screen: how to turn Web Reader for Duo on and start reading.
struct ContentView: View {
    var body: some View {
        GeometryReader { geo in
            let wide = geo.size.width >= 620
            ScrollViewReader { scroller in
            ScrollView {
                VStack(alignment: .leading, spacing: wide ? 28 : 22) {
                    header(wide: wide)
                    SetupStep(number: 1, wide: wide,
                              title: "Turn on Web Reader for Duo in Safari",
                              path: ["Settings", "Apps", "Safari", "Extensions", "Web Reader for Duo"],
                              detail: "Turn on **Allow Extension**, then set **All Websites** to **Allow** so Web Reader for Duo can open any article.") {
                        ExtensionSettingsMock()
                    }
                    .id(1)
                    SetupStep(number: 2, wide: wide,
                              title: "Foldable iPhone? Switch on two feature flags",
                              badge: "Optional",
                              path: ["Settings", "Apps", "Safari", "Advanced", "Feature Flags"],
                              detail: "Only for foldable iPhones like iPhone Duo. Switch on **Device Posture API** and **Viewport Segments API** so Web Reader for Duo knows when the phone is folded and where the hinge is. On other iPhones and iPad, skip this step.") {
                        FeatureFlagsMock()
                    }
                    .id(2)
                    SetupStep(number: 3, wide: wide,
                              title: "Fold or turn to read",
                              path: nil,
                              detail: "Open any article in Safari. Fold iPhone Duo like a book and the article opens as an eBook, one page on each side. On other iPhones and iPad, turn the device sideways for a two-page spread. Or tap the book button in the corner.") {
                        BookPoseMock()
                    }
                    .id(3)
                    footer
                }
                .padding(.horizontal, wide ? 32 : 16)
                .padding(.top, wide ? 28 : 12)
                .padding(.bottom, 32)
                .frame(maxWidth: 940)
                .frame(maxWidth: .infinity)
            }
            .onAppear {
                // `-WalkthroughStep 2` at launch: used to take App Store / review screenshots.
                // Read from the arguments rather than UserDefaults, a required-reason API.
                let args = ProcessInfo.processInfo.arguments
                if let i = args.firstIndex(of: "-WalkthroughStep"), i + 1 < args.count,
                   let step = Int(args[i + 1]), step > 0 {
                    DispatchQueue.main.async { scroller.scrollTo(step, anchor: .top) }
                }
            }
            }
        }
        .background(Color(UIColor.systemGroupedBackground).ignoresSafeArea())
    }

    private func header(wide: Bool) -> some View {
        HStack(alignment: .center, spacing: 16) {
            Image("BrandIcon")
                .resizable()
                .interpolation(.high)
                .frame(width: wide ? 84 : 68, height: wide ? 84 : 68)
                .clipShape(RoundedRectangle(cornerRadius: wide ? 19 : 15.5, style: .continuous))
                .shadow(color: Color.black.opacity(0.18), radius: 6, x: 0, y: 3)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 4) {
                Text("Web Reader for Duo")
                    .font(.largeTitle.bold())
                Text("Turn websites into eBooks")
                    .font(.title3)
                    .foregroundColor(.secondary)
            }
        }
        .padding(.top, 8)
    }

    private var footer: some View {
        VStack(spacing: 10) {
            Button {
                if let url = URL(string: UIApplication.openSettingsURLString) {
                    UIApplication.shared.open(url)
                }
            } label: {
                Text("Open Settings")
                    .font(.headline)
                    .frame(maxWidth: 360)
                    .padding(.vertical, 6)
            }
            .buttonStyle(.borderedProminent)
            .controlSize(.large)
            Text("Settings opens on Web Reader for Duo’s page. Go back to Apps, then Safari, for steps 1 and 2.")
                .fixedSize(horizontal: false, vertical: true)
                .font(.footnote)
                .foregroundColor(.secondary)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 4)
    }
}

private struct SetupStep<Example: View>: View {
    var number: Int
    var wide: Bool
    var title: String
    var badge: String? = nil
    var path: [String]?
    var detail: LocalizedStringKey
    @ViewBuilder var example: Example

    var body: some View {
        Group {
            if wide {
                HStack(alignment: .top, spacing: 36) {
                    text.frame(maxWidth: 330, alignment: .leading)
                    example.frame(maxWidth: 420)
                }
            } else {
                VStack(alignment: .leading, spacing: 18) {
                    text
                    example
                }
            }
        }
        .padding(wide ? 28 : 18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 28, style: .continuous)
            .fill(Color(UIColor.secondarySystemGroupedBackground)))
    }

    private var text: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Text("\(number)")
                    .font(.system(size: 17, weight: .heavy, design: .rounded))
                    .foregroundColor(.white)
                    .frame(width: 30, height: 30)
                    .background(Circle().fill(MarkerInk.color))
                    .alignmentGuide(.firstTextBaseline) { $0[.bottom] - 8 }
                    .accessibilityLabel("Step \(number)")
                Text(title)
                    .font(.title2.bold())
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let badge {
                Text(badge)
                    .font(.caption.weight(.semibold))
                    .textCase(.uppercase)
                    .foregroundColor(.secondary)
                    .padding(.horizontal, 9)
                    .padding(.vertical, 4)
                    .background(Capsule().fill(Color(UIColor.tertiarySystemFill)))
            }
            if let path {
                PathLine(parts: path)
            }
            Text(detail)
                .font(.body)
                .foregroundColor(.secondary)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}

/// "Settings › Apps › Safari › …" as it reads on screen, wrapping between parts.
private struct PathLine: View {
    var parts: [String]

    var body: some View {
        parts.enumerated().reduce(Text("")) { line, item in
            let part = Text(item.element).font(.subheadline.weight(.semibold)).foregroundColor(.primary)
            return item.offset == 0 ? part : line + Text("  ›  ").font(.subheadline).foregroundColor(.secondary) + part
        }
        .accessibilityLabel(parts.joined(separator: ", then "))
    }
}

#Preview {
    ContentView()
}
