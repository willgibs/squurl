import AppKit
import OSLog
import SquurlModels
import WebKit

/// Squurl from any app: one key puts the panel over whatever the person is doing and takes it away
/// again. It has a web view and a bridge of its own, which can do less than the window's: read the
/// library, copy, hand over a drag, and open an item in the window.
///
/// The page is made the first time it is asked for and kept for a while after each use, so that the
/// next opening is only a redraw; then it is let go of, with its memory.
@MainActor
final class AnyAppController: NSObject {
    /// What the panel needs from the app around it; a stand-in in tests.
    struct Surroundings {
        var url: URL
        var isAllowedOrigin: @MainActor (WKSecurityOrigin) -> Bool
        var configuration: @MainActor (ShellBridge) -> WKWebViewConfiguration
        var resolver: any MediaResolver
        var effects: @MainActor () -> any HostEffects
        var preferences: @MainActor () -> [String: String]
        /// Opens a session on the library for one panel.
        var connect: @MainActor () -> PanelSession?
        /// Shows an item in Squurl's own window, which comes forward.
        var showItem: @MainActor (String) -> Void
    }

    /// How long the page is kept after the panel was last seen.
    static let keep: Duration = .seconds(600)
    /// "Copied" is read in this time, and the panel is not in the way of the paste.
    static let saysCopied: Duration = .milliseconds(500)
    /// The panel is shown by then, drawn or not: a page that is there, and one that is still loading.
    static let warmLimit: Duration = .milliseconds(400)
    static let coldLimit: Duration = .seconds(2)

    let surroundings: Surroundings
    let stage: any PanelStage
    var keep = AnyAppController.keep
    private(set) var made: Made?
    private(set) var state = State.away
    /// From the key to the panel being seen, the last time, and whether its page had to be made first.
    private(set) var lastOpening: (took: Duration, cold: Bool)?
    /// The page tells it can hear before it is sent anything.
    private var pageListens = false
    private var pressedAt = ContinuousClock.now
    private var wasCold = false
    private var due: Task<Void, Never>?
    /// Whether the mouse button is still down.
    var buttonHeld: () -> Bool = { NSEvent.pressedMouseButtons & 1 == 1 }
    /// The keyboard went elsewhere while the pointer had a picture.
    private var lostKeys = false
    private let log = Logger(subsystem: "com.squurl.app", category: "any-app")

    enum State: Equatable {
        case away
        /// Up, and clear until the page has drawn.
        case opening
        case open
        /// A picture is on its way out. `aside` once it has left the panel, which is then out of the
        /// way: what the person drops on is most often right under it.
        case dragging(aside: Bool)
        /// Says "Copied", without the keyboard.
        case copied
    }

    /// The panel with all that belongs to it.
    @MainActor
    final class Made {
        let panel: AnyAppPanel
        let bridge: ShellBridge
        let native: NativeCommands
        let session: PanelSession?
        init(
            panel: AnyAppPanel, bridge: ShellBridge, native: NativeCommands, session: PanelSession?
        ) {
            (self.panel, self.bridge, self.native, self.session) = (panel, bridge, native, session)
        }
    }

    init(_ surroundings: Surroundings, stage: any PanelStage) {
        self.surroundings = surroundings
        self.stage = stage
    }

    // MARK: The key

    /// The key was pressed: up, or away again.
    func toggle() {
        switch state {
        case .away, .copied: open()
        case .opening, .open: close()
        // A drag has the panel until it ends; one whose end was never told does not keep the key.
        case .dragging: if !buttonHeld() { close() }
        }
    }

    func open() {
        if state == .copied { close() }
        guard state == .away else { return }
        pressedAt = .now
        due?.cancel()
        wasCold = made == nil
        let made = self.made ?? make()
        self.made = made
        state = .opening
        lostKeys = false
        made.panel.takesKeys = true
        made.panel.ignoresMouseEvents = false
        stage.raise(made.panel)
        made.panel.makeFirstResponder(made.panel.webView)
        if pageListens { made.bridge.emit("shell.anyAppOpened") }
        after(wasCold ? Self.coldLimit : Self.warmLimit) { $0.shown() }
    }

    /// The page has drawn what it opens with, or the limit has passed.
    private func shown() {
        guard state == .opening, let made else { return }
        due?.cancel()
        state = .open
        stage.show(made.panel)
        lastOpening = (ContinuousClock.now - pressedAt, wasCold)
        log.notice("shown after \(ContinuousClock.now - self.pressedAt), cold: \(self.wasCold)")
    }

    func close() {
        guard state != .away, let made else { return }
        state = .away
        made.panel.orderOut(nil)
        after(keep) { $0.letGo() }
    }

    // MARK: Copied

    /// The keyboard goes back at once, so that a paste right after Return lands where it is meant to;
    /// the panel is seen for a moment more.
    private func copied() {
        guard state == .open, let made else { return }
        state = .copied
        made.panel.takesKeys = false
        made.panel.ignoresMouseEvents = true
        stage.giveBackKeys(made.panel)
        after(Self.saysCopied) { $0.close() }
    }

    // MARK: A drag

    func dragMoved(to point: NSPoint) {
        guard case .dragging(aside: false) = state, let panel = made?.panel,
            !panel.glassOnScreen.contains(point)
        else { return }
        state = .dragging(aside: true)
        panel.alphaValue = 0
        panel.ignoresMouseEvents = true
    }

    func dragBegan() {
        guard state == .open else { return }
        state = .dragging(aside: false)
    }

