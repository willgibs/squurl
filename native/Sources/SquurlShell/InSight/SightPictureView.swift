import AVFoundation
import AppKit
import ImageIO
import SquurlModels

/// The picture itself, in its own shape: nothing around it but the Mac's shadow, which the window casts.
final class SightPictureView: NSView {
    /// What the person does to it here.
    var act: (SightAct) -> Void = { _ in }
    /// The pointer came or went.
    var pointed: () -> Void = {}
    /// A press that was no drag: the keys are for this one now.
    var pressed: () -> Void = {}
    /// Moves the window along with the pointer, as the Mac does it.
    var carry: (NSEvent) -> Void = { _ in }
    /// Where the pointer is on the screen.
    var pointer: () -> CGPoint = { NSEvent.mouseLocation }

    /// The picture, or a video's frame or player under the same corners.
    let picture = CALayer()
    /// Thin light within and thin dark without, so that a white picture ends on a white page and a black
    /// one on a black screen.
    private let inner = CALayer()
    private let outer = CALayer()

    private var down: (event: NSEvent, corner: CGPoint?, frame: CGRect, at: CGPoint)?
    private var isDragging = false

    private var player: (layer: AVPlayerLayer, queue: AVQueuePlayer, loop: AVPlayerLooper)?
    /// Counts the runs of frames: one that was stopped ends itself at its next frame.
    private var run = 0
    private(set) var isMoving = false

    override init(frame: NSRect) {
        super.init(frame: frame)
        wantsLayer = true
        layerContentsRedrawPolicy = .never
        layer?.masksToBounds = true
        layer?.cornerCurve = .continuous
        picture.contentsGravity = .resize
        picture.minificationFilter = .trilinear
        layer?.addSublayer(picture)
        for (line, color) in [(inner, NSColor.white), (outer, .black)] {
            line.borderColor = color.withAlphaComponent(0.14).cgColor
            line.cornerCurve = .continuous
            line.zPosition = 1
            layer?.addSublayer(line)
        }
        setAccessibilityElement(true)
        setAccessibilityRole(.image)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    override func layout() {
        super.layout()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        let radius = SightLayout.radius(bounds.size)
        let hair = 1 / max(window?.backingScaleFactor ?? 2, 1)
        layer?.cornerRadius = radius
        picture.frame = bounds
        player?.layer.frame = bounds
        outer.frame = bounds
        outer.cornerRadius = radius
        outer.borderWidth = hair
        inner.frame = bounds.insetBy(dx: hair, dy: hair)
        inner.cornerRadius = max(radius - hair, 0)
        inner.borderWidth = hair
        CATransaction.commit()
    }

    // MARK: What it shows

    func show(_ image: CGImage) {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        picture.contents = image
        // A logo stands on its tile, as on its card.
        layer?.backgroundColor = ClearGround.behind(image)?.color
        CATransaction.commit()
    }

    /// Runs it round without sound, or stops it where it is.
    func move(_ on: Bool, _ content: SightPicture) {
        guard on != isMoving, content.moves != .no else { return }
        isMoving = on
        run += 1
        switch content.moves {
        case .no: break
        case .video: on ? play(content.file) : player?.queue.pause()
        case .frames: if on { runFrames(content.file, run) }
        }
    }

    private func play(_ file: URL) {
        if player == nil {
            let queue = AVQueuePlayer()
            queue.isMuted = true
            // The person's display sleeps when it would without it.
            queue.preventsDisplaySleepDuringVideoPlayback = false
            queue.allowsExternalPlayback = false
            let loop = AVPlayerLooper(player: queue, templateItem: AVPlayerItem(url: file))
            let layer = AVPlayerLayer(player: queue)
            layer.videoGravity = .resize
            layer.frame = bounds
            self.layer?.addSublayer(layer)
            player = (layer, queue, loop)
        }
        player?.queue.play()
    }

    private func runFrames(_ file: URL, _ mine: Int) {
        let forever = [kCGImageAnimationLoopCount: kCFNumberPositiveInfinity as Any]
        // Called on the main run loop.
        CGAnimateImageAtURLWithBlock(file as CFURL, forever as CFDictionary) {
            [weak self] _, frame, stop in
            MainActor.assumeIsolated {
                guard let self, self.run == mine else {
                    stop.pointee = true
                    return
                }
                CATransaction.begin()
                CATransaction.setDisableActions(true)
                self.picture.contents = frame
                CATransaction.commit()
            }
        }
    }

    /// Ends what moves, with its memory.
    func end() {
        run += 1
        isMoving = false
        player?.queue.pause()
        player?.loop.disableLooping()
        player?.queue.removeAllItems()
        player?.layer.removeFromSuperlayer()
        player = nil
    }

    // MARK: The pointer

    // The first press acts: Squurl is not the app in front.
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    override var acceptsFirstResponder: Bool { true }
    // A drag leaves the keyboard where the person has it; only a press takes it.
    override var needsPanelToBecomeKey: Bool { false }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        trackingAreas.forEach(removeTrackingArea)
        addTrackingArea(
            NSTrackingArea(
                rect: .zero,
                options: [.mouseEnteredAndExited, .mouseMoved, .activeAlways, .inVisibleRect],
                owner: self))
    }
    override func mouseEntered(with event: NSEvent) { pointed() }
    override func mouseExited(with event: NSEvent) {
        NSCursor.arrow.set()
        pointed()
    }
    override func mouseMoved(with event: NSEvent) {
        let corner = SightLayout.corner(
            at: convert(event.locationInWindow, from: nil), of: bounds.size)
        switch corner.map({ ($0.x, $0.y) }) {
        case (0, 0)?: NSCursor.frameResize(position: .bottomLeft, directions: .all).set()
        case (1, 0)?: NSCursor.frameResize(position: .bottomRight, directions: .all).set()
        case (0, 1)?: NSCursor.frameResize(position: .topLeft, directions: .all).set()
        case (1, 1)?: NSCursor.frameResize(position: .topRight, directions: .all).set()
        default: NSCursor.arrow.set()
        }
    }

