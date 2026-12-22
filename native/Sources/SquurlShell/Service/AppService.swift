import Foundation
import OSLog
import SquurlCore
import SquurlIPC
import SquurlModels
import SquurlSpool
import SquurlStore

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
    /// Whether manifests wait for an app that stays put (`AppPlace.transient`).
    /// Off only in tests, whose app sits in a temporary folder.
    var judgesAppPlace = true

    public init(socket: SocketLocation, browserRoot: URL, helpers: URL) {
        self.socket = socket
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
            helpers: helpers)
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

/// The app-level service for the running app (`docs/protocols/socket.md`): one `ClientService`
/// that both the socket and the page's `layer: service` commands reach, the socket server
/// joined to it, and the Inbox importer. Only the running app serves; it stops at quit.
public final class AppService: Sendable {
    public let paths: ServicePaths
    public let service: ClientService
    public let join: ServiceJoin
    /// Nil when no library opened: nothing is imported until one does (the next launch).
    public let importer: InboxImporter?
    /// Adds what appears in the folders Squurl watches; nil when no library opened.
    public let watcher: FolderWatcher?
    public let browser: BrowserExtension
    let server: SocketServer
    let lock: InstanceLock
    /// The library's app client; nil when no library opened.
    let appIdentity: ClientIdentity?
    /// The open library, or why none is open (the page's service commands are then answered
    /// with that failure, as the session answers its own).
    let library: Result<LibraryHost, any Error>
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

