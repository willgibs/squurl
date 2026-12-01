import Foundation
import OSLog
import SquurlCore
import SquurlIngest
import SquurlModels
import SquurlStore
import Synchronization

/// The one open library and the one `Core` over it, for the life of the app. Everything that
/// talks to the library (the page bridge today, the local socket later) gets its `Core` from here,
/// so there is never a second store on the same files.
public final class LibraryHost: Sendable {
    public let url: URL
    public let store: LibraryStore
    public let core: Core
    private let closed = Mutex(false)

    private static let log = Logger(subsystem: "com.squurl.app", category: "library")

    private init(url: URL, store: LibraryStore, core: Core) {
        self.url = url
        self.store = store
        self.core = core
    }

    /// Opens the library at `url`, creating it (and its parent folders) when nothing is there,
    /// and starts the core's background work. Runs the blocking store open off the caller.
    public static func open(at url: URL) async throws -> LibraryHost {
        let store = try await Task.detached(priority: .userInitiated) {
            try openStore(at: url)
        }.value
        let core = Core(store: store) { message in
            Self.log.error("core: \(message, privacy: .public)")
        }
        do { try await core.start() } catch {
            // The library still answers; thumbnails wait for the next launch.
            log.error("ingest did not start: \(String(describing: error), privacy: .public)")
        }
        log.notice("opened the library")
        return LibraryHost(url: url, store: store, core: core)
    }

    static func openStore(at url: URL) throws -> LibraryStore {
        if FileManager.default.fileExists(atPath: url.path(percentEncoded: false)) {
            return try LibraryStore.open(at: url)
        }
        try FileManager.default.createDirectory(
            at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        let name = url.deletingPathExtension().lastPathComponent
        return try LibraryStore.create(at: url, name: name.isEmpty ? "Library" : name)
    }

    /// The app's own session: kind app, every scope, under the library's app client id.
    public func openAppSession() async throws -> Session {
        try await core.openSession(
            id: store.appClientID, name: "Squurl", kind: .app, scopes: API.Scope.allCases)
    }

    /// Media files by item id and variant, never by a path.
    public var mediaResolver: any MediaResolver {
        LibraryMediaResolver(locator: MediaLocator(store: store), library: store.package.root)
    }

    /// Waits until ingest has nothing queued or running. For the smoke check and tests.
    public func waitUntilIngestIdle(timeout: Duration = .seconds(60)) async -> Bool {
        await core.waitUntilIngestIdle(timeout: timeout)
    }

    /// Stops background work and closes the store. Safe to call more than once.
    public func close() async {
        let first = closed.withLock { done in
            defer { done = true }
            return !done
        }
        guard first else { return }
        await core.stop()
        do { try store.close() } catch {
            Self.log.error(
                "closing the library failed: \(String(describing: error), privacy: .public)")
        }
        Self.log.notice("closed the library")
    }
}

/// Resolves media once the library has opened (the window loads while it is opening); nothing
/// when it failed to open.
public struct OpeningLibraryMediaResolver: MediaResolver {
    let library: Task<LibraryHost, any Error>

    public init(library: Task<LibraryHost, any Error>) { self.library = library }

    public func resolve(_ ref: MediaRef) async -> URL? {
        guard let host = try? await library.value else { return nil }
        return await host.mediaResolver.resolve(ref)
    }

    public func libraryFolder() async -> URL? {
        guard let host = try? await library.value else { return nil }
        return host.store.package.root
    }
}

/// `MediaResolver` over the ingest lane's `MediaLocator`: an item id and one of the known
/// variants, resolved inside the library package or not at all.
public struct LibraryMediaResolver: MediaResolver {
    let locator: MediaLocator
    let library: URL?

    public init(locator: MediaLocator, library: URL? = nil) {
        self.locator = locator
        self.library = library
    }

    public func libraryFolder() async -> URL? { library }

    public func resolve(_ ref: MediaRef) async -> URL? {
        guard ref.isValid else { return nil }
        return await locator.locate(item: ref.id, variant: ref.variant)
    }
}
