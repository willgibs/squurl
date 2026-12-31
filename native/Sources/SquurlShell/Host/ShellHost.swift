import AppKit
import OSLog
import WebKit

/// Builds and owns the main window, its web view and everything attached to it.
@MainActor
public final class ShellHost: NSObject {
    public let configuration: ShellConfiguration
    public let bridge: ShellBridge
    /// The interface's own origin, and in development its server's.
    let isAllowedOrigin: @MainActor (WKSecurityOrigin) -> Bool
    public private(set) var frameRateStatus: FrameRateOverride.Status = .featureNotFound

    private(set) var windowController: ShellWindowController?
    private(set) var native: NativeCommands?
    /// What `shell.openExternal`, `shell.copyText` and `shell.reveal` do on the Mac. The smoke run
    /// replaces it with a fake before the page can ask.
    public var hostEffects: any HostEffects = SystemHostEffects() {
        didSet { native?.effects = hostEffects }
    }
    private(set) var intake: FileIntake?
    /// Keeps the display on while a board is presented. A window that is kept out of sight is a
    /// check's, and a check never keeps the display on.
    private lazy var display = PresentingDisplay(
        holder: configuration.windowOffScreen || configuration.windowUnseen
            ? nil : configuration.displayHolder)
    /// Whether the window is on the screen, or behind others there; a stand-in in tests.
    package var isWindowShown: @MainActor (NSWindow) -> Bool = {
        $0.isVisible && !$0.isMiniaturized && !NSApplication.shared.isHidden
    }
    /// Runs once when the app quits, after the colour sampler has closed: closes the library.
    public var onQuit: (@MainActor () async -> Void)?
    /// Told the whole app's appearance once the remembered one is applied, before the window is
    /// made (the Debug app's off-screen line for `just smoke`).
    public var onAppearanceBeforeWindow: (@MainActor (String) -> Void)?
    /// What gives an appearance to the whole app, at launch and for `shell.setAppearance`; a
    /// stand-in in tests.
    var applyAppearance: @MainActor (AppAppearance) -> Void = { $0.applyToApp() }
    /// How large the interface is drawn, in the window and in the panel over other apps.
    private(set) var textSize = TextSize.standard
    /// Squurl from any app: its panel and its key; nil without a library.
    package var anyApp: AnyAppController?
    package var anyAppShortcut: AnyAppShortcut?
    /// The pictures kept in sight over the person's work (`SightController`); nil without a library.
    package var inSight: SightController?
    private var quitting = false
    private var samplerWaiters: [CheckedContinuation<Void, Never>] = []
    private var frameProbe: FrameProbe?
    /// Where the time to the first screen went: the smoke run's, set before `start`.
    package var times: FirstScreenTimes?
    /// Told of each page as it is made, the window's and every one of the panel over other apps, before
    /// it loads. Only the checks ask, before `start`; nil in a person's copy.
    package var onPage: (@MainActor (ShellBridge, WKWebViewConfiguration) -> Void)?
    private var loadWaiters: [CheckedContinuation<Bool, Never>] = []
    package private(set) var lastLoadError: String?
    /// Page loads committed so far (the first load and every reload). For the smoke check.
    public private(set) var navigationCount = 0
    private var firstLoad: Bool?
    /// When the window appeared, and why (`WindowReveal`); nil while it is still transparent.
    public private(set) var revealed: WindowReveal.Shown?
    /// Told once, when the window appears (the Debug app's off-screen line for `just smoke`).
    public var onReveal: (@MainActor (WindowReveal.Shown) -> Void)?
    /// `WindowReveal.limit`; shorter in tests.
    package var revealLimitTime = WindowReveal.limit
    private var revealStarted: ContinuousClock.Instant?
    private var revealLimit: Task<Void, Never>?
    private var revealWaiters: [CheckedContinuation<WindowReveal.Shown, Never>] = []
    /// How long the window is closed until that is told (`ShellConfiguration.windowStaysClosed`);
    /// shorter in tests and in the smoke check.
    package var closedForLong = Duration.seconds(60)
    private var staysClosed: Task<Void, Never>?
    private var reloadBudget = ReloadBudget()
    private let log = Logger(subsystem: "com.squurl.app", category: "shell")

