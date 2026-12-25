import AppKit
import WebKit

/// The panel's window: over whatever app the person is in, a full-screen one too, with the keyboard
/// but without making Squurl the app in front. That app stays active, so the keys go back to it, to
/// the very field they came from, the moment the panel is gone.
package final class AnyAppPanel: NSPanel {
    /// As the page is laid out (`PANEL` in packages/app/src/any-app), in its own pixels. The window
    /// keeps this size, times `pageZoom`; the glass in it is as tall as what it holds.
    nonisolated static let size = NSSize(width: 720, height: 440)
    /// `--sq-radius-float` in tokens.css.
    nonisolated static let radius: CGFloat = 20

    /// False from the moment something was copied: the panel is still seen and takes no key.
    var takesKeys = true
    /// Told when the person asks for it to go in a way the page does not hear.
    var dismiss: (@MainActor () -> Void)?
    /// The keys pressed since the panel has the keyboard, in order, for as long as the page cannot take
    /// them; nil once it does. A person types on right after the shortcut.
    private(set) var held: [NSEvent]?
    /// The keys that went down here. One that repeats and did not is the shortcut's own.
    private var down: Set<UInt16> = []
    /// When the person last did something here.
    private(set) var touched = ContinuousClock.now

    /// The page; none in the moment before it is made.
    private(set) var webView: ShellWebView?
    /// How large the page is drawn (`TextSize`): the window and its glass are as much larger.
    private(set) var pageZoom: CGFloat = 1
    private var whole: NSSize {
        NSSize(width: Self.size.width * pageZoom, height: Self.size.height * pageZoom)
    }
    /// How tall the page wants the glass, in its own pixels.
    private var askedHeight = AnyAppPanel.size.height
    /// The Mac's own material, cut to the panel's shape with the page on it. Its top never moves.
    private let glass = NSVisualEffectView()

    init() {
        super.init(
            contentRect: NSRect(origin: .zero, size: Self.size),
            styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        title = "Squurl"
        isReleasedWhenClosed = false
        isRestorable = false
        isExcludedFromWindowsMenu = true
        // Up over a full-screen app, on the Space the person is on, and in no window list.
        level = .floating
        collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .transient, .ignoresCycle]
        // Squurl is not the active app while this is up, and may be hidden.
        hidesOnDeactivate = false
        canHide = false
        animationBehavior = .none
        backgroundColor = .clear
        isOpaque = false
        hasShadow = true

        let content = NSView(frame: NSRect(origin: .zero, size: Self.size))
        contentView = content
        glass.material = .popover
        glass.blendingMode = .behindWindow
        // Always lit: it would else look switched off, as the app it belongs to is not the active one.
        glass.state = .active
        glass.wantsLayer = true
        glass.layer?.cornerRadius = Self.radius
        glass.layer?.masksToBounds = true
        content.addSubview(glass)
        setGlassHeight(Self.size.height)
    }

    func show(page: ShellWebView) {
        webView = page
        page.pageZoom = pageZoom
        glass.addSubview(page)
        setGlassHeight(Self.size.height)
        makeFirstResponder(page)
    }

    func setPageZoom(_ zoom: CGFloat) {
        guard zoom != pageZoom else { return }
        pageZoom = zoom
        setContentSize(whole)
        glass.layer?.cornerRadius = Self.radius * zoom
        webView?.pageZoom = zoom
        setGlassHeight(askedHeight)
    }

    /// The glass is `height` of the page's pixels tall from the window's top; the page stays where it
    /// is and is cut there.
    func setGlassHeight(_ height: CGFloat) {
        askedHeight = min(max(height, 60), Self.size.height)
        let tall = askedHeight * pageZoom
        glass.frame = NSRect(x: 0, y: whole.height - tall, width: whole.width, height: tall)
        webView?.frame = NSRect(
            x: 0, y: tall - whole.height, width: whole.width, height: whole.height)
        invalidateShadow()
    }
    var glassHeight: CGFloat { glass.frame.height }

    /// Where the glass is on the screen: outside it is the app underneath, also where the window goes
    /// on, clear, below the glass.
    var glassOnScreen: NSRect {
        convertToScreen(glass.convert(glass.bounds, to: nil))
    }

    package override var canBecomeKey: Bool { takesKeys }
    package override var canBecomeMain: Bool { false }
    /// An unseen run's panel stays where it is put, as `ShellWindow` does.
    package override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect {
        frameRect
    }

    // MARK: Keys

    /// From now on keys are kept, in order, until `handOverKeys`.
    func holdKeys() {
        held = []
        down = []
        touched = .now
    }

    /// The page's field is empty and has the caret: what was typed for it so far, then the rest as it
    /// comes. As the same events, so that an input method and a dead key see what they always do.
    func handOverKeys() {
        guard let keys = held else { return }
        held = nil
        for key in keys {
            let command = !key.modifierFlags.isDisjoint(with: [.command, .control])
            if command, key.type == .keyDown, performKeyEquivalent(with: key) { continue }
            super.sendEvent(key)
        }
    }

    func dropKeys() { held = nil }

    package override func sendEvent(_ event: NSEvent) {
        switch event.type {
        case .keyDown:
            touched = .now
            guard !isShortcutStillDown(event) else { return }
            guard held != nil else { break }
            // No page to leave it to yet, or ever.
            if event.keyCode == 53 { dismiss?() } else { hold(event) }
            return
        case .keyUp where held != nil:
            return hold(event)
        case .leftMouseDown, .rightMouseDown, .otherMouseDown:
            touched = .now
            // Below the glass the window goes on, clear: the person sees, and means, the app there.
            guard glass.frame.contains(event.locationInWindow) else {
                dismiss?()
                return
            }
        default: break
        }
        super.sendEvent(event)
    }

    /// The person still holds the shortcut's key: without its modifiers it types.
    private func isShortcutStillDown(_ event: NSEvent) -> Bool {
        if event.isARepeat { return !down.contains(event.keyCode) }
        down.insert(event.keyCode)
        return false
    }

    /// More than anyone types meanwhile is a key held down, and lost.
    private func hold(_ event: NSEvent) {
        if let held, held.count < 400 { self.held = held + [event] }
    }

    /// The person sees another app's menu bar, so no key may reach Squurl's: ⌘Q here would quit it
    /// out of sight. The editing keys act on the field, the page gets the others, and there they end.
    package override func performKeyEquivalent(with event: NSEvent) -> Bool {
        let flags = event.modifierFlags.intersection([.command, .shift, .option, .control])
        if flags.contains(.command), isShortcutStillDown(event) { return true }
        let key = event.charactersIgnoringModifiers?.lowercased() ?? ""
        if flags == .command, key == "w" {
            dismiss?()
            return true
        }
        if held != nil {
            // Without ⌘ it comes to `sendEvent` next.
            if flags.contains(.command) { hold(event) }
            return flags.contains(.command)
        }
        if flags == .command || flags == [.command, .shift],
            let edit = Self.edits[(flags == .command ? "" : "⇧") + key]
        {
            webView?.tryToPerform(edit, with: nil)
            return true
        }
        if super.performKeyEquivalent(with: event) { return true }
        return flags.contains(.command)
    }

    private static let edits: [String: Selector] = [
        "x": #selector(NSText.cut(_:)), "c": #selector(NSText.copy(_:)),
        "v": #selector(NSText.paste(_:)), "a": #selector(NSResponder.selectAll(_:)),
        "z": Selector(("undo:")), "⇧z": Selector(("redo:")),
    ]

    /// In the middle, with its top a fifth of the way down, as the Mac's own search: `screen` without
    /// its menu bar and Dock. Whole on a screen smaller than it, as far as there is room.
    nonisolated static func place(on screen: CGRect, size: CGSize = AnyAppPanel.size) -> CGRect {
        let top = min(screen.height * 0.2, max(0, screen.height - size.height) / 2)
        return CGRect(
            x: (screen.midX - size.width / 2).rounded(),
            y: (screen.maxY - top - size.height).rounded(), width: size.width, height: size.height)
    }
}

