import Foundation
import SquurlIngest
import SquurlModels
import SquurlStore
import Synchronization

/// The command bus: Core API version 0 over one open library. Hosts (the app's bridge, the
/// socket, `squurl rpc`) open a `Session` per connected client and hand it request envelopes.
///
/// The core trusts its host for who a client is; pairing and tokens belong to the host.
///
/// The core owns the library's ingest worker: `start()` when the library opens, `stop()`
/// before it closes. Adds of bytes and files queue ingest after the store add and never wait
/// for it.
public final class Core: Sendable {
    public let store: LibraryStore
    /// Thumbnails, palettes and media facts for added files.
    let ingest: IngestWorker
    /// Where the core reports internal errors (never sent to clients). Hosts send it to stderr
    /// or the unified log.
    let log: @Sendable (String) -> Void
    let queries = QueryCursors()
    /// Sends `changes` and `agent.activity` events in commit order.
    let announcer = Announcer()
    /// Gathers ingest's events into `media.ready`, sent through `announcer`.
    let mediaAnnouncer = MediaAnnouncer()
    private let subscribers = Mutex<[UUID: AsyncStream<Data>.Continuation]>([:])

    /// Downloads url inputs that expect media.
    let fetcher: MediaFetcher

    public init(
        store: LibraryStore, ingest configuration: IngestConfiguration = IngestConfiguration(),
        fetcher: MediaFetcher = MediaFetcher(),
        log: @escaping @Sendable (String) -> Void = { _ in }
    ) {
        self.store = store
        self.ingest = IngestWorker(store: store, configuration: configuration)
        self.fetcher = fetcher
        self.log = log
        announcer.start(core: self)
        // Observed before the worker starts, so no ingest event is missed.
        ingest.observe { [weak self] event in
            guard let self, let ready = self.mediaAnnouncer.note(event) else { return }
            self.announcer.mediaReady(ready)
        }
    }

    /// Starts background work (the ingest worker). Call once the library is open.
    public func start() async throws {
        // Downloads left by a session that died are never used.
        try? FileManager.default.removeItem(at: fetchDirectory)
        try await ingest.start()
    }

    /// The library's own temporary area for downloads (`tmp/fetch` in the package), 0700.
    var fetchDirectory: URL { store.package.root.appending(path: "tmp/fetch") }

    /// Downloads every url input that expects media, concurrently (the fetcher bounds how many
    /// run at once). Keyed by input index; the caller removes the files of successes.
    func download(_ inputs: [API.AddInput], guarded: Bool) async -> [Int:
        Result<FetchedMedia, FetchFailure>]
    {
        let wanted = inputs.enumerated().compactMap { index, input -> (Int, String)? in
            if case .url(let v) = input, v.expect == .media { (index, v.url) } else { nil }
        }
        guard !wanted.isEmpty else { return [:] }
        let directory = fetchDirectory
        return await withTaskGroup(of: (Int, Result<FetchedMedia, FetchFailure>).self) { group in
            for (index, url) in wanted {
                group.addTask {
                    (index, await self.fetcher.fetch(url, guarded: guarded, into: directory))
                }
            }
            var results: [Int: Result<FetchedMedia, FetchFailure>] = [:]
            for await (index, result) in group { results[index] = result }
            return results
        }
    }

    /// Stops background work and waits for jobs in flight; call before closing the library.
    /// Sends the `media.ready` still gathered and every event queued before it, then ends
    /// every session's event stream.
    public func stop() async {
        await ingest.stop()
        if let ready = mediaAnnouncer.flush() { announcer.mediaReady(ready) }
        await announcer.drain()
        let all = subscribers.withLock { subscribers in
            defer { subscribers.removeAll() }
            return Array(subscribers.values)
        }
        for continuation in all { continuation.finish() }
    }

    /// Ingest progress (metadata, derived files, colours) for the shell. On the wire it is
    /// coalesced into `media.ready` events (`MediaAnnouncer`).
    public func ingestEvents() -> AsyncStream<IngestEvent> { ingest.events() }

    /// Waits until ingest has nothing queued or running; false on timeout. For hosts and tests
    /// that must observe finished thumbnails and colours deterministically.
    public func waitUntilIngestIdle(timeout: Duration = .seconds(60)) async -> Bool {
        await ingest.waitUntilIdle(timeout: timeout)
    }