    override func mouseDown(with event: NSEvent) {
        let at = convert(event.locationInWindow, from: nil)
        isDragging = false
        down = (
            event, SightLayout.corner(at: at, of: bounds.size), window?.frame ?? frame, pointer()
        )
    }

    override func mouseDragged(with event: NSEvent) {
        guard let down else { return }
        let now = pointer()
        let moved = CGVector(dx: now.x - down.at.x, dy: now.y - down.at.y)
        guard isDragging || hypot(moved.dx, moved.dy) >= 2 else { return }
        isDragging = true
        guard let corner = down.corner else {
            // From here on the Mac has the drag, and tells of its end by the window's place alone.
            self.down = nil
            return carry(down.event)
        }
        let wide = SightLayout.dragged(
            down.frame, corner: corner, by: moved, ratio: down.frame.width / down.frame.height)
        act(.sized(to: wide, still: CGPoint(x: 1 - corner.x, y: 1 - corner.y)))
    }

    override func mouseUp(with event: NSEvent) {
        guard down != nil else { return }
        down = nil
        if isDragging { act(.settled) } else { pressed() }
        isDragging = false
    }

    /// Where the pointer is on the picture, from 0,0 at the bottom left to 1,1: that point stays.
    private func still(_ event: NSEvent) -> CGPoint {
        let at = convert(event.locationInWindow, from: nil)
        guard bounds.width > 0, bounds.height > 0 else { return CGPoint(x: 0.5, y: 0.5) }
        return CGPoint(
            x: min(max(at.x / bounds.width, 0), 1), y: min(max(at.y / bounds.height, 0), 1))
    }

    override func magnify(with event: NSEvent) {
        act(.scaled(by: max(1 + event.magnification, 0.2), still: still(event)))
    }

    override func scrollWheel(with event: NSEvent) {
        // What runs on after the fingers left would size it past what they asked for.
        guard event.momentumPhase.isEmpty else { return }
        let up =
            event.isDirectionInvertedFromDevice ? -event.scrollingDeltaY : event.scrollingDeltaY
        guard let by = Self.scale(up, isPrecise: event.hasPreciseScrollingDeltas) else { return }
        act(.scaled(by: by, still: still(event)))
    }

    /// Away from the person is larger, for two fingers and for a wheel, however the Mac is set to
    /// scroll. A wheel's notch is a tenth.
    static func scale(_ up: CGFloat, isPrecise: Bool) -> CGFloat? {
        guard up != 0 else { return nil }
        return isPrecise ? exp(up * 0.004) : up > 0 ? 1.1 : 1 / 1.1
    }
}