    /// How long a quit waits for the colour sampler to close before going ahead anyway.
    static let samplerQuitTimeout: Duration = .seconds(10)

    public init(configuration: ShellConfiguration) {
        self.configuration = configuration
        let devOrigin = configuration.devServerURL.map(Self.origin(of:))
        let isAllowedOrigin: @MainActor (WKSecurityOrigin) -> Bool = { origin in
            let value =
                "\(origin.protocol)://\(origin.host)"
                + (origin.port == 0 ? "" : ":\(origin.port)")
            return value == ShellScheme.appOrigin || value == devOrigin
        }
        self.isAllowedOrigin = isAllowedOrigin
        bridge = ShellBridge(
            commandHandler: configuration.commandHandler, isAllowedOrigin: isAllowedOrigin)
        super.init()
    }

    public var window: NSWindow? { windowController?.window }
    public var webView: WKWebView? { windowController?.webView }

    /// The URL the window loads first.
    public var startURL: URL { configuration.devServerURL ?? ShellScheme.indexURL }

    /// Creates the window and starts loading the interface. The window is ordered in transparent
    /// and appears once the page has drawn (`WindowReveal`). With `activate` false it is ordered
    /// in without asking for the focus (`just bench window`).
    public func start(activate: Bool = true) {
        let controller = makeWindow()
        let webView = controller.webView
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.isInspectable = configuration.isDebugBuild

        // WKWebView copies its configuration; confirm the copy kept the override.
        if frameRateStatus.isApplied {
            frameRateStatus = FrameRateOverride.verify(webView.configuration.preferences)
        }
        FrameRateOverride.report(frameRateStatus)

        bridge.attach(to: webView)
        let native = NativeCommands(
            webView: webView, resolver: configuration.mediaResolver, effects: hostEffects)
        native.core = configuration.commandHandler
        native.collectionFiles.make = { [core = configuration.commandHandler] in
            try await $0.made(by: core)
        }
        native.boardPictures.make = configuration.boardPicture
        native.lifted.make = configuration.lifted
        if let make = configuration.boardPDF {
            native.boardPDFs.make = { [weak bridge] params in
                try await make(params) { drawn in
                    let payload = ShellPayload.encode(["done": drawn.done, "of": drawn.of])
                    Task { @MainActor in bridge?.emit("shell.boardPDFDrawn", payload: payload) }
                }
            }
        }
        if let make = configuration.boardMovie {
            native.boardMovies.make = { [weak bridge] params in
                try await make(params) { drawn in
                    let payload = ShellPayload.encode(["done": drawn.done, "of": drawn.of])
                    Task { @MainActor in bridge?.emit("shell.boardMovieDrawn", payload: payload) }
                }
            }
        }
        native.applyAppearance = applyAppearance
        native.appearanceFile = configuration.appearanceFile
        native.register(on: bridge)
        native.onSamplingEnded = { [weak self] in self?.samplingEnded() }
        self.native = native
        FileIntake.removeStale()
        let intake = FileIntake(
            webView: webView, temporaryRoot: FileIntake.defaultTemporaryRoot(),
            onQuestion: { [weak self] in self?.showWindow() })
        intake.register(on: bridge)
        self.intake = intake
        registerShellCommands()
        if let file = configuration.preferencesFile {
            PreferenceFile(url: file).register(on: bridge)
        }

        startInSight()
        startAnyApp()

        if configuration.frameProbe {
            let probe = FrameProbe()
            probe.start(on: webView)
            frameProbe = probe
        }
        if let dev = configuration.devServerURL {
            log.notice(
                "loading the interface from the dev server \(LogLine.address(dev), privacy: .public)"
            )
        }
        times?.load()
        webView.load(URLRequest(url: startURL))
        startRevealLimit()
        if configuration.windowOffScreen {
            log.notice("the window stays off screen")
        } else if configuration.windowUnseen {
            UnseenWindow.orderIn(controller.window)
        } else if activate {
            controller.window.alphaValue = 0
            controller.window.makeKeyAndOrderFront(nil)
            NSApplication.shared.activate()
        } else {
            controller.window.alphaValue = 0
            controller.window.orderFrontRegardless()
        }
    }