    /// Queues ingest for newly added items with files. Only the job rows are written (one
    /// small write, before the response, so a host waiting for idle never misses them); the
    /// caller never waits for the work itself.
    func queueIngest(_ ids: [ItemID]) async {
        guard !ids.isEmpty else { return }
        do { try await ingest.enqueue(ids) } catch {
            // The worker's reconciler finds items left without jobs and queues them later.
            log("queueing ingest failed: \(error)")
        }
    }

    // Permanent deletion is not in API 0.1 (trash is undoable and keeps files). When it lands
    // (emptying the trash, deleting for good), call `ingest.removeDerived(ids)` once the store
    // delete has committed, as ingest keeps derived files while a deletion can be undone.

    /// Reads the pixel size from an image header at add time, so the grid can lay an item out
    /// before the worker has looked at it, and sizes derived files for `items.media` (within
    /// the ingest configuration's `headerProbeLimit`).
    var measure: MediaMeasure { ingest.measure }

    /// Opens a session for a client the host has identified. `id` comes from the host's
    /// registry; the library records the client under it (a system write, not undoable) and
    /// refuses scopes its kind may never hold: only the app may hold settings or destroy.
    public func openSession(
        id: ClientID, name: String, kind: API.ClientKind, scopes: [API.Scope],
        options: SessionOptions = SessionOptions()
    ) async throws -> Session {
        let name = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard (1...120).contains(name.unicodeScalars.count) else {
            throw SessionError.invalidName
        }
        if kind != .app, let scope = scopes.first(where: { $0 == .settings || $0 == .destroy }) {
            throw SessionError.scopeNotAllowed(scope, kind)
        }
        var seen = Set<API.Scope>()
        let scopes = scopes.filter { seen.insert($0).inserted }
        let storeKind = SquurlStore.ClientKind(rawValue: kind.rawValue) ?? .agent
        try await store.registerClient(
            id: id, name: name, kind: storeKind, scopes: scopes.map(\.rawValue))
        // Events cover what is committed from here on.
        announcer.begin(at: try await store.feedCursor())
        let caller = API.CallerInfo(id: id, name: name, kind: kind, scopes: scopes)
        let (stream, continuation) = AsyncStream.makeStream(
            of: Data.self, bufferingPolicy: .bufferingNewest(1024))
        let token = UUID()
        subscribers.withLock { $0[token] = continuation }
        return Session(
            core: self, caller: caller, options: options, events: stream, token: token)
    }

    func unsubscribe(_ token: UUID) {
        let continuation = subscribers.withLock { $0.removeValue(forKey: token) }
        continuation?.finish()
    }

    /// Sends an event envelope to every open session.
    func broadcast(_ event: API.Event) {
        guard let data = try? APICoders.encoder().encode(event) else { return }
        let all = subscribers.withLock { Array($0.values) }
        for continuation in all { continuation.yield(data) }
    }
}

/// What only the host can set for a session; no client can set these over the wire.
public struct SessionOptions: Sendable, Hashable {
    /// When set, a command outside this set fails with SCOPE_DENIED whatever the scopes.
    public var allowedCommands: Set<String>?
    /// Folders a session may add files from even when its kind is not app or CLI (after
    /// resolving symbolic links, and only regular files). Without roots, file inputs stay
    /// reserved to the app and the CLI.
    public var fileRoots: [URL]?

    public init(allowedCommands: Set<String>? = nil, fileRoots: [URL]? = nil) {
        self.allowedCommands = allowedCommands
        self.fileRoots = fileRoots
    }
}

/// Why a session could not open.
public enum SessionError: Error, Hashable, Sendable, CustomStringConvertible {
    case invalidName
    /// Only the app may hold settings or destroy.
    case scopeNotAllowed(API.Scope, API.ClientKind)

    public var description: String {
        switch self {
        case .invalidName: "a client name is 1 to 120 characters"
        case .scopeNotAllowed(let scope, let kind):
            "a client of kind \(kind.rawValue) may not hold the \(scope.rawValue) scope"
        }
    }
}
