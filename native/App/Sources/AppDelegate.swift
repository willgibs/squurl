import AppKit
import SquurlIPC
import SquurlService
import SquurlShell
import SquurlShellChecks
import Synchronization

/// The thin app: builds the shell configuration and hands everything else to `ShellHost`.
@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    /// The checks this copy runs, if it was started for any (`LaunchMode`); nil for a person's.
    private let checks: ChecksRunner?
    private var host: ShellHost?
    private var hasWindow: Bool { host?.isWindowOpen ?? false }
    private var updates: AppUpdates?
    /// The one library and its core, opening in the background while the window loads. It can go with
    /// its disk and come back.
    private var library: AppLibrary?
    /// The app-level service on the same core: the socket, pairing and the Inbox importer.
    private var service: Task<AppService?, Never>?
    private var events: Task<Void, Never>?
    private var signalsHeard = 0
    /// Where this copy serves from, and the instance lock main.swift took there (none for a run's
    /// temporary folder).
    private let paths: ServicePaths
    private let claim: SingleInstance.Claim?
    /// Another copy started on the same support folder asks this one to show its window.
    private var handOvers: (any NSObjectProtocol)?
    /// Files the system gives the app (Dock icon, Open With, `open -a`, the Services item), held
    /// until the page takes them as it takes a drop. Made first: an open that launches the app
    /// arrives before `applicationDidFinishLaunching`.
    private let opened = OpenedFiles()
    private lazy var services = SquurlServices(opened: opened)

    init(checks: ChecksRunner?, paths: ServicePaths, claim: SingleInstance.Claim?) {
        self.checks = checks
        self.paths = paths
        self.claim = claim
        // Only what the system opens is a file to add, never a command-line argument. A guard:
        // a direct launch with a path argument gave the open handler nothing even with this on.
        UserDefaults.standard.register(defaults: ["NSTreatUnknownArgumentsAsOpen": false])
        super.init()
    }

    private static var isDebugBuild: Bool {
        #if DEBUG
            true
        #else
            false
        #endif
    }

    /// The name a person sees: "Squurl Debug" for the debug build (project.yml), so two builds
    /// running side by side are never confused.
    private static var appName: String {
        Bundle.main.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String ?? "Squurl"
    }

    func applicationWillFinishLaunching(_ notification: Notification) {
        // Before launch finishes, so the system never shows its fallback menu.
        MainMenu.install(appName: Self.appName)
        // Not in the checks' runs, so they never take the Services port of a copy a person runs.
        if checks == nil, let port = Self.servicesPort {
            NSRegisterServicesProvider(services, NSServiceProviderName(port))
        }
    }

    /// The port the Services item names (Info.plist `NSServices`, `NSPortName`), per build.
    private static var servicesPort: String? {
        let entries = Bundle.main.object(forInfoDictionaryKey: "NSServices") as? [[String: Any]]
        return entries?.first?["NSPortName"] as? String
    }

    /// A drop on the Dock icon, Open With in Finder, `open -a`: the same path as a drop on the
    /// window, once the library is open. A library, also by a double click: the page asks about it.
    func application(_ application: NSApplication, open urls: [URL]) {
        let held = opened.receive(urls)
        checks?.tell("given \(urls.count) files, held: \(held)")
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        var environment = ProcessInfo.processInfo.environment
        // A debug build opens the library in its own support folder (`SQUURL_SUPPORT`, or else
        // `Squurl Debug`) unless one is named, and keeps no web data, so it never opens or locks
        // the person's library (docs/dev/debug-session.md). Nil in a release build.
        let sessionLibrary = ServicePaths.sessionLibrary(environment: environment)
        if let sessionLibrary, environment[LibraryChoice.libraryEnvironment] == nil {
            environment[LibraryChoice.libraryEnvironment] = sessionLibrary.path(
                percentEncoded: false)
        }
        guard let interfaceRoot = Bundle.main.resourceURL?.appending(path: "ui") else {
            fatalError("the app bundle has no Resources folder")
        }

        var choice = LibraryChoice.resolve(
            arguments: CommandLine.arguments, environment: environment)
        // One named for this run, or a check's, is opened as it is, and where it is is not noted.
        var isNamed = LibraryChoice.isNamed(
            arguments: CommandLine.arguments, environment: ProcessInfo.processInfo.environment)
        if let checks {
            let own = checks.library(insteadOf: choice)
            isNamed = isNamed || own != choice
            choice = own
        }
        if checks?.isTemporary != true {
            handOvers = SingleInstance.listen(paths.socket) { [weak self] in
                MainActor.assumeIsolated {
                    guard let self else { return }
                    self.checks?.tell("asked to show the window")
                    self.host?.showWindow()
                }
            } showItem: { [weak self] item in
                // Show in Squurl from the extension: the page selects the item (BRIDGE.md). The id
                // is already checked to be `itm_` and a ULID, so it needs no escaping.
                MainActor.assumeIsolated {
                    self?.host?.bridge.emit("shell.showItem", payload: #"{"id":"\#(item)"}"#)
                }
            }
        }

        let devServer =
            checks?.isTemporary == true
            ? nil
            : ShellConfiguration.devServer(
                environment: environment, isDebugBuild: Self.isDebugBuild)
        var connection: CoreConnection?
        var resolver: any MediaResolver = NoMediaResolver()
        var copies: LibraryCopies?
        var failures: LibraryFailureCommands?
        var mended: LibraryMendedCommands?
        if case .library(let url) = choice {
            let reading = checks?.reading
            let caches = paths.caches
            let library = AppLibrary.ofApp(
                usual: url, support: isNamed ? nil : paths.supportFolder,
                volumes: checks?.volumes(of: url) ?? SystemVolumes()
            ) { url, how in
                let library = try await LibraryHost.open(
                    at: url, making: how.makes, reading: reading, caches: caches,
                    options: how.options)
                // Before anyone hears that it is open: a board may be asked for at once.
                await library.drawBoards(interfaceRoot: interfaceRoot, startURL: devServer)
                library.looksForWindow { [weak self] in await self?.hasWindow ?? false }
                return library
            }
            self.library = library
            copies = LibraryCopies(library: library)
            failures = LibraryFailureCommands(library: library) { [weak self] in self?.relaunch() }
            mended = LibraryMendedCommands(library: library)
            let service = AppService.start(
                library: library, paths: paths,
                developmentExtension: checks?.hasDevelopmentExtension == true
                    || environment[BrowserExtension.developmentEnvironment] == "1",
                lock: claim?.lock, frontApps: checks == nil ? SystemFrontApps() : nil)
            self.service = service
            Task {
                let started = await service.value
                self.servingBox.withLock { $0 = started }
            }
            connection = CoreConnection(library: library, service: service)
            resolver = OpeningLibraryMediaResolver(library: library)
            Task { [weak self, opened] in
                for await stand in library.stands() {
                    self?.host?.libraryChanged()
                    switch stand {
                    case .open: opened.libraryOpened()
                    case .missing: opened.libraryWent()
                    case .failed: opened.libraryUnavailable()
                    case .opening, .closed: break
                    }
                }
            }
        } else {
            // The sample library: there is no library to add to.
            opened.libraryUnavailable()
        }

        var configuration = ShellConfiguration(
            interfaceRoot: interfaceRoot,
            devServerURL: devServer,
            mediaResolver: resolver,
            commandHandler: CoreConnection.commandHandler(connection),
            isDebugBuild: Self.isDebugBuild)
        configuration.sampleLibrary = choice == .sample
        if let library = self.library {
            configuration.boardPicture = { try await library.library().core.pictureForApp($0) }
            configuration.lifted = { try await library.library().core.cutoutForApp($0) }
            configuration.boardPDF = {
                try await library.library().core.pdfForApp($0, drawn: $1)
            }
            configuration.boardMovie = {
                try await library.library().core.movieForApp($0, drawn: $1)
            }
            configuration.panelSession = { try await library.library().openAppSession() }
            configuration.windowStaysClosed = { library.now?.store.letGoOfLists() }
        }
        configuration.frameProbe = ShellConfiguration.frameProbe(environment: environment)
        configuration.ephemeralDataStore = checks?.isTemporary == true || sessionLibrary != nil
        configuration.windowTitle = Self.appName
        configuration.windowPlacementFile = WindowPlacement.file(in: paths.supportFolder)
        checks?.hideWindow(in: &configuration)
        if checks == nil { configuration.displayHolder = SystemDisplayHolder() }

        let host = ShellHost(configuration: configuration)
        self.host = host
        // Settings… with the window closed brings it back first: the page is still there, and the
        // event is delivered on the window's next display frame.
        MainMenu.onSettings { [weak host] in
            host?.showWindow()
            host?.bridge.emit("shell.settings")
        }
        // About Squurl and Help › What's New: Settings on that page, the window first.
        MainMenu.onSettingsPage { [weak host] page in
            host?.showWindow()
            let payload = (try? JSONEncoder().encode(["page": page])).flatMap {
                String(data: $0, encoding: .utf8)
            }
            host?.bridge.emit("shell.settings", payload: payload ?? "null")
        }
        // A page item (File, Edit, View, Go) runs the page's command of the same id, the window
        // first.
        MainMenu.onPageCommand { [weak host] payload in
            host?.showWindow()
            host?.bridge.emit("shell.menuCommand", payload: payload)
        }
        // Help › Squurl Help: the default browser, through the host's effects, only when chosen.
        MainMenu.onHelp { [weak host] url in _ = host?.hostEffects.open(url) }
        // Window › Squurl, shown only while the window is closed, brings it back as the Dock does.
        MainMenu.onWindow(
            open: { [weak host] in
                guard let window = host?.webView?.window else { return false }
                return window.isVisible || window.isMiniaturized
            },
            show: { [weak host] in host?.showWindow() })
        // Updates: off (and never online) without the bundle's key, from a vanishing place, or in
        // the checks' runs. "Check for Updates…" starts a check and opens Settings at General.
        let updates = AppUpdates.forApp(
            bundle: .main, supportFolder: paths.supportFolder,
            checksRun: checks?.isOffline == true)
        updates.printsChanges = Self.isDebugBuild
        updates.register(on: host.bridge)
        self.updates = updates
        MainMenu.onUpdates(
            check: { [weak host, weak updates] in
                updates?.check()
                host?.showWindow()
                host?.bridge.emit("shell.settings", payload: #"{"page":"general"}"#)
            },
            restart: { [weak updates] in updates?.restartToUpdate() },
            phase: { [weak updates] in updates?.state.phase ?? .off },
            reason: { [weak updates] in updates?.state.reason })
        host.onQuit = { [weak self] in await self?.closeLibrary() }
        // Its disk is ejected: what is being typed belongs to the library that goes with it.
        library?.beforeLettingGo { @MainActor [weak host] limit in
            _ = await host?.bridge.leaveFields(within: limit)
        }
        events = connection?.forwardEvents(to: host.bridge)
        opened.register(on: host.bridge)
        if let copies {
            let commands = LibraryCopyCommands(copies: copies) { [weak self] in self?.relaunch() }
            commands.register(on: host.bridge)
        }
        failures?.register(on: host.bridge)
        mended?.register(on: host.bridge)
        opened.onArrival = { [weak host] in host?.showWindow() }
        opened.onAvailable = { [weak host] in host?.bridge.emit("shell.filesOpened") }
        opened.onLibrary = { [weak host] in host?.bridge.emit("shell.libraryGiven") }
        checks?.hostWillStart(host)
        host.start(activate: checks == nil)
        checks?.hostStarted(host, library: library, service: service, at: sessionLibrary)
    }

    /// A termination signal quits as the Quit command does, so the server stops and the socket
    /// file goes. A second signal, or a quit still running after `signalQuitSeconds`, stops
    /// serving at once and exits: the library's own journal covers what was not closed.
    /// main.swift's `TerminationSignals` calls this from the first line of the app on.
    func quit(on number: Int32) {
        signalsHeard += 1
        guard signalsHeard == 1 else { Self.quitNow(servingNow, saying: checks?.unfinishedQuit) }
        // Off the main queue: a quit that hangs may be holding it.
        DispatchQueue.global().asyncAfter(deadline: .now() + .seconds(Self.signalQuitSeconds)) {
            [weak self, said = checks?.unfinishedQuit] in
            Self.quitNow(self?.servingNow, saying: said)
        }
        // From the run loop, not from inside the main queue's drain: `terminateLater` waits in a
        // nested run loop for the quit's main-actor work, which a drain in progress would block.
        RunLoop.main.perform { NSApplication.shared.terminate(nil) }
    }

    /// Longer than a normal quit can take: the sampler's wait, the page's to save what is being
    /// typed, and `closeLibrary`'s bound.
    private static let signalQuitSeconds = 30

    /// The service once it has started, for a quit that cannot wait for it; read from any thread.
    private nonisolated var servingNow: AppService? { servingBox.withLock { $0 } }
    private let servingBox = Mutex<AppService?>(nil)

    private nonisolated static func quitNow(_ serving: AppService?, saying line: String?) -> Never {
        serving?.stopServing()
        if let line { print(line) }
        exit(1)
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        host?.terminationReply() ?? .terminateNow
    }

    /// Somebody may have put a missing library back in Finder, or moved the one that is open.
    func applicationDidBecomeActive(_ notification: Notification) { library?.lookAgain() }

    /// Close Window keeps the app and the library running, like any document-less Mac app.
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        false
    }

    /// Clicking the Dock icon (or opening the app again) brings the closed window back.
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool)
        -> Bool
    {
        if !flag || host?.onlyPanelIsVisible == true, checks?.isTemporary != true {
            host?.showWindow()
        }
        return true
    }

    func applicationWillTerminate(_ notification: Notification) {
        host?.tearDown()
        checks?.appWillQuit(signals: signalsHeard)
    }

    /// Starts Squurl again (after a copy of the library was put in place, or for "Try again" on
    /// the failure screen): a helper waits until
    /// this copy has quit (and so released the instance lock), then opens the app. Never in a run
    /// nobody asked to see: what it opens is a person's copy, on their screen and their folders.
    private func relaunch() {
        guard checks == nil else { return }
        let waiter = Process()
        waiter.executableURL = URL(filePath: "/bin/sh")
        waiter.arguments = [
            "-c",
            "while /bin/kill -0 \"$0\" 2>/dev/null; do /bin/sleep 0.2; done; exec /usr/bin/open \"$1\"",
            String(ProcessInfo.processInfo.processIdentifier), Bundle.main.bundleURL.path,
        ]
        do { try waiter.run() } catch { return }
        // From the run loop, as in `quit(on:)`: this runs inside the main queue's drain.
        RunLoop.main.perform { NSApplication.shared.terminate(nil) }
    }

    /// Stops ingest and closes the store. Bounded, so a stuck decode cannot stop the app quitting.
    private func closeLibrary() async {
        events?.cancel()
        let service = self.service
        guard let library else { return }
        // Inside the bound too: the service may still be starting, or the library still opening.
        let closed = await endsWithin(.seconds(15)) {
            // The socket and the importer stop before the library closes.
            await service?.value?.stop()
            await library.close()
        }
        // What was not closed is in the library's own journal; the socket file goes even so.
        if !closed { servingNow?.stopServing() }
    }
}