    // MARK: The window's first appearance

    /// From here the window appears at the limit if nothing has shown it before.
    func startRevealLimit() {
        revealStarted = .now
        revealLimit = Task { [weak self, revealLimitTime] in
            try? await Task.sleep(for: revealLimitTime)
            guard !Task.isCancelled else { return }
            self?.revealWindow(.limit)
        }
    }

    /// Makes the window opaque, once (`WindowReveal`); an off-screen window is only told, and an
    /// unseen one stays clear.
    func revealWindow(_ reason: WindowReveal.Reason) {
        guard revealed == nil, let started = revealStarted else { return }
        revealLimit?.cancel()
        revealLimit = nil
        var hidden = false
        if !configuration.windowOffScreen, let window {
            hidden = window.alphaValue == 0
            if !configuration.windowUnseen { window.alphaValue = 1 }
        }
        let shown = WindowReveal.Shown(
            reason: reason, after: ContinuousClock.now - started, wasHidden: hidden)
        revealed = shown
        log.notice("\(shown.line, privacy: .public)")
        onReveal?(shown)
        let waiters = revealWaiters
        revealWaiters.removeAll()
        for waiter in waiters { waiter.resume(returning: shown) }
    }

    /// Waits for the window's first appearance; at most `WindowReveal.limit` after `start`.
    public func waitForReveal() async -> WindowReveal.Shown {
        if let revealed { return revealed }
        return await withCheckedContinuation { revealWaiters.append($0) }
    }

    /// Makes the window, after giving the app the appearance `shell.setAppearance` last accepted
    /// (`AppearanceMemory`), so its first frame is in the appearance last chosen rather than the
    /// system's until the page starts and sends its own. Nothing kept, or nothing usable: the
    /// system's, silently.
    func makeWindow() -> ShellWindowController {
        if let file = configuration.appearanceFile {
            let choice = AppearanceMemory.load(from: file) ?? .system
            applyAppearance(choice)
            onAppearanceBeforeWindow?(AppAppearance.ofApp.rawValue)
        }
        if let file = configuration.textSizeFile {
            textSize = TextSizeMemory.load(from: file) ?? .standard
        }
        let controller = ShellWindowController(
            configuration: makeWebConfiguration(for: bridge, media: configuration.mediaResolver),
            title: configuration.windowTitle,
            vibrancy: configuration.vibrancy, placementFile: configuration.windowPlacementFile,
            textSize: textSize)
        controller.onWillEnterFullScreen = { [weak self] in self?.revealWindow(.fullScreen) }
        windowController = controller
        watchWindow(controller.window)
        return controller
    }

    // MARK: The display, while a board is presented

