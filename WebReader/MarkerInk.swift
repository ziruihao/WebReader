import SwiftUI
import UIKit

/// Felt-tip marker annotations drawn over the setup mocks: wobbly loops that overshoot where
/// they close, curved arrows with hand-drawn heads, streaky ink and a handwritten label.
enum MarkerInk {
    static let color = Color(UIColor { traits in
        traits.userInterfaceStyle == .dark
            ? UIColor(red: 1.0, green: 0.38, blue: 0.33, alpha: 1)
            : UIColor(red: 0.89, green: 0.16, blue: 0.14, alpha: 1)
    })

    /// Permanent Marker (Font Diner, Apache License 2.0), bundled and listed in UIAppFonts.
    static func font(_ size: CGFloat) -> Font {
        .custom("PermanentMarker-Regular", size: size)
    }
}

// MARK: - Targets

struct MarkerTargetKey: PreferenceKey {
    static var defaultValue: [String: Anchor<CGRect>] = [:]
    static func reduce(value: inout [String: Anchor<CGRect>], nextValue: () -> [String: Anchor<CGRect>]) {
        value.merge(nextValue()) { $1 }
    }
}

extension View {
    /// Marks a view a marker note can loop or point at.
    func markerTarget(_ id: String) -> some View {
        anchorPreference(key: MarkerTargetKey.self, value: .bounds) { [id: $0] }
    }

    /// Draws `notes` over this view, pinned to its `markerTarget`s wherever layout puts them.
    func markerNotes(_ notes: [MarkerNote]) -> some View {
        overlayPreferenceValue(MarkerTargetKey.self) { anchors in
            GeometryReader { proxy in
                MarkerLayer(notes: notes, size: proxy.size, rects: anchors.mapValues { proxy[$0] })
            }
            .allowsHitTesting(false)
            .accessibilityHidden(true)
        }
    }
}

struct MarkerNote: Identifiable {
    let id = UUID()
    var targets: [String]
    var label: String?
    /// Label centre, as a fraction of the annotated view's size.
    var labelAt: UnitPoint = .center
    var loop = true
    var tilt: Double = -5
    var bend: CGFloat = 0.22
    var seed: UInt64 = 1
}

// MARK: - Drawing

private struct Jitter {
    var state: UInt64
    init(_ seed: UInt64) { state = seed &* 0x9E3779B97F4A7C15 | 1 }
    mutating func unit() -> CGFloat {
        state = state &* 6364136223846793005 &+ 1442695040888963407
        return CGFloat((state >> 33) % 100_000) / 100_000
    }
    mutating func callAsFunction(_ amount: CGFloat) -> CGFloat { (unit() * 2 - 1) * amount }
}

private struct MarkerLayer: View {
    let notes: [MarkerNote]
    let size: CGSize
    let rects: [String: CGRect]

    var body: some View {
        ZStack {
            ForEach(notes) { note in
                noteView(note)
            }
        }
        .frame(width: size.width, height: size.height)
    }

    @ViewBuilder
    private func noteView(_ note: MarkerNote) -> some View {
        let fontSize: CGFloat = 21
        let label = note.label ?? ""
        let labelCentre = CGPoint(x: note.labelAt.x * size.width, y: note.labelAt.y * size.height)
        let half = CGSize(width: CGFloat(label.count) * fontSize * 0.29 + 4, height: fontSize * 0.7)
        ZStack {
            ForEach(Array(note.targets.enumerated()), id: \.offset) { index, target in
                if let rect = rects[target] {
                    let seed = note.seed &+ UInt64(index * 7919)
                    if note.loop { MarkerStroke(path: Self.loop(around: rect, seed: seed)) }
                    if note.label != nil {
                        MarkerStroke(path: Self.arrow(from: labelCentre, labelHalf: half, to: rect, ringed: note.loop,
                                                      bend: index.isMultiple(of: 2) ? note.bend : -note.bend, seed: seed &+ 3),
                                     width: 3.4)
                    }
                }
            }
            if let text = note.label {
                Text(text)
                    .font(MarkerInk.font(fontSize))
                    .foregroundColor(MarkerInk.color)
                    .fixedSize()
                    .rotationEffect(.degrees(note.tilt))
                    .position(labelCentre)
            }
        }
    }

