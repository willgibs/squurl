import Foundation
import SquurlCore
import SquurlIPC
import SquurlModels
import SquurlSpool

/// The app-level service over one library, put together here and nowhere else: the
/// `ClientService`, the socket server joined to it, the Inbox importer and the folder watcher
/// (`docs/protocols/socket.md`, `docs/protocols/inbox-spool.md`). The app serves with it, and so
/// does `squurl rpc --service`, so what the conformance scenarios play against is what the app
/// runs. All that differs between the two is in `Host`.
///
/// The start, in this order (`init` is steps 2 to 7, `launchBrowsers` is step 8):
///
/// 1. The instance lock. `Host` cannot be made without it: reading the registry also clears
///    leftovers out of the support folder, which only the one copy that serves may do.
/// 2. The service, then the importer and the watcher, which do nothing yet.
/// 3. The hooks. Whoever connects first may ask to pair at once, and the interface has to hear of
///    it; and from the first session on, a revoke has to find its way to the connections.
/// 4. The Inbox, also before anyone can reach the service: without it `inbox.*` is refused, and
///    turning the extension off would revoke its client without importing what it queued.
/// 5. The socket accepts. When it cannot (it throws), nothing has been imported.
/// 6. The importer: what was saved while Squurl was closed.
/// 7. The watcher, which is then told the folders.
/// 8. The browsers. With the extension on in none of them its client goes, so this comes once the
///    importer can still run what that client queued; and manifests written again close the
///    extension's connections, for which the server has to be there.
///
/// With no library open, steps 6 to 8 are left out, there is no Inbox to answer for, and `hello`
/// is refused `library_closed`.
///
/// The end (`stop`): the socket first, so nobody new comes in; then the importer and the watcher,
/// each of which waits for what it has begun, so nothing new is claimed while the library closes.
/// The library closes after that, by whoever opened it.
public final class ServiceComposition: Sendable {
    /// What the program that serves brings: where, and who hears of it.
    public struct Host: Sendable {
        /// Held from before the service is made.
        public var lock: InstanceLock
        public var socket: SocketLocation
        /// The service's settings. The Inbox is in its folder, its `log` also takes what the
        /// importer and the watcher have to say, and its `library` is set from the core.
        public var service: ClientService.Configuration
        /// Hears the events that are the interface's alone (`client.presence` and the pairing
        /// events), in the order they happened. They go to the app's own sessions, never to a
        /// client of the socket. It runs in a hook: hand the event on and return.
        public var interface: @Sendable (API.Event) -> Void

        public init(
            lock: InstanceLock, socket: SocketLocation, service: ClientService.Configuration,
            interface: @escaping @Sendable (API.Event) -> Void
        ) {
            self.lock = lock
            self.socket = socket
            self.service = service
            self.interface = interface
        }
    }

    public let service: ClientService
    public let join: ServiceJoin
    /// Nil when no library is open.
    public let importer: InboxImporter?
    /// Adds what appears in the folders Squurl watches. Nil when no library is open.
    public let watcher: FolderWatcher?
    private let server: SocketServer
    /// Kept for as long as this is: the server holds it only while it starts.
    private let lock: InstanceLock

    /// Serves `core`, or, when no library opened, only the refusals.
    public init(core: Core?, host: Host) async throws {
        lock = host.lock
        var settings = host.service
        settings.library = core?.store.package.root
        let log = settings.log
        let inbox = settings.folder.appending(path: "Inbox", directoryHint: .isDirectory)
        let service = ClientService(settings)
        self.service = service
        let importer = core.map { core in
            InboxImporter(
                core: core,
                spool: Spool(
                    root: inbox,
                    imported: { entry in
                        // The browser's last save moves to when the extension queued it.
                        if let browser = entry.browser {
                            service.extensionSaveImported(from: browser, queuedAt: entry.createdAt)
                        }
                    }),
                clients: { Self.client(for: $0, of: service) }, log: log)
        }
        self.importer = importer
        let watcher = core.map { core in
            FolderWatcher(
                core: core,
                configuration: FolderWatcher.Configuration(
                    stateFile: inbox.appending(path: "watch-state.json")),
                arrived: { WatcherLink.arrived($0, service: service) }, log: log)
        }
        self.watcher = watcher
        let join = ServiceJoin(service: service, opener: CoreOpener(core: core))
        self.join = join

        service.setHooks(
            ServiceHooks(
                directive: { join.apply($0) },
                presence: { host.interface(.clientPresence($0)) },
                pairing: { host.interface($0) }))
        if let importer { service.setInbox(ImporterInbox(importer: importer)) }

        server = try SocketServer.start(
            location: host.socket, lock: host.lock, authenticator: join, sessions: join,
            onChange: { join.connectionChanged($0) })
        join.attach(server)

        if let importer {
            do { try await importer.start() } catch {
                log("the Inbox importer did not start: \(error)")
            }
        }
        if let watcher {
            watcher.start()
            await service.setFolderWatcher(WatcherLink(watcher: watcher))
        }
    }

    /// The last step of the start: turns the extension on in every browser found (`development`),
    /// writes the manifests of those it is on in again, or, with none, takes its client away.
    public func launchBrowsers(development: Bool) async {
        if await service.launchBrowsers(development: development) {
            join.browserManifestsRewritten()
        }
    }

    /// Stops serving. `Core.stop` stops the importer and the watcher too; this does it first.
    public func stop() async {
        stopServing()
        await importer?.stop()
        await watcher?.stop()
    }

    /// Only the socket's part of `stop`, at once, for a quit that cannot wait. Removes the socket
    /// file if it is still ours.
    public func stopServing() { server.stop() }

    /// The client an Inbox entry runs as. The phone saves files into a watched folder, never
    /// entries. Nil fails the entry `not_paired`.
    private static func client(for source: API.InboxSource, of service: ClientService)
        -> InboxClient?
    {
        guard source == .extension, let client = service.activeExtension() else { return nil }
        return InboxClient(
            id: client.id, name: client.name, kind: client.kind, scopes: client.scopes)
    }
}
