import Foundation
import OSLog
import SquurlCore
import SquurlIPC
import SquurlIngest
import SquurlModels
import SquurlService
import SquurlStore
import Synchronization

/// The one open library and the one `Core` over it, for the life of the app. Everything that
/// talks to the library (the page bridge today, the local socket later) gets its `Core` from here,
/// so there is never a second store on the same files.
public final class LibraryHost: OpenedLibrary {
    public let url: URL
    public let store: LibraryStore
    public let core: Core
    /// Small pictures of everything in it; nil where the app was given no folder for its caches.
    let small: SmallPictureDesk?
    private let filling: Task<Void, Never>?
    private let closed = Mutex(false)

    private static let log = Logger(subsystem: "com.squurl.app", category: "library")

    private init(url: URL, store: LibraryStore, core: Core, small: SmallPictureDesk?) {
        self.small = small
        filling = small.map { small in Task(priority: .utility) { await small.fill() } }
        self.url = url
        self.store = store
        self.core = core
    }

    /// Opens the library at `url`, creating it (and its parent folders) when nothing is there and
    /// it is `making` one, and starts the core's background work. Runs the blocking store open off the caller.
    /// A failed open is written to the log with its step and reason (public) and the library's
    /// path and the error's own description (private: either can hold the path).
    /// When nothing was at `url` and making a library there failed, the error is wrapped in
    /// `LibraryNotCreated`. `reading` is how pictures are read, where that is not as usual (the
    /// smoke run holds it until it lets go). `caches`: where what is made of a library and can be
    /// thrown away is kept, outside it (`ServicePaths.caches`).
    public static func open(
        at url: URL, making: Bool = true, reading: AnalysisConfiguration? = nil, caches: URL? = nil,
        options: LibraryStore.OpenOptions = .init()
    ) async throws -> LibraryHost {
        try await open(at: url, making: making, reading: reading, caches: caches) {
            try openStore(at: $0, creating: $1, options)
        }
    }

    /// `with` opens the store: a test puts one there that fails.
    static func open(
        at url: URL, making: Bool = true, reading: AnalysisConfiguration? = nil, caches: URL? = nil,
        with openStore: @escaping @Sendable (URL, Bool) throws -> LibraryStore
    ) async throws -> LibraryHost {
        let creating =
            making && !FileManager.default.fileExists(atPath: url.path(percentEncoded: false))
        let store: LibraryStore
        do {
            store = try await Task.detached(priority: .userInitiated) {
                try openStore(url, creating)
            }.value
        } catch {
            let failure = openFailure(error, creating: creating)
            log.error(
                "the library did not open while \(failure.step, privacy: .public): \(failure.reason, privacy: .public) (\(url.path(percentEncoded: false), privacy: .private): \(String(describing: error), privacy: .private))"
            )
            // Told as that and as nothing else, above all not as damage, for which an older copy of
            // the library is offered.
            let isFull = LibraryStore.diskIsFull(after: error, at: url)
            let told: any Error = isFull ? StoreError.diskFull : error
            throw creating ? LibraryNotCreated(underlying: told) : told
        }
        var analysis = reading ?? AnalysisConfiguration()
        analysis.afterStart = .seconds(3)
        var ingest = IngestConfiguration()
        ingest.isQuiet = { !PersonAtWork.shared.isAtWork }
        let small = caches.map {
            SmallPictureDesk(
                store: store,
                root: $0.appending(path: "Small Pictures", directoryHint: .isDirectory),
                configuration: ingest)
        }
        ingest.othersFirst = { small?.goesFirst == true }
        let core = Core(store: store, ingest: ingest, analysis: analysis) { message in
            Self.log.error("core: \(LogLine.clean(message), privacy: .public)")
        }
        do { try await core.start() } catch {
            // The library still answers; thumbnails wait for the next launch.
            log.error("ingest did not start: \(LogLine.clean(error), privacy: .public)")
        }
        log.notice("opened the library")
        return LibraryHost(url: url, store: store, core: core, small: small)
    }

    /// The public half of the log line for a failed open: which step, and a reason that holds
    /// no path (a store error's case, the sentence of a refused folder, or an error's domain and
    /// code).
    static func openFailure(_ error: any Error, creating: Bool) -> (step: String, reason: String) {
        let step = creating ? "creating it" : "opening it"
        guard let storeError = error as? StoreError else {
            let error = error as NSError
            return (step, "\(error.domain) \(error.code)")
        }
        switch storeError {
        case .unsafeFolder(let name), .folderIsAFile(let name), .folderNotUsable(let name):
            // The library's own name is a person's.
            if LibraryOpenFailure.packageFolders.contains(name) {
                return (step, storeError.description)
            }
        default: break
        }
        return (step, Mirror(reflecting: storeError).children.first?.label ?? "\(storeError)")
    }

