import AppKit
import SquurlShell
import Synchronization

/// The thin app: builds the shell configuration and hands everything else to `ShellHost`.
@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    private let smoke: Bool
    private var host: ShellHost?
    private var updates: AppUpdates?
    /// The one library and its core, opening in the background while the window loads.
    private var library: Task<LibraryHost, any Error>?
    /// The app-level service on the same core: the socket, pairing and the Inbox importer.
    private var service: Task<AppService?, Never>?
    private var events: Task<Void, Never>?
    private var smokeFolder: URL?
    private var signalsHeard = 0
    /// The smoke run's checks, reported once the quit it ends with has stopped the service.
    private var smokeResult: ShellSmoke.Result?
    private var smokeSocket: String?
    /// The real locations (nil in the smoke run) and the instance lock main.swift took for them.
    private let standardPaths: ServicePaths?
    private let claim: SingleInstance.Claim?
    /// Another copy started on the same support folder asks this one to show its window.
    private var handOvers: (any NSObjectProtocol)?
    /// Files the system gives the app (Dock icon, Open With, `open -a`, the Services item), held
    /// until the page takes them as it takes a drop. Made first: an open that launches the app
    /// arrives before `applicationDidFinishLaunching`.
    private let opened = OpenedFiles()
    private lazy var services = SquurlServices(opened: opened)

    /// `--off-screen` (debug build only): the window is made but never shown and the app never
    /// takes the focus, for the Debug app's checks in `just smoke`.
    private let offScreen: Bool
    /// `--bench…`: the app's half of `just bench`, on a temporary support folder (ShellBench).
    private let bench: ShellBench.Options?
    /// `--pictures`: the folder the pictures of the window's states go to (ShellPictures).
    private let pictures: URL?
    /// The smoke and bench runs serve from a temporary support folder of their own.
    private var temporary: Bool { smoke || bench != nil }

    init(
        smoke: Bool, offScreen: Bool, bench: ShellBench.Options? = nil, pictures: URL? = nil,
        paths: ServicePaths?, claim: SingleInstance.Claim?
    ) {
        self.smoke = smoke
        self.bench = bench
        self.pictures = pictures
        self.offScreen = offScreen
        standardPaths = paths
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
        if !temporary, !offScreen, let port = Self.servicesPort {
            NSRegisterServicesProvider(services, NSServiceProviderName(port))
        }
    }

    /// The port the Services item names (Info.plist `NSServices`, `NSPortName`), per build.
    private static var servicesPort: String? {
        let entries = Bundle.main.object(forInfoDictionaryKey: "NSServices") as? [[String: Any]]
        return entries?.first?["NSPortName"] as? String
    }

    /// A drop on the Dock icon, Open With in Finder, `open -a`: the same path as a drop on the
    /// window, once the library is open.
    func application(_ application: NSApplication, open urls: [URL]) {
        let held = opened.receive(urls)
        // The check sees the event arrive, on the app's own output.
        if offScreen {
            FileHandle.standardError.write(Data("given \(urls.count) files, held: \(held)\n".utf8))
        }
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
        if smoke {
            // The smoke check never touches a real library.
            let folder = FileManager.default.temporaryDirectory.appending(
                path: "squurl-smoke-\(UUID().uuidString)", directoryHint: .isDirectory)
            smokeFolder = folder
            choice = .library(folder.appending(path: "Smoke.squurllibrary"))
        }
        // The bench never opens a library it was not given (it makes its own in a temporary folder).
        if bench != nil, !CommandLine.arguments.contains(LibraryChoice.libraryArgument) {
            print("bench: FAIL --bench needs --library <the bench's library>")
            exit(64)
        }
        // A folder left by a crashed run under the same process id would carry its clients over.
        if temporary { try? FileManager.default.removeItem(at: smokeServiceFolder) }
        let paths =
            (temporary ? nil : standardPaths) ?? ServicePaths.temporary(in: smokeServiceFolder)
        smokeSocket = paths.socket.primarySocket
        if !temporary {
            handOvers = SingleInstance.listen(paths.socket) { [weak self] in
                MainActor.assumeIsolated {
                    guard let self else { return }
                    // The check sees that the request arrived, on the app's own output.
                    if self.offScreen {
                        FileHandle.standardError.write(Data("asked to show the window\n".utf8))
                    }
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
            temporary
            ? nil
            : ShellConfiguration.devServer(
                environment: environment, isDebugBuild: Self.isDebugBuild)
        var connection: CoreConnection?
        var resolver: any MediaResolver = NoMediaResolver()
        var copies: LibraryCopies?
        var failures: LibraryFailureCommands?
        if case .library(let url) = choice {
            let reading = smoke ? ShellSmoke.reading : nil
            let library = Task {
                let library = try await LibraryHost.open(at: url, reading: reading)
                // Before anyone hears that it is open: a board may be asked for at once.
                library.drawBoards(interfaceRoot: interfaceRoot, startURL: devServer)
                return library
            }
            self.library = library
            copies = LibraryCopies(url: url, library: library)
            failures = LibraryFailureCommands(library: library) { [weak self] in self?.relaunch() }
            // The development extension is always on in the smoke run, on its own folders.
            let service = AppService.start(
                library: library, paths: paths,
                developmentExtension: smoke
                    || environment[BrowserExtension.developmentEnvironment] == "1",
                lock: claim?.lock)
            self.service = service
            Task {
                let started = await service.value
                self.servingBox.withLock { $0 = started }
            }
            connection = CoreConnection(
                session: Task { try await library.value.openAppSession() }, service: service)
            resolver = OpeningLibraryMediaResolver(library: library, url: url)
            Task { [opened] in
                do {
                    _ = try await library.value
                    opened.libraryOpened()
                } catch {
                    opened.libraryUnavailable()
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
            configuration.boardPicture = { try await library.value.core.pictureForApp($0) }
            configuration.panelSession = { try await library.value.openAppSession() }
        }
        configuration.frameProbe = ShellConfiguration.frameProbe(environment: environment)
        configuration.ephemeralDataStore = temporary || sessionLibrary != nil
        configuration.windowTitle = Self.appName
        configuration.windowPlacementFile = WindowPlacement.file(in: paths.supportFolder)
        configuration.windowOffScreen = offScreen
        configuration.windowUnseen = smoke
        if !temporary, !offScreen { configuration.displayHolder = SystemDisplayHolder() }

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
            checksRun: temporary || pictures != nil)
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
        events = connection?.forwardEvents(to: host.bridge)
        opened.register(on: host.bridge)
        if let copies {
            let commands = LibraryCopyCommands(copies: copies) { [weak self] in self?.relaunch() }
            commands.register(on: host.bridge)
        }
        failures?.register(on: host.bridge)
        opened.onArrival = { [weak host] in host?.showWindow() }
        opened.onAvailable = { [weak host] in host?.bridge.emit("shell.filesOpened") }
        // The check sees which appearance the window was made in, on the app's own output.
        if offScreen {
            host.onAppearanceBeforeWindow = {
                FileHandle.standardError.write(Data("appearance before the window: \($0)\n".utf8))
            }
            // And when, and why, the window would have appeared (it never draws off screen).
            host.onReveal = { FileHandle.standardError.write(Data("\($0.line)\n".utf8)) }
        }
        if smoke { ShellSmoke.installFakeEffects(on: host) }
        host.start(activate: !temporary && !offScreen)
        if smoke { runSmoke(host) }
        if let bench { runBench(host, bench) }
        if let pictures { runPictures(host, into: pictures, library: sessionLibrary) }
    }

    /// A termination signal quits as the Quit command does, so the server stops and the socket
    /// file goes. A second signal, or a quit still running after `signalQuitSeconds`, stops
    /// serving at once and exits: the library's own journal covers what was not closed.
    /// main.swift's `TerminationSignals` calls this from the first line of the app on.
    func quit(on number: Int32) {
        signalsHeard += 1
        guard signalsHeard == 1 else { Self.quitNow(servingNow, smoke: smoke) }
        // Off the main queue: a quit that hangs may be holding it.
        DispatchQueue.global().asyncAfter(deadline: .now() + .seconds(Self.signalQuitSeconds)) {
            [weak self, smoke] in
            Self.quitNow(self?.servingNow, smoke: smoke)
        }
        // From the run loop, not from inside the main queue's drain: `terminateLater` waits in a
        // nested run loop for the quit's main-actor work, which a drain in progress would block.
        RunLoop.main.perform { NSApplication.shared.terminate(nil) }
    }

    /// Longer than a normal quit can take: the sampler's wait plus `closeLibrary`'s bound.
    private static let signalQuitSeconds = 30

    /// The service once it has started, for a quit that cannot wait for it; read from any thread.
    private nonisolated var servingNow: AppService? { servingBox.withLock { $0 } }
    private let servingBox = Mutex<AppService?>(nil)

    private nonisolated static func quitNow(_ serving: AppService?, smoke: Bool) -> Never {
        serving?.stopServing()
        if smoke { print("smoke: FAIL the quit by signal did not finish") }
        exit(1)
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        host?.terminationReply() ?? .terminateNow
    }

    /// Close Window keeps the app and the library running, like any document-less Mac app.
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        false
    }

    /// Clicking the Dock icon (or opening the app again) brings the closed window back.
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool)
        -> Bool
    {
        if !flag || host?.onlyPanelIsVisible == true, !temporary { host?.showWindow() }
        return true
    }

    func applicationWillTerminate(_ notification: Notification) {
        host?.tearDown()
        if smoke { finishSmoke() }
        if bench != nil { try? FileManager.default.removeItem(at: smokeServiceFolder) }
        if pictures != nil, picturesFailed { exit(1) }
    }

    private var picturesFailed = false

    /// Starts Squurl again (after a copy of the library was put in place, or for "Try again" on
    /// the failure screen): a helper waits until
    /// this copy has quit (and so released the instance lock), then opens the app. Never in a run
    /// nobody asked to see: what it opens is a person's copy, on their screen and their folders.
    private func relaunch() {
        guard !temporary, !offScreen else { return }
        let waiter = Process()
        waiter.executableURL = URL(filePath: "/bin/sh")
        waiter.arguments = [
            "-c",
            "while /bin/kill -0 \"$0\" 2>/dev/null; do /bin/sleep 0.2; done; exec /usr/bin/open \"$1\"",
            String(ProcessInfo.processInfo.processIdentifier), Bundle.main.bundleURL.path,
        ]
        do { try waiter.run() } catch { return }
        NSApplication.shared.terminate(nil)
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
            guard let open = try? await library.value else { return }
            await open.close()
        }
        // What was not closed is in the library's own journal; the socket file goes even so.
        if !closed { servingNow?.stopServing() }
    }

    /// Short, so the socket path fits in `sun_path`; per process, as every copy shares `$TMPDIR`.
    private let smokeServiceFolder = FileManager.default.temporaryDirectory.appending(
        path: "sq\(ProcessInfo.processInfo.processIdentifier)", directoryHint: .isDirectory)

    private func runSmoke(_ host: ShellHost) {
        // A watchdog off the main thread, so a wedged main thread still fails the run. Ingest on a
        // loaded machine can take a while, so this is larger than every inner wait added together
        // (`worstCaseSeconds`) and the run names the check that timed out; nothing measures speed.
        let limit = ShellSmoke.watchdogSeconds
        DispatchQueue.global().asyncAfter(deadline: .now() + .seconds(limit)) {
            print("smoke: FAIL timed out after \(limit) s while \(ShellSmoke.currentStep)")
            exit(2)
        }
        Task {
            var library: LibraryHost?
            do { library = try await self.library?.value } catch {
                print("smoke: FAIL the library did not open: \(error)")
            }
            var result = await ShellSmoke.run(host: host, library: library)
            if let service = await self.service?.value {
                result.checks += await ServiceSmoke.run(
                    service, page: { try await ShellSmoke.evaluate(in: host, $0, $1) },
                    setStep: { ShellSmoke.begin($0) })
            } else {
                result.checks.append(("service started", false, "not serving the socket"))
            }
            // The run ends as a logout or `kill` ends the app; `finishSmoke` reports.
            self.smokeResult = result
            kill(getpid(), SIGTERM)
        }
    }

    /// Prints the bench's figures and quits as the smoke run does, or, at the memory, waits for
    /// the bench to quit it. `--bench-window` first puts the window at 1280 by 800 on the main
    /// screen, in front without taking the focus.
    private func runBench(_ host: ShellHost, _ options: ShellBench.Options) {
        let limit = options.watchdogSeconds
        DispatchQueue.global().asyncAfter(deadline: .now() + .seconds(limit)) {
            print("bench: FAIL timed out after \(limit) s")
            exit(2)
        }
        if options.frames, !offScreen, let window = host.window, let screen = NSScreen.main {
            let frame = screen.visibleFrame
            window.setFrame(
                NSRect(x: frame.midX - 640, y: frame.midY - 400, width: 1280, height: 800),
                display: true)
        }
        Task {
            let service = await self.service?.value
            let lines = await ShellBench.run(host: host, service: service, options: options)
            for line in lines { print(line) }
            fflush(stdout)
            // At `memoryNow` the bench reads the memory from outside and then quits this copy.
            if lines.last != ShellBench.memoryNow { kill(getpid(), SIGTERM) }
        }
    }

    /// Seeds the library and writes the pictures, then quits as a logout does.
    private func runPictures(_ host: ShellHost, into folder: URL, library url: URL?) {
        let limit = ShellPictures.watchdogSeconds
        DispatchQueue.global().asyncAfter(deadline: .now() + .seconds(limit)) {
            print("pictures: FAIL timed out after \(limit) s while \(ShellPictures.currentStep)")
            ShellPictures.gaveUp(in: folder)
            exit(2)
        }
        Task {
            var ok = false
            if let library = try? await self.library?.value, let url {
                ok = await ShellPictures.run(
                    host: host, folder: folder, library: url,
                    ingestIdle: { await library.waitUntilIngestIdle(timeout: .seconds(300)) })
            } else {
                print("pictures: FAIL the library did not open")
            }
            fflush(stdout)
            picturesFailed = !ok
            kill(getpid(), SIGTERM)
        }
    }

    /// After the quit: the socket file must be gone. Prints the report, removes the temporary
    /// folders and exits.
    private func finishSmoke() {
        // `exit` runs no `defer`: the folders go first, after the socket has been looked at.
        let left = smokeSocket.map { FileManager.default.fileExists(atPath: $0) } ?? true
        if let folder = smokeFolder { try? FileManager.default.removeItem(at: folder) }
        try? FileManager.default.removeItem(at: smokeServiceFolder)
        guard var result = smokeResult else {
            print("smoke: FAIL \(ShellSmoke.gaveUp ?? "the app quit before the checks finished")")
            exit(1)
        }
        result.checks.append(
            (
                "SIGTERM quits as Quit does", signalsHeard == 1 && !left,
                left ? "core.sock left behind" : "core.sock removed"
            ))
        result.checks.append(ShellSmoke.unseenCheck())
        result.passed = result.checks.allSatisfy(\.ok)
        print(result.report)
        exit(result.passed ? 0 : 1)
    }
}
