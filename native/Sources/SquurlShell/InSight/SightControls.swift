import AppKit

/// What the pointer finds on a picture in sight: Close, Dim and Let Clicks Through on a small piece of
/// glass; while clicks go through, the one handle that takes them back.
final class SightControlsView: NSView {
    enum Shown: Equatable { case all, handle }

    let glass = SightGlass()
    let close = SightButton(.close)
    let dim = SightButton(.dim)
    let through = SightButton(.through)
    var buttons: [SightButton] { shown == .all ? [close, dim, through] : [through] }

    var shown = Shown.all {
        didSet {
            close.isHidden = shown == .handle
            dim.isHidden = shown == .handle
            needsLayout = true
        }
    }

    /// What a press does.
    var act: (SightAct) -> Void = { _ in }
    /// The pointer came or went.
    var pointed: () -> Void = {}

    override init(frame: NSRect) {
        super.init(frame: frame)
        addSubview(glass)
        for button in [close, dim, through] {
            addSubview(button)
            button.target = self
            button.action = #selector(press(_:))
        }
        setAccessibilityElement(false)
    }

    @objc private func press(_ button: SightButton) {
        switch button.mark {
        case .close: act(.close)
        case .dim: act(.dim)
        case .through: act(shown == .handle ? .takeClicks : .letClicksThrough)
        }
    }

    func show(_ what: Shown, of sight: Sight) {
        if shown != what { shown = what }
        close.say("Close", key: "Esc")
        dim.say("Dim", key: "D")
        dim.setAccessibilityValue("\(sight.left) percent")
        if what == .handle {
            through.say("Take Clicks Again")
            through.setAccessibilityLabel("Take Clicks Again: \(sight.name)")
        } else {
            through.say("Let Clicks Through", key: "L")
        }
    }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        trackingAreas.forEach(removeTrackingArea)
        addTrackingArea(
            NSTrackingArea(
                rect: .zero, options: [.mouseEnteredAndExited, .activeAlways, .inVisibleRect],
                owner: self))
    }
    override func mouseEntered(with event: NSEvent) {
        isAtRest = false
        pointed()
    }
    override func mouseExited(with event: NSEvent) {
        isAtRest = true
        pointed()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    /// The handle draws back to this while nobody is at it; it can be pressed at its full size.
    static let small: CGFloat = 24
    var isAtRest = true { didSet { needsLayout = true } }

    override func layout() {
        super.layout()
        let rests = shown == .handle && isAtRest
        glass.frame =
            rests
            ? bounds.insetBy(
                dx: (bounds.width - Self.small) / 2, dy: (bounds.height - Self.small) / 2) : bounds
        through.isSmall = rests
        let side = SightLayout.button
        let pad = (bounds.height - side) / 2
        for (i, button) in buttons.enumerated() {
            button.frame = NSRect(
                x: pad + CGFloat(i) * side, y: pad, width: side, height: side)
        }
    }
}

/// The app's small glass (`.sq-glass`, tokens.css), over whatever is under it on the screen.
final class SightGlass: NSView {
    /// The Mac's own material, which blurs what is behind the window. None in a drawing.
    private let material = NSVisualEffectView()
    private let tint = Tint()

    override init(frame: NSRect) {
        super.init(frame: frame)
        material.material = .popover
        material.blendingMode = .behindWindow
        // Lit, though Squurl is not the app in front.
        material.state = .active
        material.wantsLayer = true
        material.layer?.masksToBounds = true
        addSubview(material)
        addSubview(tint)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    override func layout() {
        super.layout()
        material.frame = bounds
        tint.frame = bounds
        material.layer?.cornerRadius = bounds.height / 2
    }

    /// The tint over the material, the light along its top and its thin edge.
    private final class Tint: NSView {
        override func draw(_ dirtyRect: NSRect) {
            let dark = effectiveAppearance.isDark
            let solid = NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency
            let contrast = NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast
            let shape = NSBezierPath(
                roundedRect: bounds, xRadius: bounds.height / 2, yRadius: bounds.height / 2)
            DragPicture.color(dark ? 0x343438 : 0xF0F0EE)
                .withAlphaComponent(solid ? 1 : 0.8).setFill()
            shape.fill()
            NSGraphicsContext.saveGraphicsState()
            shape.addClip()
            let line = bounds.insetBy(dx: 0.25, dy: 0.25)
            let rim = NSBezierPath(
                roundedRect: line.offsetBy(dx: 0, dy: -0.5), xRadius: line.height / 2,
                yRadius: line.height / 2)
            rim.lineWidth = 0.5
            NSColor.white.withAlphaComponent(dark ? 0.16 : 0.8).setStroke()
            rim.stroke()
            let edge = NSBezierPath(
                roundedRect: line, xRadius: line.height / 2, yRadius: line.height / 2)
            edge.lineWidth = contrast ? 1.5 : 0.5
            (dark && contrast ? NSColor.white : .black)
                .withAlphaComponent(contrast ? 0.8 : dark ? 0.6 : 0.2).setStroke()
            edge.stroke()
            NSGraphicsContext.restoreGraphicsState()
        }
    }
}

extension NSAppearance {
    var isDark: Bool { bestMatch(from: [.aqua, .darkAqua]) == .darkAqua }
}

/// One of the controls: its mark on a round ground that comes under the pointer.
final class SightButton: NSButton {
    enum Mark { case close, dim, through }

