import Foundation
import SquurlCore
import SquurlIPC
import SquurlModels
import SquurlStore

// What the service asks of the core, each answered by the core's own part.

/// A core session as the socket's session.
final class CoreSocketSession: SocketSession {
    let session: Session
    init(_ session: Session) { self.session = session }
    var events: AsyncStream<Data> { session.events }
    func handle(_ request: Data) async -> Data { await session.handle(request) }
    func close() { session.close() }
}

/// Opens core sessions for the join, on the one `Core`.
struct CoreOpener: CoreSessionOpener {
    /// Nil when no library opened: the join then refuses `hello` with `library_closed`.
    let core: Core?

    func library() async -> SocketLibrary? {
        guard let store = core?.store else { return nil }
        return SocketLibrary(
            id: store.manifest.id.rawValue, name: store.manifest.name,
            root: store.package.root.resolvingSymlinksInPath().path)
    }

    func openSession(for client: ClientIdentity) async throws -> any SocketSession {
        guard let core else { throw StoreError.closed }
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
