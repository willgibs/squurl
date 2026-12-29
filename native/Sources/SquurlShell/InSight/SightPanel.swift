import AppKit
import SquurlModels

/// A window with one picture in it, or the stand-in for one.
@MainActor
package protocol SightWindow: AnyObject {
    /// Stands, is dimmed and takes clicks as `sight` says.
    func update(_ sight: Sight)
    /// In front of the others, without the keyboard.
    func comeForward()
    /// Whether what can move does.
    func move(_ on: Bool)
    func close()
}

/// Who sees the pictures.
@MainActor
package protocol SightStage {
    var pointer: CGPoint { get }
    /// The screens without their menu bars and Docks.
    var rooms: [CGRect] { get }
    func window(
        _ sight: Sight, _ picture: SightPicture, act: @escaping @MainActor (SightAct) -> Void
    ) -> any SightWindow
}

/// Nobody: every test, `just smoke` and `just pictures`. No window is made at all; what one would have
/// been told is kept.
@MainActor
package final class UnseenSights: SightStage {
    package final class Window: SightWindow {
        package private(set) var sight: Sight
        package private(set) var isClosed = false
        package private(set) var cameForward = 0
        package private(set) var moves = false
        package let picture: SightPicture
        package let act: @MainActor (SightAct) -> Void

        init(
            _ sight: Sight, _ picture: SightPicture, _ act: @escaping @MainActor (SightAct) -> Void
        ) {
            (self.sight, self.picture, self.act) = (sight, picture, act)
        }
        package func update(_ sight: Sight) { self.sight = sight }
        package func comeForward() { cameForward += 1 }
        package func move(_ on: Bool) { moves = on }
        package func close() { isClosed = true }

        /// What the person would see of it under the pointer, twice as large as its points; nil where the
        /// picture cannot be read. No window is made for it either.
        package func drawn(in appearance: NSAppearance) async -> NSImage? {
            let size = sight.frame.size
            guard let image = await picture.drawn(edge: Int(max(size.width, size.height) * 2)),
                let rep = NSBitmapImageRep(
                    bitmapDataPlanes: nil, pixelsWide: Int(size.width * 2),
                    pixelsHigh: Int(size.height * 2), bitsPerSample: 8, samplesPerPixel: 4,
                    hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0,
                    bitsPerPixel: 0)
            else { return nil }
            rep.size = size
            let view = SightPictureView(frame: CGRect(origin: .zero, size: size))
            view.show(image)
            view.layoutSubtreeIfNeeded()
            let place = SightLayout.controls(of: sight.frame, in: sight.frame)
            let controls = SightControlsView(frame: CGRect(origin: .zero, size: place.size))
            controls.appearance = appearance
            controls.show(.all, of: sight)
            controls.layoutSubtreeIfNeeded()
            guard let context = NSGraphicsContext(bitmapImageRep: rep),
                let over = controls.bitmapImageRepForCachingDisplay(in: controls.bounds)
            else { return nil }
            controls.cacheDisplay(in: controls.bounds, to: over)
            NSGraphicsContext.saveGraphicsState()
            defer { NSGraphicsContext.restoreGraphicsState() }
            NSGraphicsContext.current = context
            view.layer?.render(in: context.cgContext)
            over.draw(
                in: place.offsetBy(dx: -sight.frame.minX, dy: -sight.frame.minY), from: .zero,
                operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
            let drawn = NSImage(size: size)
            drawn.addRepresentation(rep)
            return drawn
        }
    }

    package var pointer = CGPoint(x: 400, y: 300)
    package var rooms = [CGRect(x: 0, y: 0, width: 1512, height: 945)]
    package private(set) var windows: [Window] = []
    package init() {}

    package func window(
        _ sight: Sight, _ picture: SightPicture, act: @escaping @MainActor (SightAct) -> Void
    ) -> any SightWindow {
        let window = Window(sight, picture, act)
        windows.append(window)
        return window
    }
}

/// The person at this Mac.
@MainActor
package struct PersonsSights: SightStage {
    /// Nil in anything but a person's copy.
    package static func ofPersonsCopy() -> PersonsSights? {
        PersonsCopy.isThis ? PersonsSights() : nil
    }
    private init() {}

    package var pointer: CGPoint { NSEvent.mouseLocation }
    package var rooms: [CGRect] { NSScreen.screens.map(\.visibleFrame) }
    package func window(
        _ sight: Sight, _ picture: SightPicture, act: @escaping @MainActor (SightAct) -> Void
    ) -> any SightWindow {
        SightPanel(sight, picture, act: act)
    }
}

/// The real one: over every app, Space and full-screen app, and never the reason that Squurl becomes the
/// app in front. It has the keyboard only after a press on it.
private final class SightPanel: NSPanel, SightWindow {
    private let view: SightPictureView
    private let picture: SightPicture
    private let controls: SightControlsPanel
    private var sight: Sight
    private let act: (SightAct) -> Void

    /// The pixels its picture was last read for.
    private var edge = 0
    private var reading: Task<Void, Never>?
    private var resting: Task<Void, Never>?
    private var leaving: Task<Void, Never>?
    private var wantsMotion = false
    private var isGone = false

    init(_ sight: Sight, _ picture: SightPicture, act: @escaping (SightAct) -> Void) {
        (self.sight, self.picture, self.act) = (sight, picture, act)
        view = SightPictureView(frame: NSRect(origin: .zero, size: sight.frame.size))
        controls = SightControlsPanel(name: sight.name, act: act)
        super.init(
            contentRect: sight.frame, styleMask: [.borderless, .nonactivatingPanel],
            backing: .buffered, defer: false)
        Self.float(self)
        title = sight.name
        becomesKeyOnlyIfNeeded = true
        delegate = self
        contentView = view
        view.act = act
        view.pointed = { [weak self] in self?.pointerMayBeHere() }
        view.pressed = { [weak self] in self?.makeKey() }
        view.carry = { [weak self] in self?.performDrag(with: $0) }
        view.setAccessibilityLabel(sight.name)
        view.setAccessibilityCustomActions(
            [
                ("Dim", SightAct.dim), ("Let Clicks Through", .letClicksThrough),
                ("Larger", .scaled(by: 1.1, still: CGPoint(x: 0.5, y: 0.5))),
                ("Smaller", .scaled(by: 1 / 1.1, still: CGPoint(x: 0.5, y: 0.5))),
                ("Close", .close),
            ].map { name, what in
                NSAccessibilityCustomAction(name: name) {
                    act(what)
                    return true
                }
            })
        controls.pointed = { [weak self] in self?.pointerMayBeHere() }
        alphaValue = 0
        update(sight)
        reading = Task { [weak self] in
            await self?.read()
            guard let self, !isGone else { return }
            orderFrontRegardless()
            addChildWindow(controls, ordered: .above)
            fade(self, to: CGFloat(self.sight.left) / 100)
            showControls()
        }
    }

    /// What both windows of a picture are.
    static func float(_ panel: NSPanel) {
        panel.isReleasedWhenClosed = false
        panel.isRestorable = false
        panel.isExcludedFromWindowsMenu = true
        panel.level = .floating
        panel.collectionBehavior = [
            .canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle,
        ]
        panel.hidesOnDeactivate = false
        panel.canHide = false
        panel.animationBehavior = .none
        panel.backgroundColor = .clear
        panel.isOpaque = false
        panel.hasShadow = true
        panel.isMovable = true
    }

    override var canBecomeKey: Bool { !sight.letsClicksThrough && !isGone }
    override var canBecomeMain: Bool { false }
    /// It may hang over the screen's edge: a tall page is read by moving it.
    override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect {
        frameRect
    }

    // MARK: As it is told

    func update(_ sight: Sight) {
        let was = self.sight
        self.sight = sight
        if frame != sight.frame {
            let sized = frame.size != sight.frame.size
            setFrame(sight.frame, display: true)
            if sized {
                invalidateShadow()
                readWhenAtRest()
            }
        }
        if was.left != sight.left { fade(self, to: CGFloat(sight.left) / 100) }
        view.setAccessibilityValue(
            sight.left == 100 ? "" : "Dimmed to \(sight.left) percent")
        if was.letsClicksThrough != sight.letsClicksThrough {
            ignoresMouseEvents = sight.letsClicksThrough
            if sight.letsClicksThrough, isKeyWindow { giveBackKeys() }
        }
        showControls()
    }

    func comeForward() {
        guard isVisible else { return }
        orderFrontRegardless()
    }

    func move(_ on: Bool) {
        wantsMotion = on
        // Nothing is played for nobody: a screen that sleeps or is locked shows none of it.
        view.move(on && occlusionState.contains(.visible), picture)
    }

    override func close() {
        guard !isGone else { return }
        isGone = true
        for task in [reading, resting, leaving] { task?.cancel() }
        view.end()
        // The keys are the app's underneath at once; without them it may fade.
        guard isVisible, !isKeyWindow else { return leave() }
        ignoresMouseEvents = true
        controls.orderOut(nil)
        fade(self, to: 0) { [self] in leave() }
    }

    private func leave() {
        controls.close()
        super.close()
    }

    /// Only a window that goes away gives the keys back; put up again at once, before the screen is next
    /// drawn, it never seems to have gone.
    private func giveBackKeys() {
        orderOut(nil)
        orderFrontRegardless()
        if controls.parent == nil { addChildWindow(controls, ordered: .above) }
    }

    private func fade(_ window: NSWindow, to alpha: CGFloat, then: (@MainActor () -> Void)? = nil) {
        NSAnimationContext.runAnimationGroup {
            $0.duration = 0.16
            window.animator().alphaValue = alpha
        } completionHandler: {
            MainActor.assumeIsolated { then?() }
        }
    }

    // MARK: Its picture

    private var pixels: Int {
        Int((max(frame.width, frame.height) * (screen?.backingScaleFactor ?? 2)).rounded(.up))
    }

    private func read() async {
        let wanted = pixels
        guard edge == 0 || picture.hasMore(than: edge, for: wanted) else { return }
        guard let image = await picture.drawn(edge: wanted), !isGone, !Task.isCancelled else {
            return
        }
        edge = wanted
        if !view.isMoving { view.show(image) }
        invalidateShadow()
    }

    /// Read anew for a larger window, once it stays as it is.
    private func readWhenAtRest() {
        resting?.cancel()
        resting = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(200))
            if !Task.isCancelled { await self?.read() }
        }
    }

    // MARK: The controls

    private func pointerMayBeHere() {
        leaving?.cancel()
        if hasPointer { return showControls() }
        // A little later: between the picture and controls that stand beside it is a gap.
        leaving = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(250))
            if !Task.isCancelled { self?.showControls() }
        }
    }

    private var hasPointer: Bool {
        let at = NSEvent.mouseLocation
        return frame.contains(at) || (controls.isShown && controls.frame.contains(at))
    }

    /// Under the pointer, and while it has the keyboard; the handle for as long as clicks go through.
    private func showControls() {
        guard !isGone, isVisible else { return }
        let rooms = NSScreen.screens.map(\.visibleFrame)
        guard let room = SightLayout.room(of: frame, among: rooms) else { return }
        controls.show(
            sight.letsClicksThrough ? .handle : hasPointer || isKeyWindow ? .all : nil,
            of: sight, in: room)
    }

    // MARK: Keys

    override func keyDown(with event: NSEvent) {
        guard let what = Self.meaning(of: event) else { return super.keyDown(with: event) }
        act(what)
    }

    /// The person may see another app's menu bar, so no key reaches Squurl's then: ⌘Q here would quit it
    /// out of sight.
    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        if let what = Self.meaning(of: event), event.modifierFlags.contains(.command) {
            act(what)
            return true
        }
        if NSApplication.shared.isActive { return super.performKeyEquivalent(with: event) }
        return event.modifierFlags.contains(.command)
    }

    /// The letter as a shortcut has it: on a keyboard that writes another alphabet, the Latin one.
    private static func meaning(of event: NSEvent) -> SightAct? {
        let plain = event.charactersIgnoringModifiers?.lowercased() ?? ""
        let latin = event.characters(byApplyingModifiers: .command)?.lowercased() ?? ""
        return SightAct.by(plain, event.modifierFlags) ?? SightAct.by(latin, event.modifierFlags)
    }
}