    let mark: Mark
    /// Smaller than it can be pressed, for the handle while nobody is at it.
    var isSmall = false { didSet { needsDisplay = true } }
    var isUnderPointer = false { didSet { needsDisplay = true } }

    init(_ mark: Mark) {
        self.mark = mark
        super.init(frame: .zero)
        isBordered = false
        title = ""
        imagePosition = .noImage
        focusRingType = .none
        setButtonType(.momentaryChange)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    /// Its name, for VoiceOver and as its tooltip, there with its key.
    func say(_ name: String, key: String? = nil) {
        toolTip = key.map { "\(name)  \($0)" } ?? name
        setAccessibilityLabel(name)
    }

    // The first press acts: Squurl is not the app in front.
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    override var needsPanelToBecomeKey: Bool { false }
    override var isHighlighted: Bool { didSet { needsDisplay = true } }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        trackingAreas.forEach(removeTrackingArea)
        addTrackingArea(
            NSTrackingArea(
                rect: .zero, options: [.mouseEnteredAndExited, .activeAlways, .inVisibleRect],
                owner: self))
    }
    override func mouseEntered(with event: NSEvent) { isUnderPointer = true }
    override func mouseExited(with event: NSEvent) { isUnderPointer = false }

    override func draw(_ dirtyRect: NSRect) {
        let dark = effectiveAppearance.isDark
        // `--sq-text-on-glass`.
        let ink = DragPicture.color(dark ? 0xF2F2F3 : 0x161616)
        if isUnderPointer || isHighlighted {
            ink.withAlphaComponent(isHighlighted ? 0.2 : 0.1).setFill()
            NSBezierPath(ovalIn: bounds).fill()
        }
        let middle = CGPoint(x: bounds.midX, y: bounds.midY)
        if isSmall {
            let smaller = NSAffineTransform()
            smaller.translateX(by: middle.x, yBy: middle.y)
            smaller.scale(by: 0.84)
            smaller.translateX(by: -middle.x, yBy: -middle.y)
            smaller.concat()
        }
        ink.setStroke()
        ink.setFill()
        switch mark {
        case .close: Self.cross(at: middle)
        case .dim: Self.half(at: middle)
        case .through: Self.pointerThrough(at: middle, isFlipped: isFlipped)
        }
    }

    private static func cross(at c: CGPoint) {
        let path = NSBezierPath()
        path.lineWidth = 1.5
        path.lineCapStyle = .round
        for way in [CGFloat(1), -1] {
            path.move(to: CGPoint(x: c.x - 4, y: c.y - 4 * way))
            path.line(to: CGPoint(x: c.x + 4, y: c.y + 4 * way))
        }
        path.stroke()
    }

    /// A ring with one half full.
    private static func half(at c: CGPoint) {
        let around = CGRect(x: c.x - 5.75, y: c.y - 5.75, width: 11.5, height: 11.5)
        let ring = NSBezierPath(ovalIn: around)
        ring.lineWidth = 1.5
        ring.stroke()
        NSGraphicsContext.saveGraphicsState()
        ring.addClip()
        CGRect(x: around.minX, y: around.minY, width: around.width / 2, height: around.height)
            .fill()
        NSGraphicsContext.restoreGraphicsState()
    }

    /// The pointer, and the dashed outline of a picture that is not there for it.
    private static func pointerThrough(at c: CGPoint, isFlipped: Bool) {
        let up: CGFloat = isFlipped ? -1 : 1
        func at(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: c.x + x, y: c.y + y * up) }
        let dash = NSBezierPath()
        dash.lineWidth = 1.5
        dash.lineCapStyle = .round
        // Three corners of a square and the middles of its sides: the fourth is where the pointer is.
        dash.move(to: at(-6, 3))
        dash.curve(to: at(-3, 6), controlPoint1: at(-6, 5), controlPoint2: at(-5, 6))
        dash.move(to: at(-0.6, 6))
        dash.line(to: at(0.6, 6))
        dash.move(to: at(3, 6))
        dash.curve(to: at(6, 3), controlPoint1: at(5, 6), controlPoint2: at(6, 5))
        dash.move(to: at(-6, 0.6))
        dash.line(to: at(-6, -0.6))
        dash.move(to: at(-6, -3))
        dash.curve(to: at(-3, -6), controlPoint1: at(-6, -5), controlPoint2: at(-5, -6))
        dash.stroke()
        let arrow = NSBezierPath()
        arrow.move(to: at(-1.4, 1.8))
        arrow.line(to: at(6.8, -1.3))
        arrow.line(to: at(3.2, -2.9))
        arrow.line(to: at(1.6, -6.6))
        arrow.close()
        arrow.lineWidth = 1
        arrow.lineJoinStyle = .round
        arrow.fill()
        arrow.stroke()
    }
}