    /// A hand-drawn loop: slightly tilted, wobbling, and overshooting its start.
    static func loop(around rect: CGRect, seed: UInt64) -> Path {
        var j = Jitter(seed)
        let c = CGPoint(x: rect.midX + j(2), y: rect.midY + j(1.5))
        let rx = rect.width / 2 + 11, ry = rect.height / 2 + 9
        let tilt = j(0.09)
        let start = -CGFloat.pi * 0.62 + j(0.4)
        let sweep = 2 * CGFloat.pi + 0.55 + j(0.15)
        let phase = j(3)
        let n = 64
        var points: [CGPoint] = []
        for i in 0...n {
            let t = CGFloat(i) / CGFloat(n)
            let a = start + sweep * t
            let s = 1 + 0.035 * sin(2 * a + phase) + 0.075 * t
            let x = rx * s * cos(a), y = ry * s * sin(a)
            points.append(CGPoint(x: c.x + x * cos(tilt) - y * sin(tilt), y: c.y + x * sin(tilt) + y * cos(tilt)))
        }
        return smooth(points)
    }

    /// A curved arrow from just outside the label to just outside the target (or its loop).
    static func arrow(from label: CGPoint, labelHalf: CGSize, to rect: CGRect, ringed: Bool, bend: CGFloat, seed: UInt64) -> Path {
        var j = Jitter(seed)
        let c = CGPoint(x: rect.midX, y: rect.midY)
        let rx = rect.width / 2 + (ringed ? 19 : 6), ry = rect.height / 2 + (ringed ? 16 : 6)
        let a = atan2((label.y - c.y) / ry, (label.x - c.x) / rx)
        let end = CGPoint(x: c.x + rx * cos(a) + j(2), y: c.y + ry * sin(a) + j(2))

        let dx = end.x - label.x, dy = end.y - label.y
        let len = max(hypot(dx, dy), 1)
        let ux = dx / len, uy = dy / len
        let t = 1 / max(sqrt(pow(ux / labelHalf.width, 2) + pow(uy / labelHalf.height, 2)), 0.0001)
        let start = CGPoint(x: label.x + ux * (t + 5), y: label.y + uy * (t + 5))

        let mid = CGPoint(x: (start.x + end.x) / 2, y: (start.y + end.y) / 2)
        let span = hypot(end.x - start.x, end.y - start.y)
        let control = CGPoint(x: mid.x - uy * span * bend + j(4), y: mid.y + ux * span * bend + j(4))

        var path = Path()
        path.move(to: start)
        path.addQuadCurve(to: end, control: control)

        let tx = end.x - control.x, ty = end.y - control.y
        let tl = max(hypot(tx, ty), 1)
        let back = CGPoint(x: -tx / tl, y: -ty / tl)
        for side in [-1.0, 1.0] as [CGFloat] {
            let angle = side * (0.5 + j(0.08))
            let head = 12 + j(2)
            let hx = back.x * cos(angle) - back.y * sin(angle)
            let hy = back.x * sin(angle) + back.y * cos(angle)
            path.move(to: CGPoint(x: end.x + j(0.8), y: end.y + j(0.8)))
            path.addQuadCurve(to: CGPoint(x: end.x + hx * head, y: end.y + hy * head),
                              control: CGPoint(x: end.x + hx * head * 0.5 + j(1.2), y: end.y + hy * head * 0.5 + j(1.2)))
        }
        return path
    }

    private static func smooth(_ points: [CGPoint]) -> Path {
        var path = Path()
        guard points.count > 2 else { return path }
        path.move(to: points[0])
        for i in 1..<(points.count - 1) {
            let mid = CGPoint(x: (points[i].x + points[i + 1].x) / 2, y: (points[i].y + points[i + 1].y) / 2)
            path.addQuadCurve(to: mid, control: points[i])
        }
        path.addLine(to: points[points.count - 1])
        return path
    }
}

/// Ink with a felt tip's texture: a translucent body, a denser core off-centre, and dry streaks.
private struct MarkerStroke: View {
    let path: Path
    var width: CGFloat = 4.2

    var body: some View {
        ZStack {
            path.stroke(MarkerInk.color.opacity(0.78), style: StrokeStyle(lineWidth: width, lineCap: .round, lineJoin: .round))
            path.stroke(MarkerInk.color.opacity(0.5), style: StrokeStyle(lineWidth: width * 0.5, lineCap: .round, lineJoin: .round))
                .offset(x: 0.6, y: -0.5)
            path.stroke(Color.white.opacity(0.28), style: StrokeStyle(lineWidth: 0.7, lineCap: .round, dash: [3, 4, 1.5, 6]))
                .offset(x: -0.7, y: 0.6)
            path.stroke(Color.black.opacity(0.12), style: StrokeStyle(lineWidth: 0.6, lineCap: .round, dash: [1, 5, 2, 7]))
                .offset(x: 0.9, y: 1)
        }
    }
}