    /// Hears of whatever puts the window out of sight or brings it back.
    private func watchWindow(_ window: NSWindow) {
        let center = NotificationCenter.default
        for name in [
            NSWindow.didMiniaturizeNotification, NSWindow.didDeminiaturizeNotification,
            NSWindow.didBecomeKeyNotification, NSWindow.didChangeOcclusionStateNotification,
        ] {
            center.addObserver(
                self, selector: #selector(windowMayBeShown), name: name, object: window)
        }
        for name in [NSApplication.didHideNotification, NSApplication.didUnhideNotification] {
            center.addObserver(self, selector: #selector(windowMayBeShown), name: name, object: nil)
        }
        center.addObserver(
            self, selector: #selector(windowCloses), name: NSWindow.willCloseNotification,
            object: window)
    }

    @objc private func windowMayBeShown() {
        let isShown = window.map(isWindowShown) ?? false
        display.isWindowShown = isShown
        if isShown { staysClosed?.cancel() }
    }

    /// It is still on the screen as this is told.
    @objc private func windowCloses() {
        display.isWindowShown = false
        guard let tell = configuration.windowStaysClosed else { return }
        staysClosed?.cancel()
        staysClosed = Task { [closedForLong] in
            try? await Task.sleep(for: closedForLong)
            if !Task.isCancelled { await tell() }
        }
    }

    private struct PresentingPayload: Decodable { var on: Bool }

    /// `shell.presentingBoard`: a show begins or ends. One whose page is gone has ended.
    private func present(_ on: Bool) {
        windowMayBeShown()
        display.isPresenting = on
    }

    /// The window is there, in sight or not: behind others, in the Dock, or with the app hidden. Closed,
    /// it is not, though its page lives on for when it is shown again.
    public var isWindowOpen: Bool { windowController?.isOpen ?? false }

    /// Brings the main window back after Close Window (the Dock icon, `applicationShouldHandleReopen`).
    /// The window is kept when closed, so the page and its state are still there.
    public func showWindow() {
        guard let window = windowController?.window, !configuration.windowOffScreen,
            !configuration.windowUnseen
        else { return }
        if window.isMiniaturized { window.deminiaturize(nil) }
        window.makeKeyAndOrderFront(nil)
        NSApplication.shared.activate()
    }

    func makeWebConfiguration(for bridge: ShellBridge, media: any MediaResolver)
        -> WKWebViewConfiguration
    {
        let config = WKWebViewConfiguration()
        let files = AppSchemeHandler(root: configuration.interfaceRoot)
        if bridge === self.bridge { (files.times, bridge.times) = (times, times) }
        config.setURLSchemeHandler(files, forURLScheme: ShellScheme.app)
        config.setURLSchemeHandler(
            MediaSchemeHandler(
                resolver: media, icons: bridge === self.bridge ? AppIcons() : nil),
            forURLScheme: ShellScheme.media)
        config.mediaTypesRequiringUserActionForPlayback = []
        config.preferences.isElementFullscreenEnabled = true
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        // Tab goes to every control. Without this WebKit leaves out links, and buttons that have no
        // `tabindex`, on a Mac whose "Keyboard navigation" is off, which is how every Mac comes.
        config.preferences.tabFocusesLinks = true
        if configuration.ephemeralDataStore { config.websiteDataStore = .nonPersistent() }
        bridge.install(in: config)
        onPage?(bridge, config)
        frameRateStatus = FrameRateOverride.apply(to: config.preferences)
        return config
    }

    func registerShellCommands() {
        bridge.register("shell.ping") { payload in payload }
        bridge.register("shell.info") { [weak self] _ in self?.info() ?? "null" }
        bridge.register("shell.moveWindow") { [weak self] _ in
            self?.windowController?.webView.moveWindow()
            return "null"
        }
        bridge.register("shell.setMenuItems") { try MainMenu.setMenuItems($0) }
        bridge.register("shell.firstFrame") { [weak self] payload in
            self?.revealWindow(.drawn(try WindowReveal.decodeScreen(payload)))
            return "null"
        }
        bridge.register("shell.setWindowButtons") { [weak self] payload in
            let centerY = try ShellWindowController.decodeWindowButtons(payload)
            self?.windowController?.setWindowButtons(centerY: centerY)
            return "null"
        }
        bridge.register("shell.setTextSize") { [weak self] payload in
            try self?.setTextSize(payload) ?? "null"
        }
        bridge.register("shell.hideWindowButtons") { [weak self] payload in
            let hidden = try ShellPayload.decode(
                ShellWindowController.HideWindowButtonsPayload.self, payload
            ).hidden
            self?.windowController?.hideWindowButtons(hidden)
            return "null"
        }
        bridge.register("shell.presentingBoard") { [weak self] payload in
            self?.present(try ShellPayload.decode(PresentingPayload.self, payload).on)
            return "null"
        }
    }

    private struct TextSizePayload: Decodable { var percent: Int }

    /// `shell.setTextSize`: how large the interface is drawn, in the window at once and in the panel
    /// over other apps the next time it comes. Any size but the four is refused and changes nothing. It
    /// is kept for the next launch, which has it before the page is loaded.
    func setTextSize(_ payload: String) throws -> String {
        let percent = try ShellPayload.decode(TextSizePayload.self, payload).percent
        guard let size = TextSize(rawValue: percent) else {
            throw BridgeError.badRequest("the text size is 100, 110, 125 or 150 percent")
        }
        textSize = size
        windowController?.setTextSize(size)
        if let file = configuration.textSizeFile { TextSizeMemory.remember(size, in: file) }
        return "{}"
    }

    func info() -> String {
        let controller = windowController
        return ShellPayload.encode([
            "frameRateOverride": frameRateStatus.rawValue,
            "screenMaxFPS": controller?.window.screen?.maximumFramesPerSecond ?? 0,
            "titlebarHeight": controller?.titlebarHeight ?? 0,
            "trafficLights": (controller?.trafficLightFrames() ?? []).map {
                [$0.minX, $0.minY, $0.width, $0.height]
            },
            "vibrancy": configuration.vibrancy,
            "devServer": configuration.devServerURL != nil,
            "sampleLibrary": configuration.sampleLibrary,
            "anyApp": anyApp != nil,
            "macOS": macOSVersionText(ProcessInfo.processInfo.operatingSystemVersion),
        ])
    }

    /// Waits for the first navigation to finish or fail. True when it finished.
    package func waitForLoad() async -> Bool {
        if let firstLoad { return firstLoad }
        return await withCheckedContinuation { loadWaiters.append($0) }
    }

    private func loadSettled(_ ok: Bool) {
        if firstLoad == nil { firstLoad = ok }
        // Nothing will draw: the window shows what it has rather than wait for the limit.
        if !ok { revealWindow(.loadFailed) }
        let waiters = loadWaiters
        loadWaiters.removeAll()
        for waiter in waiters { waiter.resume(returning: ok) }
    }

    // MARK: Quitting

    /// Hook for `applicationShouldTerminate`. Defers quitting while the colour sampler is open
    /// (its system loupe outlives the app; gives up after `samplerQuitTimeout`), then has the page
    /// save what is being typed and runs `onQuit` (closing the library) before letting the app go.
    /// Every way out comes by here: Quit, the Dock, a logout, a termination signal, and the
    /// restarts for an update or another copy of the library.
    public func terminationReply() -> NSApplication.TerminateReply {
        endAnyApp()
        inSight?.tearDown()
        guard native?.isSampling == true || onQuit != nil else { return .terminateNow }
        guard !quitting else { return .terminateLater }
        quitting = true
        Task { [weak self] in
            await self?.beforeQuitting()
            NSApplication.shared.reply(toApplicationShouldTerminate: true)
        }
        return .terminateLater
    }

    func beforeQuitting() async {
        await waitForSampler()
        await bridge.leaveFields()
        await onQuit?()
    }

    private func waitForSampler() async {
        guard native?.isSampling == true else { return }
        log.notice("quit deferred until the colour sampler closes")
        let timeout = Task { [weak self] in
            try? await Task.sleep(for: Self.samplerQuitTimeout)
            self?.samplingEnded()
        }
        await withCheckedContinuation { samplerWaiters.append($0) }
        timeout.cancel()
    }

    private func samplingEnded() {
        let waiters = samplerWaiters
        samplerWaiters.removeAll()
        for waiter in waiters { waiter.resume() }
    }

    public func tearDown() {
        windowController?.savePlacement()
        staysClosed?.cancel()
        present(false)
        frameProbe?.stop()
        hostEffects.leaveOriginals()
        intake?.removeAllPasted()
        endAnyApp()
        inSight?.tearDown()
        bridge.invalidate()
        webView?.configuration.userContentController.removeAllScriptMessageHandlers()
    }

    static func origin(of url: URL) -> String {
        var origin = "\(url.scheme ?? "")://\(url.host() ?? "")"
        if let port = url.port { origin += ":\(port)" }
        return origin
    }

    func isInterfaceURL(_ url: URL) -> Bool {
        let origin = Self.origin(of: url)
        return origin == ShellScheme.appOrigin
            || origin == configuration.devServerURL.map(Self.origin(of:))
    }
}

extension ShellHost: WKNavigationDelegate, WKUIDelegate {
    public func webView(
        _ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction
    ) async -> WKNavigationActionPolicy {
        guard let url = navigationAction.request.url else { return .cancel }
        let mainFrame = navigationAction.targetFrame?.isMainFrame ?? true
        if isInterfaceURL(url) {
            // Never reload while the colour sampler is open: its loupe would be orphaned.
            if mainFrame, native?.isSampling == true, navigationAction.navigationType == .reload {
                return .cancel
            }
            return .allow
        }
        if url.scheme == "about" { return .allow }
        // Links out of the interface open in the default browser, only when the user clicked.
        if ["http", "https", "mailto"].contains(url.scheme ?? ""),
            navigationAction.navigationType == .linkActivated
        {
            _ = hostEffects.open(url)
        } else {
            log.notice("blocked navigation to \(LogLine.address(url), privacy: .public)")
        }
        return .cancel
    }

    public func webView(
        _ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if let url = navigationAction.request.url, ["http", "https"].contains(url.scheme ?? "") {
            _ = hostEffects.open(url)
        }
        return nil
    }

    public func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        navigationCount += 1
        native?.pageDidReload()
        windowController?.showWindowButtons()
        present(false)
        // The page that was hearing a new shortcut is gone.
        anyAppShortcut?.pause(false)
        bridge.reset()
    }

    public func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        log.notice("interface loaded from \(LogLine.address(webView.url), privacy: .public)")
        loadSettled(true)
    }

