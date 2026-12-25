import Foundation
import OSLog
import SquurlCore
import SquurlIPC
import SquurlModels
import SquurlService
import SquurlStore
import Synchronization

/// Every place the app serves from. `standard` is the real one; the smoke check and tests build
/// their own over temporary folders, so they never touch the person's socket, credentials, Inbox
/// or browser folders.
public struct ServicePaths: Sendable {
    /// Holds `clients.json`, `credentials/`, `Inbox/` and `run/core.sock`.
    public var socket: SocketLocation
    /// The folder the browsers keep their data in (`~/Library/Application Support`), under which
    /// each browser's `NativeMessagingHosts/` lives.
    public var browserRoot: URL
    /// The bundled helpers: `squurl` and `SquurlNativeHost`.
    public var helpers: URL
    /// Holds what is made of a library and can be made again. Under the support folder unless said
    /// otherwise, so that a test's or a debug build's never meets the person's.
    public var caches: URL
    /// Whether manifests wait for an app that stays put (`AppPlace.transient`).
    /// Off only in tests, whose app sits in a temporary folder.
    var judgesAppPlace = true

    public init(socket: SocketLocation, browserRoot: URL, helpers: URL, caches: URL? = nil) {
        self.socket = socket
        self.caches =
            caches
            ?? URL(filePath: socket.supportFolder, directoryHint: .isDirectory)
            .appending(path: "Caches", directoryHint: .isDirectory)
        self.browserRoot = browserRoot
        self.helpers = helpers
    }

    public var supportFolder: URL {
        URL(filePath: socket.supportFolder, directoryHint: .isDirectory)
    }
    public var inbox: URL { supportFolder.appending(path: "Inbox", directoryHint: .isDirectory) }
    /// `squurl`, the path the setup text names.
    public var helper: URL { helpers.appending(path: "squurl") }
    public var nativeHost: URL { helpers.appending(path: "SquurlNativeHost") }

    /// Everything under `folder` (the smoke check): never the real ones. Chrome's data folder is
    /// made there so its manifest is written. Keep `folder` short: the socket path must fit in
    /// `sun_path` (104 bytes).
    public static func temporary(in folder: URL, bundle: URL = Bundle.main.bundleURL)
        -> ServicePaths
    {
        let browsers = folder.appending(path: "b", directoryHint: .isDirectory)
        try? FileManager.default.createDirectory(
            at: browsers.appending(path: "Google/Chrome"), withIntermediateDirectories: true)
        return ServicePaths(
            socket: SocketLocation(
                supportFolder: folder.appending(path: "s").path(percentEncoded: false),
                fallbackFolder: nil),
            browserRoot: browsers,
            helpers: bundle.appending(path: "Contents/Helpers", directoryHint: .isDirectory))
    }

    /// The real locations for the app at `bundle` in a release build. A debug build puts
    /// everything under its own support folder (`SQUURL_SUPPORT`, or else `Squurl Debug`; see
    /// `SocketLocation.supportOverride`): the browsers become `<folder>/browsers/<browser>/`,
    /// never a real browser folder (see `docs/dev/debug-session.md`).
    public static func standard(
        bundle: URL = Bundle.main.bundleURL,
        home: URL = FileManager.default.homeDirectoryForCurrentUser,
        environment: [String: String] = ProcessInfo.processInfo.environment
    ) -> ServicePaths {
        let helpers = bundle.appending(path: "Contents/Helpers", directoryHint: .isDirectory)
        let homePath = home.path(percentEncoded: false).replacing(/\/$/, with: "")
        if let folder = SocketLocation.supportOverride(environment: environment, home: homePath) {
            let browsers = URL(filePath: folder, directoryHint: .isDirectory)
                .appending(path: "browsers", directoryHint: .isDirectory)
            // Chrome's folder, so the app writes the manifest a test profile there reads.
            try? FileManager.default.createDirectory(
                at: browsers.appending(path: "Google/Chrome"), withIntermediateDirectories: true)
            return ServicePaths(
                socket: .standard(home: homePath, environment: environment), browserRoot: browsers,
                helpers: helpers)
        }
        return ServicePaths(
            socket: .standard(home: homePath, environment: environment),
            browserRoot: home.appending(
                path: "Library/Application Support", directoryHint: .isDirectory),
            helpers: helpers,
            caches: home.appending(
                path: "Library/Caches/com.squurl.app", directoryHint: .isDirectory))
    }