/// Who sees the panel.
@MainActor
package protocol PanelStage {
    /// Puts the panel up with the keyboard, clear and out of the mouse's way until the page has drawn.
    func raise(_ panel: AnyAppPanel)
    /// Gives the keyboard back to the app underneath; the panel is still seen.
    func giveBackKeys(_ panel: AnyAppPanel)
    func show(_ panel: AnyAppPanel)
    /// Clear, and out of the mouse's way.
    func clear(_ panel: AnyAppPanel)
    /// The person can still see the panel and do something with it. One that is on no screen any more,
    /// or behind a locked one, would have their keys and never be found.
    func isWithPerson(_ panel: AnyAppPanel) -> Bool
}

/// The person at this Mac.
@MainActor
package struct PersonsStage: PanelStage {
    /// Nil in anything but a person's copy.
    package static func ofPersonsCopy() -> PersonsStage? {
        PersonsCopy.isThis ? PersonsStage() : nil
    }
    private init() {}

    package func raise(_ panel: AnyAppPanel) {
        // The screen with the active app's menu bar, where the person's keys go.
        if let screen = NSScreen.main ?? NSScreen.screens.first {
            panel.setFrame(
                AnyAppPanel.place(on: screen.visibleFrame, size: panel.frame.size), display: false)
        }
        clear(panel)
        panel.orderFrontRegardless()
        panel.makeKey()
    }

    package func giveBackKeys(_ panel: AnyAppPanel) {
        // Only a window that goes away gives the keys back; put up again at once, before the screen is
        // next drawn, it never seems to have gone.
        panel.orderOut(nil)
        panel.orderFrontRegardless()
    }

    package func show(_ panel: AnyAppPanel) {
        panel.alphaValue = 1
        panel.ignoresMouseEvents = false
    }

    package func clear(_ panel: AnyAppPanel) {
        panel.alphaValue = 0
        panel.ignoresMouseEvents = true
    }

    /// Without the keyboard and untouched for this long it was never the person's: AppKit tells when a
    /// window loses the keyboard, not when it never got it.
    static let untouched: Duration = .seconds(5)

    package func isWithPerson(_ panel: AnyAppPanel) -> Bool {
        guard panel.isKeyWindow || ContinuousClock.now - panel.touched < Self.untouched,
            NSScreen.screens.contains(where: { $0.frame.intersects(panel.glassOnScreen) })
        else { return false }
        let session = CGSessionCopyCurrentDictionary() as? [String: Any]
        return session?["CGSSessionScreenIsLocked"] as? Bool != true
            && session?[kCGSessionOnConsoleKey as String] as? Bool != false
    }
}

/// Nobody: every test, `just smoke` and `just pictures`. The panel is drawn as those runs' window is
/// (`UnseenWindow`), clear and past the screens' edge, and never asks for the keyboard or the mouse.
@MainActor
package struct UnseenStage: PanelStage {
    package func raise(_ panel: AnyAppPanel) {
        panel.takesKeys = false
        UnseenWindow.orderIn(panel)
    }
    package func giveBackKeys(_ panel: AnyAppPanel) {}
    package func show(_ panel: AnyAppPanel) {}
    package func clear(_ panel: AnyAppPanel) {}
    package func isWithPerson(_ panel: AnyAppPanel) -> Bool { true }
}