    public func webView(
        _ webView: WKWebView, didFail navigation: WKNavigation!, withError error: any Error
    ) {
        lastLoadError = error.localizedDescription
        log.error("navigation failed: \(LogLine.clean(error), privacy: .public)")
        loadSettled(false)
    }

    public func webView(
        _ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
        withError error: any Error
    ) {
        lastLoadError = error.localizedDescription
        log.error("could not load the interface: \(LogLine.clean(error), privacy: .public)")
        loadSettled(false)
    }

    public func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        windowController?.showWindowButtons()
        present(false)
        guard reloadBudget.allowsReload(at: ProcessInfo.processInfo.systemUptime) else {
            log.error("the web content process keeps ending; stopped reloading the interface")
            showStoppedMessage()
            return
        }
        log.error("the web content process ended; reloading the interface")
        webView.load(URLRequest(url: startURL))
    }

    /// Past the reload budget: a plain system alert with a Reload button instead of a loop.
    private func showStoppedMessage() {
        guard let window, window.attachedSheet == nil else { return }
        let alert = NSAlert()
        alert.messageText = "The interface stopped working"
        alert.informativeText = "It closed unexpectedly several times in a row."
        alert.addButton(withTitle: "Reload")
        alert.beginSheetModal(for: window) { [weak self] _ in
            guard let self, let webView = self.webView else { return }
            webView.load(URLRequest(url: self.startURL))
        }
    }
}
