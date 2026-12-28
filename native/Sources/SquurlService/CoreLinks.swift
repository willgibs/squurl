import Foundation
import SquurlCore
import SquurlIPC
import SquurlModels
import SquurlStore
import Synchronization

// What the service asks of the core, each answered by the core's own part.

/// A core session as the socket's session.
final class CoreSocketSession: SocketSession {
    let session: Session
    init(_ session: Session) { self.session = session }
    var events: AsyncStream<Data> { session.events }
    func handle(_ request: Data) async -> Data { await session.handle(request) }
    func close() { session.close() }
}

/// Opens core sessions for the join, on the one `Core` there is just now.
final class CoreOpener: CoreSessionOpener {
    private struct Now {
        var core: Core?
        var missing: LibraryMissing?
    }
    private let now: Mutex<Now>

    init(core: Core?, missing: LibraryMissing?) {
        now = Mutex(Now(core: core, missing: missing))
    }

    /// Nil while no library is open: the join then refuses `hello` with `library_closed`.
    func use(_ core: Core?, missing: LibraryMissing? = nil) {
        now.withLock { $0 = Now(core: core, missing: missing) }
    }

    func missing() async -> LibraryMissing? { now.withLock { $0.missing } }

    func library() async -> SocketLibrary? {
        guard let store = now.withLock({ $0.core })?.store else { return nil }
        return SocketLibrary(
            id: store.manifest.id.rawValue, name: store.manifest.name,
            root: store.package.root.resolvingSymlinksInPath().path)
    }

    func openSession(for client: ClientIdentity) async throws -> any SocketSession {
        guard let core = now.withLock({ $0.core }) else { throw StoreError.closed }
        return CoreSocketSession(
            try await core.openSession(
                id: client.id, name: client.name, kind: client.kind, scopes: client.scopes,
                options: SessionOptions(
                    allowedCommands: client.allowedCommands, boards: client.boards)))
    }
}

/// The service's list, handed to the watcher; its arrivals, handed back.
struct WatcherLink: FolderWatching {
    let watcher: FolderWatcher

    func watch(_ places: [WatchedPlace]) async { await watcher.watch(places.map(Self.folder)) }

    static func folder(_ place: WatchedPlace) -> FolderWatcher.Folder {
        FolderWatcher.Folder(
            id: place.id.rawValue, path: place.path, trash: place.trash, isPhone: place.isPhone,
            client: InboxClient(
                id: place.clientId, name: place.clientName, kind: .phone, scopes: place.scopes))
    }

    static func arrived(_ a: FolderWatcher.Arrival, service: ClientService) {
        service.folderArrived(
            API.WatchedFolderID(unchecked: a.folderId), count: a.count, itemIds: a.itemIds,
            at: a.at, collection: a.collection)
    }
}

/// In the watcher's stead while no library is open: what comes into a folder that is added meanwhile
/// is told from what lay in it before.
struct WatcherAtRest: FolderWatching {
    let stateFile: URL
    let log: @Sendable (String) -> Void

    func watch(_ places: [WatchedPlace]) async {
        FolderWatcher.note(places.map(WatcherLink.folder), in: stateFile, log: log)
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

    func importWaiting() async -> Bool { await importer.importWaiting() }

    static func service(_ error: API.ApiError) -> ServiceError {
        ServiceError(
            error.code, error.message, details: error.details, retryable: error.retryable,
            issues: error.issues)
    }
}