    /// The library a debug build opens when none is named: `<support folder>/Main.squurllibrary`,
    /// so a debug build never opens the person's library by default. Always nil in a release
    /// build.
    public static func sessionLibrary(
        environment: [String: String] = ProcessInfo.processInfo.environment,
        home: URL = FileManager.default.homeDirectoryForCurrentUser
    ) -> URL? {
        SocketLocation.supportOverride(
            environment: environment,
            home: home.path(percentEncoded: false).replacing(/\/$/, with: "")
        ).map {
            URL(filePath: $0, directoryHint: .isDirectory)
                .appending(path: "Main.squurllibrary", directoryHint: .isDirectory)
        }
    }
}

/// The app-level service for the running app: `ServiceComposition`, which the socket and the page's
/// `layer: service` commands both reach, with what only the app has: its log, the page's events,
/// and the list of origins the browser extension may come from. Only the running app serves; it
/// stops at quit.
public final class AppService: Sendable {
    public let paths: ServicePaths
    let composition: ServiceComposition
    public var service: ClientService { composition.service }
    /// Nil while no library is open: nothing is imported until one is.
    public var importer: InboxImporter? { composition.importer }
    public let browser: BrowserExtension
    /// The page, as the open library knows it. While none is open it is somebody all the same: the
    /// commands about this Mac are answered then too.
    private let appIdentity: Mutex<ClientIdentity>
    /// The extension starts with the first library that opens.
    private let browserStarts: Mutex<Bool?>
    /// The interface-only events (`client.presence`, and the pairing events) for the page, in
    /// the order the service raised them. One consumer: the bridge's app session.
    public let events: AsyncStream<Data>
    let eventSink: AsyncStream<Data>.Continuation
    /// Noted when `events` dropped an event the page had not taken.
    let eventDrops: EventDrops

    static let log = Logger(subsystem: "com.squurl.app", category: "service")

    /// Starts serving `library`. Throws when another copy of the app holds the socket
    /// (`SocketSetupError`), so a second copy never takes it. Interface-only events go to `events`.
    /// `lock` is the instance lock the app took at launch (`SingleInstance`); nil takes it here.
    public convenience init(
        library: LibraryHost, paths: ServicePaths, developmentExtension: Bool,
        lock held: InstanceLock? = nil
    ) async throws {
        try await self.init(
            opened: .success(library), paths: paths, developmentExtension: developmentExtension,
            lock: held)
    }

    /// Starts serving `opened`. While no library is open, the socket is still served: `hello` is
    /// refused `library_closed` (docs/protocols/socket.md), and the Inbox importer and the browser
    /// extension start with the first that opens (`attach`).
    public init(
        opened: Result<LibraryHost, any Error>, paths: ServicePaths, developmentExtension: Bool,
        lock held: InstanceLock? = nil
    ) async throws {
        self.paths = paths
        let library = try? opened.get()
        // Bounded against a consumer that has stopped. `CoreConnection.forwardEvents` drains it on
        // the main actor into the bridge's queue whether or not the window can be seen; that queue
        // is where events wait for frames, and it tells the page (`core.reconnected`) when it could
        // not keep them, so the page reads `clients.list` and the pending requests again.
        let (events, sink) = AsyncStream<Data>.makeStream(
            bufferingPolicy: .bufferingNewest(10_000))
        self.events = events
        eventSink = sink
        let drops = EventDrops()
        eventDrops = drops
        // Before the list of origins is read and the service is made (`ServiceComposition`, step 1).
        let lock = try held ?? InstanceLock.acquire(paths.socket)
        let browser = BrowserExtension(paths: paths)
        self.browser = browser
        var configuration = ClientService.Configuration(
            folder: paths.supportFolder, extensionOrigins: { browser.origins() },
            log: { Self.log.error("\(LogLine.clean($0), privacy: .public)") },
            helperPath: paths.helper.path(percentEncoded: false))
        configuration.browsers = BrowserSwitch.Setup(
            root: paths.browserRoot, nativeHost: paths.nativeHost,
            place: { paths.judgesAppPlace ? AppPlace.transient(paths.helpers) : nil })
        appIdentity = Mutex(.app(id: library?.store.appClientID ?? .generate()))
        browserStarts = Mutex(library == nil ? developmentExtension : nil)
        let missing: LibraryMissing? =
            if case .failure(let why) = opened { why as? LibraryMissing } else { nil }
        composition = try await ServiceComposition(
            core: library?.core, missing: missing,
            host: ServiceComposition.Host(
                lock: lock, socket: paths.socket, service: configuration,
                interface: { Self.post($0, to: sink, drops: drops) }))
        guard library != nil else {
            Self.log.notice("serving the socket with no library open")
            return
        }
        await browser.launch(developmentExtension: developmentExtension, service: self)
        Self.log.notice("serving the socket")
    }

