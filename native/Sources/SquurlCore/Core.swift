import Foundation
import SquurlModels
import SquurlStore
import Synchronization

/// The command bus: Core API version 0 over one open library. Hosts (the app's bridge, the
/// socket, `squurl rpc`) open a `Session` per connected client and hand it request envelopes.
///
/// The core trusts its host for who a client is; pairing and tokens belong to the host.
public final class Core: Sendable {
    public let store: LibraryStore
    /// Where the core reports internal errors (never sent to clients). Hosts send it to stderr
    /// or the unified log.
    let log: @Sendable (String) -> Void
    let queries = QueryCursors()
    private let subscribers = Mutex<[UUID: AsyncStream<Data>.Continuation]>([:])

    public init(store: LibraryStore, log: @escaping @Sendable (String) -> Void = { _ in }) {
        self.store = store
        self.log = log
    }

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