    /// Starts serving `opened`. When no library opened, the socket is still served: `hello` is
    /// refused `library_closed` (docs/protocols/socket.md), and neither the Inbox importer nor the
    /// browser extension starts.
    public init(
        opened: Result<LibraryHost, any Error>, paths: ServicePaths, developmentExtension: Bool,
        lock held: InstanceLock? = nil
    ) async throws {
        self.paths = paths
        self.library = opened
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
        let lock = try held ?? InstanceLock.acquire(paths.socket)
        self.lock = lock
        let browser = BrowserExtension(paths: paths)
        self.browser = browser
        var configuration = ClientService.Configuration(
            folder: paths.supportFolder, library: library?.store.package.root,
            extensionOrigins: { browser.origins() },
            log: { Self.log.error("\($0, privacy: .public)") },
            helperPath: paths.helper.path(percentEncoded: false))
        configuration.browsers = BrowserSwitch.Setup(
            root: paths.browserRoot, nativeHost: paths.nativeHost,
            place: { paths.judgesAppPlace ? AppPlace.transient(paths.helpers) : nil })
        let service = ClientService(configuration)
        self.service = service
        let app = library.map { ClientIdentity.app(id: $0.store.appClientID) }
        appIdentity = app
        let importer = library.map { library in
            InboxImporter(
                core: library.core,
                spool: Spool(
                    root: paths.inbox,
                    imported: { entry in
                        // The browser's last save moves to when the extension queued it.
                        if let browser = entry.browser {
                            service.extensionSaveImported(from: browser, queuedAt: entry.createdAt)
                        }
                    }),
                clients: { source in
                    guard let app else { return nil }
                    return await Self.inboxClient(source, service: service, app: app)
                },
                log: { Self.log.error("inbox: \($0, privacy: .public)") })
        }
        self.importer = importer
        let watcher = library.map { library in
            FolderWatcher(
                core: library.core,
                configuration: FolderWatcher.Configuration(
                    stateFile: paths.inbox.appending(path: "watch-state.json")),
                arrived: { WatcherLink.arrived($0, service: service) },
                log: { Self.log.error("watch: \($0, privacy: .public)") })
        }
        self.watcher = watcher
        let join = ServiceJoin(service: service, opener: LibraryOpener(library: library))
        self.join = join
        // Hooks and the Inbox before the first connection is accepted, so a pairing request
        // that arrives at once still reaches the page.
        service.setHooks(
            ServiceHooks(
                directive: { join.apply($0) },
                presence: { Self.post(.clientPresence($0), to: sink, drops: drops) },
                // To the page (the bridge's app session) only, never to a socket client.
                pairing: { Self.post($0, to: sink, drops: drops) }))
        if let importer { service.setInbox(ImporterInbox(importer: importer)) }
        server = try SocketServer.start(
            location: paths.socket, lock: lock, authenticator: join, sessions: join,
            onChange: { join.connectionChanged($0) })
        join.attach(server)
        guard let importer else {
            Self.log.notice("serving the socket with no library open")
            return
        }
        do { try await importer.start() } catch {
            Self.log.error("the Inbox importer did not start: \(error, privacy: .public)")
        }
        if let watcher {
            watcher.start()
            await service.setFolderWatcher(WatcherLink(watcher: watcher))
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

    /// Starts serving once `library` has opened or failed to open (`LibraryHost.open` logs why).
    /// Ends in nil only when the service cannot start (another copy of the app holds the socket):
    /// the app then runs without serving, and the page's `layer: service` commands go to its
    /// session, which refuses them.
    public static func start(
        library: Task<LibraryHost, any Error>, paths: ServicePaths, developmentExtension: Bool,
        lock: InstanceLock? = nil
    ) -> Task<AppService?, Never> {
        Task {
            let opened: Result<LibraryHost, any Error>
            do { opened = .success(try await library.value) } catch { opened = .failure(error) }
            do {
                return try await AppService(
                    opened: opened, paths: paths, developmentExtension: developmentExtension,
                    lock: lock)
            } catch {
                log.error("not serving the socket: \(error, privacy: .public)")
                return nil
            }
        }
    }

    /// Whether the page's request names a `layer: service` command (scanned only when its size
    /// and depth pass; the service checks both again).
    public static func isServiceCommand(_ envelope: Data) -> Bool {
        struct Header: Decodable { var command: String? }
        guard JSONGuard.check(envelope) == nil,
            let command = try? JSONDecoder().decode(Header.self, from: envelope).command
        else { return false }
        return ClientService.commands.contains(command)
    }

    /// Runs one of the app's own service requests, as the page does through the bridge.
    public func handleAppRequest(_ envelope: Data) async -> Data {
        guard let appIdentity else {
            // No library opened: answered with why, as the page's own session answers it.
            let failure: any Error =
                switch library {
                case .failure(let error): error
                case .success: StoreError.closed
                }
            return CoreConnection.openFailure(
                failure, request: String(decoding: envelope, as: UTF8.self))
        }
        return await service.handle(envelope, caller: appIdentity)
    }

    /// Runs `command` as the app and returns the result object, or nil on an error response.
    func appCall(_ command: String, _ params: [String: Any]) async -> [String: Any]? {
        let body: [String: Any] = ["v": 1, "id": "app-1", "command": command, "params": params]
        guard let data = try? JSONSerialization.data(withJSONObject: body) else { return nil }
        let reply = await handleAppRequest(data)
        guard let object = (try? JSONSerialization.jsonObject(with: reply)) as? [String: Any],
            object["status"] as? String == "ok"
        else { return nil }
        return object["result"] as? [String: Any]
    }

    /// Stops serving: closes every connection and removes the socket. The core's stop also stops
    /// the importer; this does it first so nothing new is claimed while the library closes.
    public func stop() async {
        stopServing()
        await importer?.stop()
        await watcher?.stop()
        eventSink.finish()
    }

    /// Only the socket half of `stop`, at once: for a quit that cannot wait for the importer
    /// (a second termination signal). Removes the socket file if it is still ours.
    public func stopServing() {
        server.stop()
    }

    /// The client an Inbox entry runs as: the active `extension` record for the extension; the
    /// phone is not served yet. Nil fails the entry `not_paired`.
    static func inboxClient(_ source: API.InboxSource, service: ClientService, app: ClientIdentity)
        async -> InboxClient?
    {
        guard source == .extension else { return nil }
        let body = Data(#"{"v":1,"id":"inbox-1","command":"clients.list","params":{}}"#.utf8)
        let reply = await service.handle(body, caller: app)
        guard let object = (try? JSONSerialization.jsonObject(with: reply)) as? [String: Any],
            let result = object["result"] as? [String: Any],
            let clients = result["clients"] as? [[String: Any]],
            let record = clients.first(where: {
                $0["label"] as? String == BrowserExtension.label
                    && $0["kind"] as? String == "extension" && $0["state"] as? String == "active"
            }),
            let id = (record["id"] as? String).flatMap(ClientID.init),
            let name = record["name"] as? String
        else { return nil }
        let scopes = (record["scopes"] as? [String] ?? []).compactMap(API.Scope.init(rawValue:))
        return InboxClient(id: id, name: name, kind: .extension, scopes: scopes)
    }
}

/// A core session as the socket's session.
final class CoreSocketSession: SocketSession {
    let session: Session
    init(_ session: Session) { self.session = session }
    var events: AsyncStream<Data> { session.events }
    func handle(_ request: Data) async -> Data { await session.handle(request) }
    func close() { session.close() }
}

/// Opens core sessions for the join, on the app's one `Core`.
struct LibraryOpener: CoreSessionOpener {
    /// Nil when no library opened: the join then refuses `hello` with `library_closed`.
    let library: LibraryHost?

    func library() async -> SocketLibrary? {
        guard let store = library?.store else { return nil }
        return SocketLibrary(
            id: store.manifest.id.rawValue, name: store.manifest.name,
            root: store.package.root.resolvingSymlinksInPath().path)
    }

    func openSession(for client: ClientIdentity) async throws -> any SocketSession {
        guard let library else { throw StoreError.closed }
        return CoreSocketSession(
            try await library.core.openSession(
                id: client.id, name: client.name, kind: client.kind, scopes: client.scopes,
                options: SessionOptions(
                    allowedCommands: client.allowedCommands, boards: client.boards)))
    }
}

/// The service's list, handed to the watcher; its arrivals, handed back.
struct WatcherLink: FolderWatching {
    let watcher: FolderWatcher

    func watch(_ places: [WatchedPlace]) async {
        await watcher.watch(
            places.map {
                FolderWatcher.Folder(
                    id: $0.id.rawValue, path: $0.path, trash: $0.trash,
                    client: InboxClient(
                        id: $0.clientId, name: $0.clientName, kind: .phone, scopes: $0.scopes))
            })
    }

    static func arrived(_ a: FolderWatcher.Arrival, service: ClientService) {
        service.folderArrived(
            API.WatchedFolderID(unchecked: a.folderId), count: a.count, itemIds: a.itemIds,
            at: a.at)
    }
}

/// The Inbox commands, answered by the importer.
struct ImporterInbox: InboxCommands {
    let importer: InboxImporter

    func failed() async throws -> API.InboxFailedResult {
        do { return try importer.failed() } catch { throw Self.service(error.error) }
    }

    func retry(_ params: API.InboxEntryParams) async throws -> API.InboxRetryResult {
        do { return try importer.retry(params) } catch { throw Self.service(error.error) }
    }

    func discard(_ params: API.InboxEntryParams) async throws -> API.InboxDiscardResult {
        do { return try importer.discard(params) } catch { throw Self.service(error.error) }
    }

    func importWaiting() async { await importer.scan() }

    static func service(_ error: API.ApiError) -> ServiceError {
        ServiceError(
            error.code, error.message, details: error.details, retryable: error.retryable,
            issues: error.issues)
    }
}