extension SightPanel: NSWindowDelegate {
    func windowDidBecomeKey(_ notification: Notification) { showControls() }
    func windowDidResignKey(_ notification: Notification) { showControls() }

    func windowDidMove(_ notification: Notification) {
        guard !isGone, frame.origin != sight.frame.origin else { return }
        act(.moved(frame.origin))
        resting?.cancel()
        // The Mac tells of each step of a drag and not of its end.
        resting = Task { [weak self] in
            repeat {
                try? await Task.sleep(for: .milliseconds(200))
            } while !Task.isCancelled
                && NSEvent.pressedMouseButtons & 1 == 1
            guard !Task.isCancelled else { return }
            self?.act(.settled)
            await self?.read()
        }
    }

    func windowDidChangeBackingProperties(_ notification: Notification) { readWhenAtRest() }
    func windowDidChangeOcclusionState(_ notification: Notification) { move(wantsMotion) }
}

/// The controls have a window of their own over the picture's: they stay as they are while the picture is
/// dimmed, one of them can be pressed while clicks go through the picture, and beside a tiny picture they
/// have room.
private final class SightControlsPanel: NSPanel {
    var pointed: () -> Void = {}
    private let view = SightControlsView(frame: .zero)
    private let name: String
    private(set) var isShown = false

    init(name: String, act: @escaping (SightAct) -> Void) {
        self.name = name
        super.init(
            contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered,
            defer: false)
        SightPanel.float(self)
        isMovable = false
        allowsToolTipsWhenApplicationIsInactive = true
        contentView = view
        alphaValue = 0
        ignoresMouseEvents = true
        view.pointed = { [weak self] in self?.pointed() }
        view.act = act
    }

    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }
    override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect {
        frameRect
    }

    /// Nil shows none of them.
    func show(_ what: SightControlsView.Shown?, of sight: Sight, in room: CGRect) {
        if let what {
            let place =
                what == .handle
                ? SightLayout.handle(of: sight.frame, in: room)
                : SightLayout.controls(of: sight.frame, in: room)
            if frame != place { setFrame(place, display: true) }
            view.show(what, of: sight)
            invalidateShadow()
        }
        guard isShown != (what != nil) else { return }
        isShown = what != nil
        ignoresMouseEvents = !isShown
        // What cannot be seen is not there for VoiceOver either: the picture's own actions are.
        view.setAccessibilityHidden(!isShown)
        NSAnimationContext.runAnimationGroup {
            $0.duration = 0.12
            animator().alphaValue = isShown ? 1 : 0
        }
    }
}
