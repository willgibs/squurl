import AppKit
import SquurlCore
import SquurlService
import SquurlShell

/// Runs the checks one copy of the app was started for (`LaunchMode`). The app asks it, along its
/// own way from launch to quit, for what such a copy does differently, tells it when the host is
/// ready and when the app quits, and holds nothing else of them.
@MainActor
public final class ChecksRunner {
    private let mode: LaunchMode
    /// Where a temporary copy serves from. Short, so the socket path fits in `sun_path`; per
    /// process, as every copy shares `$TMPDIR`.
    private let serviceFolder = FileManager.default.temporaryDirectory.appending(
        path: "sq\(ProcessInfo.processInfo.processIdentifier)", directoryHint: .isDirectory)
    private var servesFrom: ServicePaths?
    /// The smoke run's library is in a folder of its own.
    private var smokeFolder: URL?
    /// The disk that folder stands for.
    private var smokeDisk: SmokeDisk?
    /// The smoke run's checks, reported once the quit it ends with has stopped the service.
    private var smokeResult: ShellSmoke.Result?
    private var picturesFailed = false

    /// Ends the process here when the run was not given a place of its own: the pictures run only
    /// on a named support folder, and the bench never opens a library it was not given (it makes
    /// its own in a temporary folder).
    public init(_ mode: LaunchMode) {
        self.mode = mode
        switch mode {
        case .pictures where !ShellPictures.supportNamed:
            print(
                "pictures: FAIL --pictures runs only on a support folder of its own (see pictures.sh)"
            )
            exit(64)
        case .bench where !CommandLine.arguments.contains(LibraryChoice.libraryArgument):
            print("bench: FAIL --bench needs --library <the bench’s library>")
            exit(64)
        default: break
        }
    }

    // MARK: What such a copy does differently

    /// Before anything asks for `NSApplication.shared`.
    public func startQuietly() { QuietLaunch.start(as: mode.policy) }

    public var policy: NSApplication.ActivationPolicy { mode.policy }

    /// Serves from `temporaryPaths`, opens no other copy's window and is no copy's rival.
    public var isTemporary: Bool { mode.isTemporary }

    /// The temporary support folder of a copy that serves from one, made anew; else nil.
    public func temporaryPaths() -> ServicePaths? {
        guard isTemporary else { return nil }
        // A folder left by a crashed run under the same process id would carry its clients over.
        try? FileManager.default.removeItem(at: serviceFolder)
        let paths = ServicePaths.temporary(in: serviceFolder)
        servesFrom = paths
        return paths
    }

    /// The library this copy opens: the smoke check never touches a real one.
    public func library(insteadOf choice: LibraryChoice) -> LibraryChoice {
        guard mode.isSmoke else { return choice }
        let folder = FileManager.default.temporaryDirectory.appending(
            path: "squurl-smoke-\(UUID().uuidString)", directoryHint: .isDirectory)
        smokeFolder = folder
        return .library(folder.appending(path: "Smoke.squurllibrary"))
    }

    /// The disks as the smoke run has them: its library lies on one that the run takes away and brings
    /// back, of which this Mac knows nothing, as the last launch of the pictures does. Nil for the real
    /// ones.
    public func volumes(of library: URL) -> (any Volumes)? {
        switch mode {
        case .smoke: smokeDisk = smokeFolder.map { SmokeDisk($0) }
        case .pictures where ShellPictures.isOnDisk:
            let folder = library.deletingLastPathComponent()
            smokeDisk = SmokeDisk(folder, name: folder.lastPathComponent)
        default: break
        }
        return smokeDisk
    }

    /// How the pictures of its library are read; nil as a person's are.
    public var reading: AnalysisConfiguration? {
        mode.isSmoke ? ShellSmoke.reading.configuration : nil
    }

    /// The development extension is always on in the smoke run, on its own folders.
    public var hasDevelopmentExtension: Bool { mode.isSmoke }