    /// Hands an event to the page's stream and returns: never back into the service or the join
    /// from a hook. `yield` keeps the order the hooks were called in.
    /// A drop (the stream is bounded) is noted in `drops`.
    static func post(
        _ event: API.Event, to sink: AsyncStream<Data>.Continuation, drops: EventDrops
    ) {
        guard let data = try? APICoders.encoder().encode(event) else { return }
        drops.note(sink.yield(data))
    }

    /// Starts serving once `library` has opened or not, and serves each that opens after it.
    /// Ends in nil only when the service cannot start (another copy of the app holds the socket):
    /// the app then runs without serving, and the page's `layer: service` commands go to its
    /// session, which refuses them.
    public static func start(
        library: AppLibrary, paths: ServicePaths, developmentExtension: Bool,
        lock: InstanceLock? = nil
    ) -> Task<AppService?, Never> {
        Task {
            do {
                return try await library.serve { stand in
                    let opened: Result<LibraryHost, any Error> =
                        switch stand {
                        case .open(let library): .success(library)
                        case .missing(let why, _): .failure(why)
                        case .failed(let error): .failure(error)
                        case .opening, .closed: .failure(StoreError.closed)
                        }
                    let service = try await AppService(
                        opened: opened, paths: paths,
                        developmentExtension: developmentExtension, lock: lock)
                    service.service.setPlace(library)
                    library.onChange { [sink = service.eventSink, drops = service.eventDrops] in
                        Self.post($0, to: sink, drops: drops)
                    }
                    return service
                }
            } catch {
                log.error("not serving the socket: \(LogLine.clean(error), privacy: .public)")
                return nil
            }
        }
    }

    /// Runs one of the app's own service requests, as the page does through the bridge.
    public func handleAppRequest(_ envelope: Data) async -> Data {
        await service.handle(envelope, caller: appIdentity.withLock { $0 })
    }

    /// Runs `command` as the app and returns the result object, or nil on an error response.
    package func appCall(_ command: String, _ params: [String: Any]) async -> [String: Any]? {
        let body: [String: Any] = ["v": 1, "id": "app-1", "command": command, "params": params]
        guard let data = try? JSONSerialization.data(withJSONObject: body) else { return nil }
        let reply = await handleAppRequest(data)
        guard let object = (try? JSONSerialization.jsonObject(with: reply)) as? [String: Any],
            object["status"] as? String == "ok"
        else { return nil }
        return object["result"] as? [String: Any]
    }

    /// Stops serving (`ServiceComposition.stop`), then ends the page's events. The library closes
    /// after this.
    public func stop() async {
        await composition.stop()
        eventSink.finish()
    }

    /// Only the socket half of `stop`, at once: for a quit that cannot wait for the importer
    /// (a second termination signal).
    public func stopServing() { composition.stopServing() }
}

extension AppService: LibraryServing {
    public func attach(_ core: Core) async {
        appIdentity.withLock { $0 = .app(id: core.store.appClientID) }
        await composition.attach(core)
        let starts = browserStarts.withLock { starts in
            defer { starts = nil }
            return starts
        }
        if let starts { await browser.launch(developmentExtension: starts, service: self) }
        Self.log.notice("a library is open")
    }

    public func detach(_ why: LibraryMissing) async {
        await composition.detach(why)
        Self.log.notice("no library is open: \(why.rawValue, privacy: .public)")
    }

    public func missing(_ why: LibraryMissing?) { composition.missing(why) }
}