    /// `creating` is settled before: where a library is only to be opened, and its disk goes in this
    /// moment, no folder is made in its place.
    static func openStore(
        at url: URL, creating: Bool, _ options: LibraryStore.OpenOptions = .init()
    ) throws -> LibraryStore {
        guard creating else {
            // The core looks through a large database behind the open window.
            var options = options
            options.looksAfter = true
            return try LibraryStore.open(at: url, options: options)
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

    /// From here on boards can be drawn (`boards.picture`), with the interface found at
    /// `interfaceRoot` or, in development, at `startURL`.
    @MainActor
    public func drawBoards(interfaceRoot: URL, startURL: URL?) {
        core.draws(
            with: BoardPainter(
                interfaceRoot: interfaceRoot, startURL: startURL ?? ShellScheme.indexURL,
                resolver: mediaResolver))
    }

    /// Says how to learn whether the window is open (`view.get`).
    public func looksForWindow(_ isOpen: @escaping @Sendable () async -> Bool) {
        core.looksForWindow(isOpen)
    }

    /// Media files by item id and variant, never by a path.
    public var mediaResolver: any MediaResolver {
        LibraryMediaResolver(
            locator: MediaLocator(store: store), library: store.package.root, pages: core.pages,
            smallPictures: small, cutouts: core.cutouts, opened: openedMedia)
    }

    @Sendable private func openedMedia(_ id: String) async -> LibraryMediaResolver? {
        guard let its = await core.openedCollection(holding: ItemID(unchecked: id)) else {
            return nil
        }
        return LibraryMediaResolver(locator: MediaLocator(store: its.store), pages: its.pages)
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
        filling?.cancel()
        await small?.stop()
        await core.stop()
        do { try await store.close() } catch {
            Self.log.error(
                "closing the library failed: \(LogLine.clean(error), privacy: .public)")
        }
        Self.log.notice("closed the library")
    }
}

/// The place of the one library in the app (`LibrarySeat`).
public typealias AppLibrary = LibrarySeat<LibraryHost>

extension LibrarySeat where Library == LibraryHost {
    /// `usual` is opened when nothing else is noted in `support`; without `support` it is a library
    /// for this run only.
    public static func ofApp(
        usual: URL, support: URL?, volumes: any Volumes = SystemVolumes(),
        opening: @escaping Opening = {
            try await LibraryHost.open(at: $0, making: $1.makes, options: $1.options)
        }
    ) -> AppLibrary {
        let logger = Logger(subsystem: "com.squurl.app", category: "library")
        let log: @Sendable (String) -> Void = { logger.error("\($0, privacy: .private)") }
        return AppLibrary(
            Configuration(
                usual: usual,
                notes: support.map {
                    LibraryPlaceFile(support: $0.path(percentEncoded: false), log: log)
                }, volumes: volumes, sentence: { LibraryOpenFailure($0, of: $1).sentence }, log: log
            ),
            opening: opening)
    }
}

/// Resolves media in the library that is open, once it has opened (the window loads while it is
/// opening); nothing while none is.
public struct OpeningLibraryMediaResolver: MediaResolver {
    let library: AppLibrary

    public init(library: AppLibrary) { self.library = library }

    public func resolve(_ ref: MediaRef) async -> URL? {
        guard let host = try? await library.library() else { return nil }
        return await host.mediaResolver.resolve(ref)
    }

    public func stored(_ ref: MediaRef) async -> URL? {
        guard let host = try? await library.library() else { return nil }
        return await host.mediaResolver.stored(ref)
    }

    public func names(of ids: [String]) async -> [String: OriginalNames] {
        guard let host = try? await library.library() else { return [:] }
        return await host.mediaResolver.names(of: ids)
    }

    public func page(_ ref: MediaRef) async -> PagePicture {
        guard let host = try? await library.library() else { return .missing }
        return await host.mediaResolver.page(ref)
    }

    public func small(_ ask: SmallPicturesAsk) async -> Data? {
        guard let host = try? await library.library() else { return nil }
        return await host.mediaResolver.small(ask)
    }

    /// The open library's package; when it did not open, the place it was tried, if something is
    /// there.
    public func libraryFolder() async -> URL? {
        if let host = try? await library.library() { return host.store.package.root }
        guard let url = library.lastPlace,
            FileManager.default.fileExists(atPath: url.path(percentEncoded: false))
        else { return nil }
        return url
    }
}

/// `MediaResolver` over ingest's `MediaLocator`: an item id and one of the known
/// variants, resolved inside the library package or not at all.
public struct LibraryMediaResolver: MediaResolver {
    let locator: MediaLocator
    let library: URL?
    let pages: PageArtist?
    let smallPictures: SmallPictureDesk?
    let cutouts: CutOutDesk?
    /// Where the media of an item are that is in a collection file somebody looks around in.
    let opened: @Sendable (String) async -> LibraryMediaResolver?

    public init(
        locator: MediaLocator, library: URL? = nil, pages: PageArtist? = nil,
        smallPictures: SmallPictureDesk? = nil, cutouts: CutOutDesk? = nil,
        opened: @escaping @Sendable (String) async -> LibraryMediaResolver? = { _ in nil }
    ) {
        self.smallPictures = smallPictures
        self.cutouts = cutouts
        self.locator = locator
        self.library = library
        self.pages = pages
        self.opened = opened
    }

    public func libraryFolder() async -> URL? { library }

    /// The same item for the resolver of its own library.
    private static func own(_ ref: MediaRef) -> MediaRef {
        MediaRef(id: ref.id, variant: ref.variant)
    }

    public func resolve(_ ref: MediaRef) async -> URL? {
        if ref.isOpened {
            guard ref.isValid else { return nil }
            return await opened(ref.id)?.resolve(Self.own(ref))
        }
        if let ask = CutOutAsk(variant: ref.variant) {
            guard ref.isValid, let id = ItemID(ref.id) else { return nil }
            return await cutouts?.picture(id, ask)
        }
        guard let file = await stored(ref), !MediaProbe.isNamedSVG(file) else { return nil }
        // The previews are ours, and a video's original is asked for part by part.
        guard ref.variant == "original",
            MediaContentType.forFile(file).hasPrefix("image/"),
            await MediaProbe.isTooLargeToShow(file)
        else { return file }
        return nil
    }

    /// Nothing of a file that is only looked at is handed on.
    public func stored(_ ref: MediaRef) async -> URL? {
        guard ref.isValid, !ref.isOpened else { return nil }
        return await locator.locate(item: ref.id, variant: ref.variant)
    }

    public func names(of ids: [String]) async -> [String: OriginalNames] {
        await locator.names(of: ids)
    }

    public func page(_ ref: MediaRef) async -> PagePicture {
        if ref.isOpened {
            guard ref.isValid, let opened = await opened(ref.id) else { return .missing }
            return await opened.page(Self.own(ref))
        }
        guard ref.isValid, let ask = PageAsk(item: ref.id, variant: ref.variant), let pages
        else { return .missing }
        return await pages.picture(ask)
    }

    public func small(_ ask: SmallPicturesAsk) async -> Data? {
        let ids = ask.ids.compactMap { ItemID($0) }
        guard ids.count == ask.ids.count else { return nil }
        return await smallPictures?.answer(ids, side: ask.side)
    }
}

/// The copies a library that could not be opened can go back to: the app's own, or one of the
/// person's that they chose. Offered only when the open failed with `integrityCheckFailed` (the check
/// failed, or the database cannot be read); each copy passes `PRAGMA quick_check` before it is offered
/// and again before it is used.
public struct LibraryCopies: Sendable {
    let library: AppLibrary

    public init(library: AppLibrary) { self.library = library }

    /// Where the damaged one is: the one that was chosen, or the app's own. Never one for the other: the
    /// page that asks tells of one of them, and both can be damaged.
    private func damaged(chosen: Bool) async -> (url: URL, isLookedAt: Bool)? {
        if chosen { return library.damagedChoice }
        guard await openFailedDamaged(), let url = library.lastPlace else { return nil }
        return (url, false)
    }

    /// Whether the open failed because the database is damaged.
    func openFailedDamaged() async -> Bool {
        do {
            _ = try await library.library()
            return false
        } catch StoreError.integrityCheckFailed {
            return true
        } catch {
            return false
        }
    }

    /// The copies that pass the check, newest first; none unless the database is damaged. `chosen`: of
    /// the library that a person chose last, and not of the app's own.
    public func offered(chosen: Bool = false) async -> [Snapshot] {
        guard let of = await damaged(chosen: chosen) else { return [] }
        return await offered(at: of.url, isLookedAt: of.isLookedAt)
    }

    /// `isLookedAt`: the library was looked through before it was opened, and so is each copy, since what
    /// takes the database's place is written to.
    private func offered(at url: URL, isLookedAt: Bool) async -> [Snapshot] {
        await Task.detached(priority: .userInitiated) {
            let all = (try? LibraryStore.snapshots(libraryAt: url)) ?? []
            return all.filter {
                LibraryStore.snapshotPassesCheck($0)
                    && (!isLookedAt || LibraryStore.holdsOnlyOurs($0))
            }
        }.value
    }

    /// Puts the offered copy taken at `date` (to the second) in place of the damaged database,
    /// keeping that first as a `prerestore` copy, and opens the library once to prove it opens. One that
    /// was chosen is the library from then on. True when Squurl has to start again to open it.
    public func open(date: Date, chosen: Bool = false) async throws -> Bool {
        // Settled once: a copy goes back into the library it is of, whatever opens meanwhile.
        guard let (url, isLookedAt) = await damaged(chosen: chosen),
            let copy = await offered(at: url, isLookedAt: isLookedAt).first(where: {
                abs($0.date.timeIntervalSince(date)) < 1
            })
        else { throw StoreError.notFound("no copy from that date passes the check") }
        try await Task.detached(priority: .userInitiated) {
            try LibraryStore.restore(libraryAt: url, from: copy)
            // One that was chosen is opened by the seat, as whatever is chosen.
            guard !chosen else { return }
            let store = try LibraryStore.open(at: url, options: .init(dailySnapshot: false))
            try await store.close()
        }.value
        guard chosen else { return true }
        try await library.openMendedChoice()
        return false
    }
}

/// `LibraryHost.open(at:)` found nothing at the library's place and could not make a library
/// there; `underlying` is what the create threw.
struct LibraryNotCreated: Error, CustomStringConvertible {
    let underlying: any Error
    var description: String { "the library could not be made: \(underlying)" }
}

/// Why the library did not open, as a person reads it: one reason and one sentence each. No
/// case name and no path: the developer's detail goes to the log only (`LibraryHost.open`).
public struct LibraryOpenFailure: Sendable, Equatable {
    public enum Reason: String, Sendable {
        case locked, newer, damaged, other
        case linkedFolder = "linked-folder"
        case notALibrary = "not-a-library"
        case notOurs = "not-ours"
        case notAllowed = "not-allowed"
        case notCreated = "not-created"
        case diskFull = "disk-full"
        case readOnly = "read-only"
    }

    public let reason: Reason
    /// Only for `linkedFolder`: the package's own folder (`snapshots`, `originals` or `derived`), or what
    /// else in it is a link, by its path inside the library, fit to be shown.
    public let folder: String?
    /// With `notCreated`: for want of room on the disk.
    private let hadNoRoom: Bool
    /// The library is on a disk other than the Mac's own, which macOS asks the person about.
    private let onOtherDisk: Bool
    /// What the library is called, when a person opens it themselves: another one can be open, or
    /// missing, and that is the one they would take "your library" for.
    private let name: String?

    static let packageFolders: Set<String> = ["snapshots", "originals", "derived"]

    public init(_ error: any Error, onOtherDisk: Bool = false, of name: String? = nil) {
        self.onOtherDisk = onOtherDisk
        self.name = name
        (reason, folder) = Self.sort(error)
        let underlying = (error as? LibraryNotCreated)?.underlying
        hadNoRoom = underlying as? StoreError == .diskFull
    }

    static func sort(_ error: any Error) -> (Reason, String?) {
        if error is LibraryNotCreated { return (.notCreated, nil) }
        guard let storeError = error as? StoreError else {
            return (refused(error as NSError) ? .notAllowed : .other, nil)
        }
        switch storeError {
        case .libraryLocked: return (.locked, nil)
        case .newerFormat: return (.newer, nil)
        case .integrityCheckFailed: return (.damaged, nil)
        case .notALibrary: return (.notALibrary, nil)
        case .notOurs: return (.notOurs, nil)
        case .diskFull: return (.diskFull, nil)
        case .diskReadOnly: return (.readOnly, nil)
        case .folderNotUsable: return (.notAllowed, nil)
        // A file where a folder inside the library should be; otherwise where the library is.
        case .folderIsAFile(let name):
            return (packageFolders.contains(name) ? .damaged : .notALibrary, nil)
        case .unsafeFolder(let name) where packageFolders.contains(name):
            return (.linkedFolder, name)
        case .leadsOut(let path): return (.linkedFolder, shown(path))
        default: return (.other, nil)
        }
    }

    /// A path that somebody else has written, inside a sentence: nothing in it breaks the line or turns
    /// it around, and a long one keeps where it begins and how it ends.
    static func shown(_ path: String) -> String {
        let clean = inOneLine(path)
        let short = clean.count > 90 ? clean.prefix(30) + "…" + clean.suffix(59) : clean[...]
        return "\u{2068}\(short)\u{2069}"
    }

    /// The same for a name, which is known by how it begins.
    static func shown(_ name: String, atMost most: Int) -> String {
        let clean = inOneLine(name)
        let short = clean.count > most ? clean.prefix(most - 1) + "…" : clean[...]
        return "\u{2068}\(short)\u{2069}"
    }

    private static func inOneLine(_ text: String) -> String {
        // The breaks first: they are among what is invisible, and the words would grow together.
        text.components(separatedBy: .newlines).map(InvisibleText.removeInvisible)
            .filter { !$0.isEmpty }.joined(separator: " ")
    }

    /// The codes macOS and SQLite give for "you may not": POSIX `EACCES` and `EPERM` (on the
    /// error or its underlying error), Cocoa 257 and 513, and SQLite's PERM, READONLY and AUTH.
    static func refused(_ error: NSError) -> Bool {
        let refusals: [String: Set<Int>] = [
            NSPOSIXErrorDomain: [Int(EACCES), Int(EPERM)],
            NSCocoaErrorDomain: [NSFileReadNoPermissionError, NSFileWriteNoPermissionError],
        ]
        func matches(_ error: NSError) -> Bool {
            if error.domain == "GRDB.DatabaseError" {
                // The extended result code; its low byte is the primary one.
                return [3, 8, 23].contains(error.code & 0xFF)
            }
            return refusals[error.domain]?.contains(error.code) == true
        }
        if matches(error) { return true }
        guard let underlying = error.userInfo[NSUnderlyingErrorKey] as? NSError else {
            return false
        }
        return matches(underlying)
    }

    /// What the failure screen, and every other place that prints the failure, says.
    public var sentence: String {
        let one = name.map { "\u{201C}\(Self.shown($0, atMost: 40))\u{201D}" }
        let yours = one ?? "your library"
        return switch reason {
        case .locked:
            "\(one ?? "Your library") is open in another copy of Squurl or in another tool. Close it there, then try again."
        case .newer:
            "\(one ?? "This library") was last opened by a newer version of Squurl. Update Squurl to open it. Nothing in it was changed."
        case .damaged:
            "Part of \(yours) is damaged, so Squurl keeps it closed. Your files are still in its folder."
        case .linkedFolder where !Self.packageFolders.contains(folder ?? ""):
            "\u{201C}\(folder ?? "")\u{201D} in \(one ?? "this library") is a link to another place, so \(one == nil ? "the library stays" : "Squurl keeps it") closed. Put the real file or folder there, then try again."
        case .linkedFolder:
            "The \u{201C}\(folder ?? "")\u{201D} folder in \(yours) is a link to another place. Put a real folder there, then try again."
        case .notALibrary:
            "There is a folder where \(yours) should be, but Squurl cannot read it as a library."
        case .notOurs:
            "\(one ?? "This library") holds something Squurl did not make, so Squurl did not open it. Nothing in it was changed."
        case .notAllowed where onOtherDisk:
            "macOS does not let Squurl use the disk \(yours) is on. Allow it in System Settings › Privacy & Security › Files and Folders, then try again."
        case .notAllowed:
            "Squurl is not allowed to use the folder that holds \(yours). Check the folder\u{2019}s permissions in Finder, then try again."
        case .diskFull where one != nil:
            "The disk \(yours) is on is full. Make some room on it, then try again. Nothing in \(yours) was deleted."
        case .diskFull:
            "The disk your library is on is full. Make some room on it, then try again. Your items are still in the library\u{2019}s folder."
        // With another one open there is nothing to choose the copy with.
        case .readOnly where one != nil:
            "\(yours) is on a disk that can only be read, and Squurl has to write to it. Copy it to this Mac to use it."
        case .readOnly:
            "This library is on a disk that can only be read, and Squurl has to write to it. Copy the library to this Mac, then choose the copy."
        case .notCreated where hadNoRoom:
            "Squurl could not make a library, since the disk is full. Make some room on it, then try again."
        case .notCreated:
            "Squurl could not make a library in your Pictures folder."
        case .other where one != nil:
            "\(yours) could not be opened. Your items are still in its folder. Try again, or look at the folder in Finder."
        case .other:
            "Your items are still in the library’s folder. Try again, or look at the folder in Finder."
        }
    }
}
