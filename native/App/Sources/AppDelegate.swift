import AppKit
import SquurlShell

/// The thin app: builds the shell configuration and hands everything else to `ShellHost`.
@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    private let smoke: Bool
    private var host: ShellHost?
    /// The one library and its core, opening in the background while the window loads.
    private var library: Task<LibraryHost, any Error>?
    /// The app-level service on the same core: the socket, pairing and the Inbox importer.
    private var service: Task<AppService?, Never>?
    private var events: Task<Void, Never>?
    private var smokeFolder: URL?

    init(smoke: Bool) {
        self.smoke = smoke
    }

    private static var isDebugBuild: Bool {
        #if DEBUG
            true
        #else
            false
        #endif
    }

    func applicationWillFinishLaunching(_ notification: Notification) {
        // Before launch finishes, so the system never shows its fallback menu.
        MainMenu.install()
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
        // A folder left by a crashed run under the same process id would carry its clients over.
        if smoke { try? FileManager.default.removeItem(at: smokeServiceFolder) }
        let paths =
            smoke ? ServicePaths.temporary(in: smokeServiceFolder) : ServicePaths.standard()

        var connection: CoreConnection?
        var resolver: any MediaResolver = NoMediaResolver()
        if case .library(let url) = choice {
            let library = Task { try await LibraryHost.open(at: url) }
            self.library = library
            // The development extension is always on in the smoke run, on its own folders.
            let service = AppService.start(
                library: library, paths: paths,
                developmentExtension: smoke
                    || environment[BrowserExtension.developmentEnvironment] == "1")
            self.service = service
            connection = CoreConnection(
                session: Task { try await library.value.openAppSession() }, service: service)
            resolver = OpeningLibraryMediaResolver(library: library)
        }

        var configuration = ShellConfiguration(
            interfaceRoot: interfaceRoot,
            devServerURL: smoke
                ? nil
                : ShellConfiguration.devServer(
                    environment: environment, isDebugBuild: Self.isDebugBuild),
            mediaResolver: resolver,
            commandHandler: CoreConnection.commandHandler(connection),
            isDebugBuild: Self.isDebugBuild)
        configuration.sampleLibrary = choice == .sample
        configuration.frameProbe = ShellConfiguration.frameProbe(environment: environment)
        configuration.ephemeralDataStore = smoke || sessionLibrary != nil

        let host = ShellHost(configuration: configuration)
        self.host = host
        // Settings… with the window closed brings it back first: the page is still there, and the
        // event is delivered on the window's next display frame.
        MainMenu.onSettings { [weak host] in
            host?.showWindow()
            host?.bridge.emit("shell.settings")
        }
        host.onQuit = { [weak self] in await self?.closeLibrary() }
        events = connection?.forwardEvents(to: host.bridge)
        host.start(activate: !smoke)
        if smoke { runSmoke(host) }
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
        if !flag, !smoke { host?.showWindow() }
        return true
    }

    func applicationWillTerminate(_ notification: Notification) {
        host?.tearDown()
    }

    /// Stops ingest and closes the store. Bounded, so a stuck decode cannot stop the app quitting.
    private func closeLibrary() async {
        events?.cancel()
        let service = self.service
        guard let library else { return }
        // Inside the bound too: the service may still be starting, or the library still opening.
        await withTaskGroup(of: Void.self) { group in
            group.addTask {
                // The socket and the importer stop before the library closes.
                await service?.value?.stop()
                guard let open = try? await library.value else { return }
                await open.close()
            }
            group.addTask { try? await Task.sleep(for: .seconds(15)) }
            await group.next()
            group.cancelAll()
        }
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
            result.passed = result.checks.allSatisfy(\.ok)
            print(result.report)
            await closeLibrary()
            host.tearDown()
            if let folder = smokeFolder { try? FileManager.default.removeItem(at: folder) }
            try? FileManager.default.removeItem(at: self.smokeServiceFolder)
            exit(result.passed ? 0 : 1)
        }
    }
}