    /// It never looks for an update.
    public var isOffline: Bool { if case .offScreen = mode { false } else { true } }

    /// No check shows its window (`LaunchMode.hideWindow`).
    public func hideWindow(in configuration: inout ShellConfiguration) {
        mode.hideWindow(in: &configuration)
    }

    /// Says what the app heard on its own output, where smoke-debug.sh reads it.
    public func tell(_ line: @autoclosure () -> String) {
        guard mode.isOffScreen else { return }
        FileHandle.standardError.write(Data("\(line())\n".utf8))
    }

    // MARK: Along the way

    /// Before the host starts, so that nothing the page asks for reaches this Mac.
    public func hostWillStart(_ host: ShellHost) {
        if mode.isOffScreen {
            // Which appearance the window was made in.
            host.onAppearanceBeforeWindow = { [self] in tell("appearance before the window: \($0)")
            }
            // And when, and why, the window would have appeared (it never draws off screen).
            host.onReveal = { [self] in tell($0.line) }
        }
        switch mode {
        case .smoke:
            ShellSmoke.installFakeEffects(on: host)
            PageFaults.shared.watch(host) { ShellSmoke.currentStep }
        case .pictures: PageFaults.shared.watch(host) { ShellPictures.currentStep }
        case .bench, .offScreen: break
        }
    }

    /// Starts the run once the host has. `library` and `service` are the app's own, still opening.
    public func hostStarted(
        _ host: ShellHost, library: AppLibrary?,
        service: Task<AppService?, Never>?, at libraryFolder: URL?
    ) {
        PageFaults.shared.watch(host.inSight)
        switch mode {
        case .smoke: runSmoke(host, library: library, service: service)
        case .bench(let options): runBench(host, options, service: service)
        case .pictures(let folder):
            runPictures(host, into: folder, library: library, service: service, at: libraryFolder)
        case .offScreen: break
        }
    }

    /// What a quit that did not finish means for the run, said before the process ends.
    public var unfinishedQuit: String? {
        mode.isSmoke ? "smoke: FAIL the quit by signal did not finish" : nil
    }

    /// The last thing before the process ends: reports, clears up, and exits with the result.
    /// `signals`: the termination signals the app has heard.
    public func appWillQuit(signals: Int) {
        switch mode {
        case .smoke: finishSmoke(signals: signals)
        case .bench: try? FileManager.default.removeItem(at: serviceFolder)
        case .pictures: if picturesFailed { exit(1) }
        case .offScreen: break
        }
    }

    // MARK: The runs

    private func runSmoke(
        _ host: ShellHost, library: AppLibrary?,
        service: Task<AppService?, Never>?
    ) {
        // A watchdog off the main thread, so a wedged main thread still fails the run. Ingest on a
        // loaded machine can take a while, so this is larger than every inner wait added together
        // (`worstCaseSeconds`) and the run names the check that timed out; nothing measures speed.
        let limit = ShellSmoke.watchdogSeconds
        DispatchQueue.global().asyncAfter(deadline: .now() + .seconds(limit)) {
            print("smoke: FAIL timed out after \(limit) s while \(ShellSmoke.currentStep)")
            exit(2)
        }
        Task {
            var opened: LibraryHost?
            do { opened = try await library?.library() } catch {
                print("smoke: FAIL the library did not open: \(error)")
            }
            var result = await ShellSmoke.run(host: host, library: opened)
            if let service = await service?.value {
                result.checks += await ServiceSmoke.run(
                    service, page: { try await ShellSmoke.evaluate(in: host, $0, $1) },
                    setStep: { ShellSmoke.begin($0) })
                // The last, since the window begins anew with a library that comes back.
                if let library, let smokeDisk {
                    result.checks += await ShellSmoke.checkAnotherLibrary(host, library)
                    result.checks += await ShellSmoke.checkDisk(host, library, service, smokeDisk)
                }
            } else {
                result.checks.append(("service started", false, "not serving the socket"))
            }
            // The one that is open now: another one, once its disk was away.
            if let open = library?.now ?? opened {
                ShellSmoke.begin("a title typed as Squurl quits")
                await ShellSmoke.typeWhileQuitting(host, open)
            }
            // The run ends as a logout or `kill` ends the app; `finishSmoke` reports.
            self.smokeResult = result
            kill(getpid(), SIGTERM)
        }
    }

