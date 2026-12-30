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
package final class AnyAppController: NSObject {
    /// What the panel needs from the app around it; a stand-in in tests.
    struct Surroundings {
        var url: URL
        var isAllowedOrigin: @MainActor (WKSecurityOrigin) -> Bool
        /// For a page on this bridge, with these for its pictures.
        var configuration: @MainActor (ShellBridge, any MediaResolver) -> WKWebViewConfiguration
        var resolver: any MediaResolver
        var effects: @MainActor () -> any HostEffects
        var preferences: @MainActor () -> [String: String]
        /// Opens a session on the library for one panel.
        var connect: @MainActor () -> PanelSession?
        /// Shows an item in Squurl's own window, which comes forward.
        var showItem: @MainActor (String) -> Void
        /// How large the interface is drawn, asked each time the panel comes.
        var textSize: @MainActor () -> TextSize = { .standard }
        /// Keeps items in sight; nil where that is not to be had.
        var keepInSight: @MainActor ([String]) async throws -> SightController.Kept? = { _ in nil }
    }

    /// How long the page is kept after the panel was last seen.
    static let keep: Duration = .seconds(600)
    /// "Copied" is read in this time, and the panel is not in the way of the paste.
    static let saysCopied: Duration = .milliseconds(500)
    /// The panel is shown by then, drawn or not: a page that is there, and one that is still loading.
    static let warmLimit: Duration = .milliseconds(400)
    static let coldLimit: Duration = .seconds(2)
    /// How often the panel looks whether it is still the person's, while it is up.
    static let look: Duration = .milliseconds(250)
    /// A drag ends this long after the button came up, told or not: the app it was let go on may hang,
    /// and the keyboard is the clear panel's until then.
    static let dragEnds: Duration = .milliseconds(1500)

    let surroundings: Surroundings
    package let stage: any PanelStage
    var keep = AnyAppController.keep
    package private(set) var made: Made?
    package private(set) var state = State.away
    /// From the key to the panel being seen, the last time, and whether its page had to be made first.
    package private(set) var lastOpening: (took: Duration, cold: Bool)?
    /// The page tells it can hear before it is sent anything.
    private var pageListens = false
    /// The page's session is on a library that is not open any more, or found none.
    private var isOutdated = false
    private var pressedAt = ContinuousClock.now
    private var wasCold = false
    private var due: Task<Void, Never>?
    /// Whether the mouse button is still down.
    var buttonHeld: () -> Bool = { NSEvent.pressedMouseButtons & 1 == 1 }
    /// When the button was first seen up in this drag.
    private var releasedAt: ContinuousClock.Instant?
    /// The person went on to something else while the pointer had a picture.
    private var lostKeys = false
    /// The panel a drag began in, which has to outlast it: its web view is the drag's source.
    private var carried: Made?
    private var watching: Task<Void, Never>?
    private var handing: Task<Void, Never>?
    /// Without a visible window the app may be put to nap, and the panel is clear at first.
    private var awake: (any NSObjectProtocol)?
    /// Squurl is quitting: no panel comes up over a library that is closing.
    private var over = false
    private let log = Logger(subsystem: "com.squurl.app", category: "any-app")

    package enum State: Equatable {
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
    package final class Made {
        package let panel: AnyAppPanel
        package let webView: ShellWebView
        let bridge: ShellBridge
        let native: NativeCommands
        let session: PanelSession?
        init(
            panel: AnyAppPanel, webView: ShellWebView, bridge: ShellBridge, native: NativeCommands,
            session: PanelSession?
        ) {
            (self.panel, self.webView, self.bridge) = (panel, webView, bridge)
            (self.native, self.session) = (native, session)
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
        case .dragging: if !buttonHeld() { giveUpDrag() }
        }
    }

    func open() {
        if state == .copied { close() }
        guard state == .away, !over else { return }
        if isOutdated { letGo() }
        pressedAt = .now
        due?.cancel()
        wasCold = made == nil || !pageListens
        // The panel comes first, and with it the keyboard: a page takes a moment to make, and what is
        // typed in it would go to the app underneath.
        let panel = made?.panel ?? AnyAppPanel()
        panel.delegate = self
        state = .opening
        lostKeys = false
        panel.takesKeys = true
        panel.holdKeys()
        // No larger than the screen has room for.
        let room = (NSScreen.main ?? NSScreen.screens.first)?.visibleFrame.size
        panel.setPageZoom(surroundings.textSize().fittingZoom(for: AnyAppPanel.size, in: room))
        stage.raise(panel)
        awake = ProcessInfo.processInfo.beginActivity(
            options: .userInitiatedAllowingIdleSystemSleep, reason: "Squurl from any app")
        if let made {
            panel.makeFirstResponder(made.webView)
            if pageListens { made.bridge.emit("shell.anyAppOpened") }
        } else {
            made = make(in: panel)
        }
        after(wasCold ? Self.coldLimit : Self.warmLimit) { $0.shown() }
        watching = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: Self.look)
                guard !Task.isCancelled else { return }
                self?.lookAfterPanel()
            }
        }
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

    /// The page's field has the caret. WebKit itself hears of it a moment later, and until then it
    /// loses a letter; from then on the web view has an input context.
    private func handOverKeys() {
        handing?.cancel()
        handing = Task { [weak self] in
            let limit = ContinuousClock.now + .seconds(5)
            while let web = self?.made?.webView, web.inputContext == nil,
                ContinuousClock.now < limit
            {
                try? await Task.sleep(for: .milliseconds(4))
                if Task.isCancelled { return }
            }
            guard !Task.isCancelled else { return }
            self?.made?.panel.handOverKeys()
        }
    }

    func close() {
        guard state != .away, let made else { return }
        state = .away
        watching?.cancel()
        handing?.cancel()
        made.panel.dropKeys()
        made.panel.orderOut(nil)
        if let awake { ProcessInfo.processInfo.endActivity(awake) }
        awake = nil
        after(isOutdated ? .zero : keep) { $0.letGo() }
    }

    /// The library went, or one opened: the page and its session are of what was before. They go at
    /// once, or as the panel does when it is up, and the next press makes new ones.
    package func libraryChanged() {
        guard made != nil else { return }
        isOutdated = true
        letGo()
    }

    /// No panel stays where nobody can see it or do anything with it: the display it was on is gone,
    /// the screen is locked, or the end of a drag was never told. The other states end by themselves.
    func lookAfterPanel() {
        guard let panel = made?.panel else { return }
        switch state {
        case .away, .opening, .copied: break
        case .open: if !stage.isWithPerson(panel) { close() }
        case .dragging:
            if !stage.isWithPerson(panel) { lostKeys = true }
            guard !buttonHeld() else {
                releasedAt = nil
                return
            }
            let released = releasedAt ?? .now
            releasedAt = released
            if ContinuousClock.now - released >= Self.dragEnds { giveUpDrag() }
        }
    }

    // MARK: Copied

    /// The keyboard goes back at once, so that a paste right after Return lands where it is meant to;
    /// the panel is seen for a moment more, also when Return came before the panel was seen at all.
    private func copied() {
        if state == .opening { shown() }
        guard state == .open, let made else { return }
        state = .copied
        made.panel.takesKeys = false
        made.panel.ignoresMouseEvents = true
        stage.giveBackKeys(made.panel)
        after(Self.saysCopied) { $0.close() }
    }

    // MARK: A drag

    func dragBegan() {
        carried = made
        guard state == .open else { return }
        state = .dragging(aside: false)
        releasedAt = nil
    }

    func dragMoved(to point: NSPoint) {
        guard case .dragging(aside: false) = state, let panel = made?.panel,
            !panel.glassOnScreen.contains(point)
        else { return }
        state = .dragging(aside: true)
        stage.clear(panel)
    }

    /// Dropped: gone. Given up: back as it was, unless the person has gone on to something else.
    func dragEnded(_ operation: NSDragOperation) {
        carried = nil
        guard case .dragging = state, let panel = made?.panel else { return }
        state = .open
        guard operation.isEmpty, !lostKeys else { return close() }
        stage.show(panel)
    }

    /// Its end was not told: it is taken as over, for the page and for the next drag too.
    private func giveUpDrag() {
        lostKeys = true
        made?.webView.endedDrag([])
    }

    // MARK: Making it, and letting go

    private func make(in panel: AnyAppPanel) -> Made {
        (pageListens, isOutdated) = (false, false)
        let session = surroundings.connect()
        let media = PanelMedia(surroundings.resolver)
        let bridge = ShellBridge(
            commandHandler: session?.handler(media) ?? CoreConnection.commandHandler(nil),
            isAllowedOrigin: surroundings.isAllowedOrigin)
        let webView = ShellWebView(
            frame: .zero, configuration: surroundings.configuration(bridge, media))
        webView.setValue(false, forKey: "drawsBackground")
        webView.underPageBackgroundColor = .clear
        webView.allowsMagnification = false
        webView.followReducedTransparency()
        webView.followRegion()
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
            webView: webView, resolver: media, effects: surroundings.effects())
        // An answer to Return can come after Escape: the person's clipboard is then left as it is.
        native.registerForPanel(on: bridge) { [weak self] in self?.state != .away }
        panel.show(page: webView)
        panel.dismiss = { [weak self] in self?.close() }
        register(on: bridge)
        session?.forward(to: bridge)
        webView.load(URLRequest(url: surroundings.url))
        return Made(
            panel: panel, webView: webView, bridge: bridge, native: native, session: session)
    }

    private func register(on bridge: ShellBridge) {
        bridge.register("shell.anyAppReady") { [weak self, weak bridge] _ in
            guard let self else { return "null" }
            pageListens = true
            // Also when it comes so late that the panel is seen already: its keys are still kept.
            if state != .away { bridge?.emit("shell.anyAppOpened") }
            return "null"
        }
        bridge.register("shell.anyAppTakesKeys") { [weak self] _ in
            self?.handOverKeys()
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
            guard let self, state != .away else { return "null" }
            close()
            surroundings.showItem(id)
            return "null"
        }
        bridge.register("shell.keepInSight") { [weak self] payload in
            let ids = try HostInput.itemIDs(
                ShellPayload.decode(SightController.Asked.self, payload).itemIds)
            guard let self, state != .away, let kept = try await surroundings.keepInSight(ids)
            else { throw BridgeError.unavailable("the panel is away") }
            return ShellPayload.encode(kept.answer)
        }
        // Read only: the panel keeps no choice of its own.
        bridge.register("shell.loadPreferences") { [weak self] _ in
            ShellPayload.encode(["values": self?.surroundings.preferences() ?? [:]])
        }
    }

    struct Height: Decodable { var height: Double }

    /// Ends the page and its session.
    package func letGo() {
        guard state == .away, let made else { return }
        due?.cancel()
        self.made = nil
        pageListens = false
        made.session?.end()
        made.bridge.invalidate()
        made.webView.navigationDelegate = nil
        made.webView.configuration.userContentController.removeAllScriptMessageHandlers()
        made.panel.delegate = nil
        made.panel.close()
        log.notice("the page is let go of")
        // Kept while the page owes an answer to a batch of events, as a web view that goes then can take
        // the app with it (docs/notes/shell-and-webkit.md), and while a drag that began in it is out.
        Task { [weak self] in
            while made.bridge.isDelivering || self?.carried === made {
                try? await Task.sleep(for: .seconds(1))
            }
        }
    }

    /// Squurl quits: the panel goes, and none comes up any more.
    func tearDown() {
        over = true
        close()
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
    package func windowDidResignKey(_ notification: Notification) {
        switch state {
        case .opening, .open: close()
        case .dragging: lostKeys = true
        case .away, .copied: break
        }
    }
}

extension AnyAppController: WKNavigationDelegate {
    package func webView(
        _ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction
    ) async -> WKNavigationActionPolicy {
        // The panel's own page and nothing else.
        navigationAction.request.url == surroundings.url ? .allow : .cancel
    }

    /// The next press makes another.
    package func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        log.error("the page of the panel ended")
        close()
        letGo()
    }
}

extension NativeCommands {
    /// What the panel's page may ask of the Mac while the panel is `up`: copying, and handing over a
    /// drag.
    func registerForPanel(on bridge: ShellBridge, while up: @escaping @MainActor () -> Bool) {
        func add(
            _ command: String,
            _ body: @escaping @MainActor (NativeCommands, String) async throws -> String
        ) {
            bridge.register(command) { [weak self] payload in
                guard let self, up() else { throw BridgeError.unavailable("the panel is away") }
                return try await body(self, payload)
            }
        }
        add("shell.copyText") { try $0.copyText($1) }
        add("shell.copyPicture") { try await $0.copyPicture($1) }
        add("shell.beginFileDrag") { try await $0.beginFileDrag($1) }
    }
}
