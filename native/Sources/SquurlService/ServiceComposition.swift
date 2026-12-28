import Foundation
import SquurlCore
import SquurlIPC
import SquurlModels
import SquurlSpool
import Synchronization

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
/// 3. The hooks, which the join sets, and no socket starts without the join. Whoever connects first
///    may ask to pair at once, and the interface has to hear of it; and from the first session on,
///    a revoke has to find its way to the connections.
/// 4. The Inbox, also before anyone can reach the service: without it `inbox.*` is refused, and
///    turning the extension off would revoke its client without importing what it queued.
/// 5. The socket accepts. When it cannot (it throws), nothing has been imported.
/// 6. The importer: what was saved while Squurl was closed.
/// 7. The watcher, which is then told the folders. Neither brings anything in before the library was
///    looked through.
/// 8. The browsers. With the extension on in none of them its client goes, so this comes once the
///    importer can still run what that client queued; and manifests written again close the
///    extension's connections, for which the server has to be there.
///
/// With no library open, steps 6 to 8 are left out, there is no Inbox to answer for, and `hello`
/// is refused `library_closed`.
///
/// The library can go while Squurl runs, with its disk, and it or another can come (`detach`,
/// `attach`). The lock, the registry and the socket stay. What is made over a core is made anew: the
/// Inbox and the folders are in the support folder and on the person's disks, so what arrives in
/// between waits there.
///
/// The end (`stop`): the socket first, so nobody new comes in; then the importer and the watcher,
/// each of which waits for what it has begun, so nothing new is claimed while the library closes.
/// The library closes after that, by whoever opened it.
public final class ServiceComposition: LibraryServing {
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
        /// Tells which app is in front, for the names of the apps that screenshots show. Nil: they
        /// get none.
        public var frontApps: (any FrontApps)?

        public init(
            lock: InstanceLock, socket: SocketLocation, service: ClientService.Configuration,
            frontApps: (any FrontApps)? = nil,
            interface: @escaping @Sendable (API.Event) -> Void
        ) {
            self.lock = lock
            self.socket = socket
            self.service = service
            self.frontApps = frontApps
            self.interface = interface
        }
    }

    public let service: ClientService
    public let join: ServiceJoin
    /// Nil while no library is open.
    public var importer: InboxImporter? { part.withLock { $0?.importer } }
    /// Adds what appears in the folders Squurl watches. Nil while no library is open.
    public var watcher: FolderWatcher? { part.withLock { $0?.watcher } }
    private let server: SocketServer
    /// Kept for as long as this is: the server holds it only while it starts.
    private let lock: InstanceLock
    private let opener: CoreOpener
    private let folder: URL
    private let frontApps: (any FrontApps)?
    private let log: @Sendable (String) -> Void
    private let part: Mutex<LibraryPart?>

    /// What is made over one open library.
    private struct LibraryPart {
        let core: Core
        let importer: InboxImporter
        let watcher: FolderWatcher
    }

    /// Serves `core`, or, while no library is open, only the refusals: `missing` says why.
    public init(core: Core?, missing: LibraryMissing? = nil, host: Host) async throws {
        lock = host.lock
        let (inbox, log) = (host.service.folder, host.service.log)
        (folder, frontApps, self.log) = (inbox, host.frontApps, log)
        let service = ClientService(host.service)
        self.service = service
        let opener = CoreOpener(core: core, missing: missing)
        self.opener = opener
        let part = core.map {
            Self.part(
                over: $0, folder: inbox, service: service, frontApps: host.frontApps, log: log)
        }
        self.part = Mutex(part)
        service.setLibrary(core?.store.package.root, missing: missing)
        let join = ServiceJoin(service: service, opener: opener, interface: host.interface)
        self.join = join
        if let part { service.setInbox(ImporterInbox(importer: part.importer)) }

        server = try SocketServer.start(
            location: host.socket, lock: host.lock, authenticator: join, sessions: join,
            onChange: { join.connectionChanged($0) })
        join.attach(server)

        if let part { await start(part) } else { await service.setFolderWatcher(atRest) }
    }

    private static func watchState(in folder: URL) -> URL {
        folder.appending(path: "Inbox/watch-state.json")
    }

    private var atRest: WatcherAtRest {
        WatcherAtRest(stateFile: Self.watchState(in: folder), log: log)
    }

    /// The importer and the watcher of a library, which do nothing yet.
    private static func part(
        over core: Core, folder: URL, service: ClientService, frontApps: (any FrontApps)?,
        log: @escaping @Sendable (String) -> Void
    ) -> LibraryPart {
        let inbox = folder.appending(path: "Inbox", directoryHint: .isDirectory)
        let importer = InboxImporter(
            core: core,
            spool: Spool(
                root: inbox,
                imported: { entry in
                    // The browser's last save moves to when the extension queued it.
                    if let browser = entry.browser {
                        service.extensionSaveImported(from: browser, queuedAt: entry.createdAt)
                    }
                }),
            clients: { client(for: $0, of: service) }, log: log)
        var configuration = FolderWatcher.Configuration(stateFile: watchState(in: folder))
        configuration.frontApps = frontApps
        let watcher = FolderWatcher(
            core: core, configuration: configuration,
            arrived: { WatcherLink.arrived($0, service: service) }, log: log)
        return LibraryPart(core: core, importer: importer, watcher: watcher)
    }

    /// Steps 6 and 7.
    private func start(_ part: LibraryPart) async {
        // Before the Inbox, which can take a while: a folder that is added meanwhile is looked at when
        // it is added.
        await service.setFolderWatcher(WatcherLink(watcher: part.watcher))
        do { try await part.importer.start() } catch {
            log("the Inbox importer did not start: \(error)")
        }
        part.watcher.start()
        // The extension's client stayed for what it had queued, if it is on in no browser.
        if !part.core.store.isLookedThrough {
            part.core.onceLookedThrough { [service] in Task { await service.libraryCame() } }
        }
    }

    /// A library has opened while none was: it is served once this returns.
    public func attach(_ core: Core) async {
        // The one at rest is through with the state file before the watcher reads it.
        await service.setFolderWatcher(nil)
        let part = Self.part(
            over: core, folder: folder, service: service, frontApps: frontApps, log: log)
        self.part.withLock { $0 = part }
        service.setLibrary(core.store.package.root)
        service.setInbox(ImporterInbox(importer: part.importer))
        opener.use(core)
    }

    /// Then its Inbox and the folders are looked after, in the order of the start.
    public func attached() async {
        guard let part = part.withLock({ $0 }) else { return }
        await start(part)
        if part.core.store.isLookedThrough { await service.libraryCame() }
    }

    /// The library is about to be closed: nobody new comes in, who is there is sent away, and
    /// nothing more is brought in once this returns. Whoever asks meanwhile hears `why`.
    public func detach(_ why: LibraryMissing) async {
        opener.use(nil, missing: why)
        join.libraryLeaves(why)
        let part = self.part.withLock { part in
            defer { part = nil }
            return part
        }
        // This first: with no Inbox to import from, and nothing said of why, turning the extension
        // off would take the client that what is queued runs as.
        service.setLibrary(nil, missing: why)
        service.setInbox(nil)
        await part?.importer.stop()
        await part?.watcher.stop()
        // The old one is told of a folder that is added until this one is, stopped or not: what comes
        // into it from then on is new.
        await service.setFolderWatcher(atRest)
    }

    /// Why no library is open, when that changes while none is.
    public func missing(_ why: LibraryMissing?) {
        opener.use(nil, missing: why)
        service.setLibrary(nil, missing: why)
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