    /// Dropped: gone. Given up: back as it was, unless the person has gone on to something else.
    func dragEnded(_ operation: NSDragOperation) {
        guard case .dragging = state, let panel = made?.panel else { return }
        state = .open
        guard operation.isEmpty, !lostKeys else { return close() }
        panel.ignoresMouseEvents = false
        stage.show(panel)
    }

    // MARK: Making it, and letting go

    private func make() -> Made {
        pageListens = false
        let session = surroundings.connect()
        let bridge = ShellBridge(
            commandHandler: session?.handler ?? CoreConnection.commandHandler(nil),
            isAllowedOrigin: surroundings.isAllowedOrigin)
        let webView = ShellWebView(
            frame: .zero, configuration: surroundings.configuration(bridge))
        webView.setValue(false, forKey: "drawsBackground")
        webView.underPageBackgroundColor = .clear
        webView.allowsMagnification = false
        webView.navigationDelegate = self
        webView.dragStep = { [weak self] step in
            switch step {
            case .began: self?.dragBegan()
            case .moved(let point): self?.dragMoved(to: point)
            case .ended(let operation): self?.dragEnded(operation)
            }
        }
        bridge.attach(to: webView)
        let native = NativeCommands(
            webView: webView, resolver: surroundings.resolver, effects: surroundings.effects())
        native.registerForPanel(on: bridge)
        let panel = AnyAppPanel(webView: webView)
        panel.delegate = self
        panel.dismiss = { [weak self] in self?.close() }
        register(on: bridge)
        session?.forward(to: bridge)
        webView.load(URLRequest(url: surroundings.url))
        return Made(panel: panel, bridge: bridge, native: native, session: session)
    }

    private func register(on bridge: ShellBridge) {
        bridge.register("shell.anyAppReady") { [weak self, weak bridge] _ in
            guard let self else { return "null" }
            pageListens = true
            made?.panel.pageHearsEscape = true
            if state == .opening { bridge?.emit("shell.anyAppOpened") }
            return "null"
        }
        bridge.register("shell.anyAppHeight") { [weak self] payload in
            let height = try ShellPayload.decode(Height.self, payload).height
            guard height.isFinite else { throw BridgeError.badRequest("height is a number") }
            self?.made?.panel.setGlassHeight(height)
            return "null"
        }
        bridge.register("shell.anyAppDrawn") { [weak self] _ in
            self?.shown()
            return "null"
        }
        bridge.register("shell.anyAppClose") { [weak self] _ in
            self?.close()
            return "null"
        }
        bridge.register("shell.anyAppCopied") { [weak self] _ in
            self?.copied()
            return "null"
        }
        bridge.register("shell.anyAppShow") { [weak self] payload in
            let id = try HostInput.itemID(ShellPayload.decode(HostInput.Item.self, payload).itemId)
            self?.close()
            self?.surroundings.showItem(id)
            return "null"
        }
        // Read only: the panel keeps no choice of its own.
        bridge.register("shell.loadPreferences") { [weak self] _ in
            ShellPayload.encode(["values": self?.surroundings.preferences() ?? [:]])
        }
    }

    struct Height: Decodable { var height: Double }

    /// Ends the page and its session. Not while the page owes an answer to a batch of events: a web
    /// view that goes then can take the app with it (docs/notes/shell-and-webkit.md).
    func letGo() {
        guard state == .away, let made else { return }
        guard !made.bridge.isDelivering else { return after(.seconds(1)) { $0.letGo() } }
        due?.cancel()
        self.made = nil
        pageListens = false
        made.session?.end()
        made.bridge.invalidate()
        made.panel.webView.configuration.userContentController.removeAllScriptMessageHandlers()
        made.panel.delegate = nil
        made.panel.close()
        log.notice("the page is let go of")
    }

    /// The app quits.
    func tearDown() {
        due?.cancel()
        if state != .away { close() }
        due?.cancel()
        made?.session?.end()
        made?.bridge.invalidate()
    }

    /// One thing is due at a time: the limit to be shown, the end of "Copied", or letting go.
    private func after(_ time: Duration, _ then: @escaping @MainActor (AnyAppController) -> Void) {
        due?.cancel()
        due = Task { [weak self] in
            try? await Task.sleep(for: time)
            guard !Task.isCancelled, let self else { return }
            then(self)
        }
    }
}

extension AnyAppController: NSWindowDelegate {
    /// The person clicked elsewhere or went to another app: away, as the Mac's own search goes.
    func windowDidResignKey(_ notification: Notification) {
        switch state {
        case .opening, .open: close()
        case .dragging: lostKeys = true
        case .away, .copied: break
        }
    }
}

extension AnyAppController: WKNavigationDelegate {
    func webView(
        _ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction
    ) async -> WKNavigationActionPolicy {
        // The panel's own page and nothing else.
        navigationAction.request.url == surroundings.url ? .allow : .cancel
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        log.error("the page of the panel ended")
        if state != .away { close() }
        letGo()
    }
}

extension NativeCommands {
    /// What the panel's page may ask of the Mac: copying, and handing over a drag.
    func registerForPanel(on bridge: ShellBridge) {
        bridge.register("shell.copyText") { [weak self] in try self?.copyText($0) ?? "null" }
        bridge.register("shell.copyPicture") { [weak self] in
            try await self?.copyPicture($0) ?? "null"
        }
        bridge.register("shell.beginFileDrag") { [weak self] in
            try await self?.beginFileDrag($0) ?? "null"
        }
    }
}