    /// After the quit: the socket file must be gone. Prints the report, removes the temporary
    /// folders and exits.
    private func finishSmoke(signals: Int) {
        // `exit` runs no `defer`: the folders go first, after the socket has been looked at.
        let left =
            servesFrom.map { FileManager.default.fileExists(atPath: $0.socket.primarySocket) }
            ?? true
        let typed = ShellSmoke.typedWhileQuitting()
        if let folder = smokeFolder { try? FileManager.default.removeItem(at: folder) }
        smokeDisk?.remove()
        try? FileManager.default.removeItem(at: serviceFolder)
        guard var result = smokeResult else {
            print("smoke: FAIL \(ShellSmoke.gaveUp ?? "the app quit before the checks finished")")
            exit(1)
        }
        result.checks.append(
            (
                "SIGTERM quits as Quit does", signals == 1 && !left,
                left ? "core.sock left behind" : "core.sock removed"
            ))
        result.checks.append(typed)
        result.checks.append(ShellSmoke.faultsCheck())
        result.checks.append(ShellSmoke.unseenCheck())
        result.passed = result.checks.allSatisfy(\.ok)
        print(result.report)
        exit(result.passed ? 0 : 1)
    }

    /// Prints the bench's figures and quits as the smoke run does, or, at the memory, waits for
    /// the bench to quit it. `--bench-window` first puts the window at 1280 by 800 on the main
    /// screen, in front without taking the focus.
    private func runBench(
        _ host: ShellHost, _ options: ShellBench.Options, service: Task<AppService?, Never>?
    ) {
        let limit = options.watchdogSeconds
        DispatchQueue.global().asyncAfter(deadline: .now() + .seconds(limit)) {
            print("bench: FAIL timed out after \(limit) s")
            exit(2)
        }
        if options.frames, let window = host.window, let screen = NSScreen.main {
            let frame = screen.visibleFrame
            window.setFrame(
                NSRect(x: frame.midX - 640, y: frame.midY - 400, width: 1280, height: 800),
                display: true)
        }
        Task {
            let service = await service?.value
            let lines = await ShellBench.run(host: host, service: service, options: options)
            for line in lines { print(line) }
            fflush(stdout)
            // At `memoryNow` the bench reads the memory from outside and then quits this copy.
            if lines.last != ShellBench.memoryNow { kill(getpid(), SIGTERM) }
        }
    }

    /// Seeds the library and writes the pictures, then quits as a logout does.
    private func runPictures(
        _ host: ShellHost, into folder: URL, library: AppLibrary?,
        service: Task<AppService?, Never>?, at url: URL?
    ) {
        let limit = ShellPictures.watchdogSeconds
        DispatchQueue.global().asyncAfter(deadline: .now() + .seconds(limit)) {
            print("pictures: FAIL timed out after \(limit) s while \(ShellPictures.currentStep)")
            ShellPictures.gaveUp(in: folder)
            exit(2)
        }
        Task {
            var ok = false
            if let library = try? await library?.library(), let url {
                ok = await ShellPictures.run(
                    host: host, folder: folder, library: url, service: service, disk: smokeDisk,
                    ingestIdle: { await library.waitUntilIngestIdle(timeout: .seconds(300)) })
            } else {
                print("pictures: FAIL the library did not open")
            }
            fflush(stdout)
            picturesFailed = !ok
            kill(getpid(), SIGTERM)
        }
    }
}
