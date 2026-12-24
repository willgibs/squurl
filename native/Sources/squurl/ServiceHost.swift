#if DEBUG
    import Foundation
    import SquurlCore
    import SquurlIPC
    import SquurlModels
    import SquurlSpool

    extension Session: SocketSession {}

    /// `squurl rpc --stdio --library <dir> --service <folder>`: the rpc host plus the app-level
    /// service on a real socket, for the socket conformance adapter. `<folder>` stands in for
    /// the app's support folder: `clients.json`, `credentials/`, `Inbox/` and `run/core.sock`.
    /// The `app` session's `layer: service` commands go to the service, as the bridge does.
    final class ServiceHost: Sendable {
        let service: ClientService
        let core: Core
        let importer: InboxImporter
        let watcher: FolderWatcher
        let server: SocketServer
        let join: ServiceJoin

        init(folder: URL, core: Core, extensionOrigin: String?) throws {
            self.core = core
            let origins: Set<String> = extensionOrigin.map { [$0] } ?? []
            let service = ClientService(
                ClientService.Configuration(
                    folder: folder, library: core.store.package.root,
                    extensionOrigins: { origins }, log: RPCHost.log,
                    helperPath: Bundle.main.executablePath))
            self.service = service
            var settings = InboxImporter.Configuration()
            settings.watch = false
            importer = InboxImporter(
                core: core, spool: Spool(root: folder.appending(path: "Inbox")),
                configuration: settings,
                clients: { Self.inboxClient($0, service: service) },
                log: RPCHost.log)
            try importer.spool.prepare()
            watcher = FolderWatcher(
                core: core,
                configuration: FolderWatcher.Configuration(
                    stateFile: folder.appending(path: "Inbox/watch-state.json")),
                arrived: { [service] a in
                    service.folderArrived(
                        API.WatchedFolderID(unchecked: a.folderId), count: a.count,
                        itemIds: a.itemIds, at: a.at)
                }, log: RPCHost.log)
            let location = SocketLocation(supportFolder: folder.path, fallbackFolder: nil)
            let lock = try InstanceLock.acquire(location)
            join = ServiceJoin(service: service, opener: CoreOpener(core: core))
            server = try SocketServer.start(
                location: location, lock: lock, authenticator: join, sessions: join,
                onChange: { [join] in join.connectionChanged($0) })
            join.attach(server)
            service.setInbox(ImporterInbox(importer: importer))
            // As the app does at launch: import what is waiting in the Inbox, then rescan.
            Task { [importer, watcher, service] in
                do { try await importer.start() } catch {
                    RPCHost.log("the Inbox importer did not start: \(error)")
                }
                watcher.start()
                await service.setFolderWatcher(WatcherLink(watcher: watcher))
            }
        }

        /// The client an Inbox entry runs as, found as the app finds it.
        static func inboxClient(_ source: API.InboxSource, service: ClientService) -> InboxClient? {
            guard source == .extension, let client = service.activeExtension() else { return nil }
            return InboxClient(
                id: client.id, name: client.name, kind: client.kind, scopes: client.scopes)
        }

        /// Directives go to the socket's connections; pairing events to `host`'s app sessions
        /// only, as the bridge sends them to the interface.
        func deliver(to host: Host) {
            service.setHooks(
                ServiceHooks(
                    directive: { [join] in join.apply($0) },
                    pairing: { event in
                        guard let data = try? APICoders.encoder().encode(event) else { return }
                        host.writeToApp(data)
                    }))
        }

        func stop() { server.stop() }
    }

    /// Opens core sessions for the join.
    struct CoreOpener: CoreSessionOpener {
        let core: Core

        func library() async -> SocketLibrary? {
            let store = core.store
            return SocketLibrary(
                id: store.manifest.id.rawValue, name: store.manifest.name,
                root: store.package.root.resolvingSymlinksInPath().path)
        }

        func openSession(for client: ClientIdentity) async throws -> any SocketSession {
            try await core.openSession(
                id: client.id, name: client.name, kind: client.kind, scopes: client.scopes,
                options: SessionOptions(
                    allowedCommands: client.allowedCommands, boards: client.boards))
        }
    }

    /// The Inbox commands answered by the importer.
    /// The service's list, handed to the watcher.
    struct WatcherLink: FolderWatching {
        let watcher: FolderWatcher

        func watch(_ places: [WatchedPlace]) async {
            await watcher.watch(
                places.map {
                    FolderWatcher.Folder(
                        id: $0.id.rawValue, path: $0.path, trash: $0.trash,
                        client: InboxClient(
                            id: $0.clientId, name: $0.clientName, kind: .phone,
                            scopes: $0.scopes))
                })
        }
    }

    struct ImporterInbox: InboxCommands {
        let importer: InboxImporter

        func failed() async throws -> API.InboxFailedResult {
            do { return try importer.failed() } catch { throw ServiceError(error.error) }
        }

        func retry(_ params: API.InboxEntryParams) async throws -> API.InboxRetryResult {
            do { return try importer.retry(params) } catch { throw ServiceError(error.error) }
        }

        func discard(_ params: API.InboxEntryParams) async throws -> API.InboxDiscardResult {
            do { return try importer.discard(params) } catch { throw ServiceError(error.error) }
        }
    }

    extension ServiceError {
        init(_ error: API.ApiError) {
            self.init(
                error.code, error.message, details: error.details, retryable: error.retryable,
                issues: error.issues)
        }
    }
#endif
