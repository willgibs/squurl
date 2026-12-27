import Foundation
import GRDB
import SQLite3
import SquurlModels
import Synchronization

/// One open library: its package on disk and its database. This facade is the only writer, and
/// every mutation goes through `write(_:_:_:)`, which records change-feed rows, stamps `rev` and
/// stores the activity with its inverse in the same transaction.
///
/// Later lanes (thumbnails, palettes, OCR, embeddings, the command bus) add methods in their
/// own extensions; existing signatures do not need to change for them.
public final class LibraryStore: Sendable {
    /// Whose a library is that a person chose. What could do something in it keeps it closed either
    /// way; what is only broken is mended in their own.
    public enum FirstLook: Sendable {
        /// One of theirs, in another place than it was. Somebody else may have had it meanwhile.
        case own
        case stranger
    }

    /// Options for opening a library.
    public struct OpenOptions: Sendable {
        /// Whether the core looks for a due daily snapshot as soon as it starts (opening never
        /// takes one). Without it the first look comes an hour later, which suits a library just
        /// made: a copy of nothing would put the first real one off for a day.
        public var dailySnapshot: Bool
        /// Set when a person chose the library and it is not simply the one of last time. It is looked
        /// at before anything is written into it (`checkIsOurs`), and refused with `notOurs` when it
        /// holds what Squurl did not make.
        public var firstLook: FirstLook?
        /// Whether the day's look through the whole database may wait until the library is open, unless
        /// it is done in a moment. Who asks for that calls `lookThrough` then, and closes the library
        /// when it is damaged.
        public var looksAfter: Bool
        /// That moment.
        package var looksFirstFor = Duration.milliseconds(250)
        /// The time source. Tests pass a fixed clock.
        public var clock: @Sendable () -> Date
        /// Test hook: migrations appended after the shipped ones.
        var extraMigrations: [(String, @Sendable (Database) throws -> Void)] = []
        /// Run on each connection to the database as it opens: tests and `squurl-bench` count what
        /// SQLite does there.
        package var prepare: (@Sendable (Database) throws -> Void)?
        /// Test hook: run at each step of making a library.
        var atCreateStep: (@Sendable (CreateStep) -> Void)?
        /// Test hook: how long the order of a list is kept for its next page.
        var orderTime = KeptOrders.time

        /// The places in making a library where a test looks or meddles.
        enum CreateStep: Sendable {
            /// The folders and `library.json` are there, and nothing has the lock yet.
            case begun
            /// It cannot be opened, and what was begun is about to go.
            case removing
            /// It has gone.
            case removed
        }

        public init(
            dailySnapshot: Bool = true, looksAfter: Bool = false,
            clock: @escaping @Sendable () -> Date = { Date() }
        ) {
            self.dailySnapshot = dailySnapshot
            self.looksAfter = looksAfter
            self.clock = clock
        }
    }

    public let package: LibraryPackage
    public let manifest: LibraryManifest
    /// Things to tell the user that did not stop the library opening.
    public let warnings: [LibraryWarning]
    /// The client id the app's own interface writes as.
    public let appClientID: ClientID

    let pool: DatabasePool
    /// What the pass at open did, kept until the host reads it once.
    let openingExpiry = Mutex<ExpiryOutcome?>(nil)
    /// When the library was seen open, for `countsDays`.
    let seenOpen: Mutex<Sightings>
    /// Test seam: run by a put-back between its read of the row and its rename. Internal only.
    let putBackWillRename = Mutex<(@Sendable () async -> Void)?>(nil)
    /// Test seam: run at each step of an add, where a test ends the process.
    let atAddStep = Mutex<(@Sendable (AddStep) -> Void)?>(nil)
    func addStep(_ step: AddStep) { atAddStep.withLock { $0 }?(step) }
    /// The files adds were bringing in when Squurl last ended, until they are looked at.
    let unfinishedAdds: Mutex<[IncomingNote]>
    /// The orders whose pages are being asked for (`orderedPage`).
    let keptOrders: KeptOrders
    let clock: @Sendable () -> Date
    let lock: LibraryLock
    /// Some file systems give an open file another number than its path has: there nothing is said of
    /// `isInPlace`.
    private let tellsItsPlace: Bool
    /// When the last write was committed, so the periodic daily snapshot can wait out a burst.
    let lastWrite: LastWrite
    let filesGone = Mutex<[@Sendable ([ItemID]) -> Void]>([])
    /// `OpenOptions.dailySnapshot`, for the core.
    public let dailySnapshotAtStart: Bool
    /// The snapshots being taken and checked.
    let copies = CopyWork()
    /// What the check said of each snapshot it did not find broken, by path.
    let verdicts = Mutex<[String: Snapshots.Verdict]>([:])
    /// How the daily copies are doing.
    let backup: Mutex<BackupRecord>
    /// Test seam: which files iCloud has taken off the Mac, by path.
    let givenAway = Mutex<(@Sendable (String) -> Bool)?>(nil)
    /// Test seam: the room on the library's volume.
    let givenRoom = Mutex<Room?>(nil)
    /// What each write did to the boards, kept until the core has announced it.
    let boardNews = BoardNews()
    /// How much each agent may still change on boards.
    let boardAllowance = BoardAllowance()
    /// The look through the whole database this open owes, if it did not look before opening.
    let look: OwedLook
    /// Whether this open ran `PRAGMA quick_check` (at most daily, or after an unclean close).
    let ranIntegrityCheck: Bool
    /// The search indexes that this open, or the look after it, found to disagree with the library,
    /// and made again from it.
    public var searchIndexesMadeAgain: [String] { look.madeAgain }

    /// How often `quick_check` runs on open, in milliseconds.
    static let integrityCheckInterval: Int64 = 24 * 3600 * 1000

    private init(
        package: LibraryPackage, manifest: LibraryManifest, pool: DatabasePool,
        appClientID: ClientID, options: OpenOptions, lock: LibraryLock, ranIntegrityCheck: Bool,
        look: OwedLook, unfinishedAdds: [IncomingNote], backup: BackupRecord, seenOpen: Int64?
    ) {
        self.look = look
        self.seenOpen = Mutex(Sightings(seenOpen))
        self.unfinishedAdds = Mutex(unfinishedAdds)
        self.backup = Mutex(backup)
        self.lock = lock
        tellsItsPlace = lock.isHeld(at: package.lockURL.path)
        self.ranIntegrityCheck = ranIntegrityCheck
        self.package = package
        self.manifest = manifest
        self.warnings = package.warnings()
        self.pool = pool
        self.appClientID = appClientID
        self.keptOrders = KeptOrders(time: options.orderTime)
        self.clock = options.clock
        self.lastWrite = LastWrite(clock: options.clock)
        self.dailySnapshotAtStart = options.dailySnapshot
    }

    // MARK: Create and open

    /// Creates a new library package at `url` (which should end in `.squurllibrary`) and opens it.
    /// When it cannot (a full disk), nothing of it stays: what was begun is no library, and would
    /// keep the next try from making one.
    public static func create(
        at url: URL, name: String, options: OpenOptions = OpenOptions(dailySnapshot: false)
    ) throws -> LibraryStore {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { throw StoreError.invalid("library name is empty") }
        let package = LibraryPackage(root: url)
        _ = try package.create(name: trimmed, now: options.clock())
        options.atCreateStep?(.begun)
        return try open(at: url, options: options, creating: true)
    }

    /// Removes a library that was begun just now and cannot be opened. Only ever while nobody else
    /// can have it open: with the lock held, or before there is a database.
    private static func removeBegun(_ package: LibraryPackage, _ options: OpenOptions) {
        options.atCreateStep?(.removing)
        try? FileManager.default.removeItem(at: package.root)
        options.atCreateStep?(.removed)
    }

    /// The id of the library at `url`, without opening it; nil when none can be read there.
    public static func id(ofLibraryAt url: URL) -> LibraryID? {
        try? LibraryPackage(root: url).readManifest().id
    }

    /// Whether nothing is in the closed library at `url`: no item, collection, board or search that was
    /// kept, in the Trash either. Read from the file as it was left, so that nothing can come in after the answer. No
    /// also when it cannot be told.
    public static func isEmpty(closedLibraryAt url: URL) -> Bool {
        let database = LibraryPackage(root: url).databaseURL
        var configuration = Configuration()
        configuration.readonly = true
        configuration.busyMode = .timeout(5)
        configuration.label = "squurl.empty"
        configuration.registerSearchWords()
        // macOS leaves the `-wal` where it is at a close, and what it holds counts. Without one the
        // file is read as immutable, as `refuseNewerDatabase` does.
        let hasWAL = FileManager.default.fileExists(atPath: database.path + "-wal")
        let isEmpty = try? DatabaseQueue(
            path: hasWAL ? database.path : database.absoluteString + "?immutable=1",
            configuration: configuration
        ).read(hasNothing)
        return isEmpty == true
    }

    /// The same of this one, which is open.
    public func isEmpty() async throws -> Bool { try await pool.read(Self.hasNothing) }

    private static func hasNothing(_ db: Database) throws -> Bool {
        try ["items", "collections", "boards", "searches"].allSatisfy { table in
            try Bool.fetchOne(db, sql: "SELECT EXISTS (SELECT 1 FROM \(table))") == false
        }
    }

    /// Whose the library at `url` is, by its manifest, with nothing opened or written. Throws what its
    /// opening would throw for that: it is no library, may not be read, or is of a newer Squurl.
    public static func manifest(at url: URL) throws -> LibraryManifest {
        let manifest = try LibraryPackage(root: url).readManifest()
        guard manifest.formatVersion <= Schema.formatVersion else {
            throw StoreError.newerFormat(
                found: manifest.formatVersion, supported: Schema.formatVersion)
        }
        return manifest
    }

    /// When something in the library at `url` was last changed, with nothing opened: as its last close
    /// noted it. Without that note, after a bad end or a close by an earlier Squurl, it is when the
    /// database was last written, which an opening does too. Nil when there is none, it may not be
    /// looked at, or neither can be true (`believable`).
    public static func lastChanged(libraryAt url: URL) -> Date? {
        let package = LibraryPackage(root: url)
        // Whoever made the library wrote that: a number of milliseconds, or anything else.
        let noted = (try? LibraryPackage.read(package.cleanCloseURL, maxBytes: 16))
            .flatMap { Int64(String(decoding: $0, as: UTF8.self)) }
        return believable(noted, now: Date())
            ?? believable(
                DatabaseFiles.lastWritten(package.databaseURL).map { $0 / 1_000_000 }, now: Date())
    }

    /// A time in milliseconds at which a library can have been changed: since there is Squurl, and not
    /// in days to come but for a clock that is a little ahead. Any other number is no date to show, and
    /// one beyond the calendar could not even be written as one.
    private static func believable(_ millis: Int64?, now: Date) -> Date? {
        let first: Int64 = 1_577_836_800_000  // 2020-01-01
        guard let millis, millis >= first, millis <= now.millis + 86_400_000 else { return nil }
        return Date(millis: millis)
    }

    /// The same of this one, which is open. Nil while nothing has ever been changed, too.
    public func lastChanged() async throws -> Date? {
        Self.believable(try await pool.read(Self.lastChange), now: clock())
    }

    private static func lastChange(_ db: Database) throws -> Int64? {
        try Int64.fetchOne(db, sql: "SELECT at FROM changes ORDER BY seq DESC LIMIT 1")
    }

    /// Whether what lies at `url` is, or was, a library: its manifest or its database is there.
    /// Folders alone are what is left of one, or what was written after it was moved. Yes also when
    /// that cannot be told: to open it says what stands in the way.
    public static func isLibrary(at url: URL) -> Bool {
        let package = LibraryPackage(root: url)
        return [package.manifestURL, package.databaseURL].contains {
            var info = stat()
            return stat($0.path, &info) == 0 || (errno != ENOENT && errno != ENOTDIR)
        }
    }

    /// Whether the open library still lies where it was opened. Not when its folder was moved, when
    /// another was put in its place, or when its disk went, even if that has come back since: what
    /// is open then is of the disk that went, and answers nothing any more.
    public var isInPlace: Bool { !tellsItsPlace || lock.isHeld(at: package.lockURL.path) }

    /// Where the manifest of the library at `url` lies.
    public static func manifest(ofLibraryAt url: URL) -> String {
        LibraryPackage(root: url).manifestURL.path(percentEncoded: false)
    }

    /// Opens an existing library: finishes a restore that was cut short, refuses a newer format,
    /// runs `quick_check` (at most once a day, or after an unclean close; `OpenOptions.looksAfter`
    /// puts the day's off until the library is open), snapshots before any pending migration, and
    /// migrates.
    public static func open(at url: URL, options: OpenOptions = OpenOptions()) throws
        -> LibraryStore
    {
        try open(at: url, options: options, creating: false)
    }

    private static func open(at url: URL, options: OpenOptions, creating: Bool) throws
        -> LibraryStore
    {
        let package = LibraryPackage(root: url)
        let manifest: LibraryManifest
        let lock: LibraryLock
        if options.firstLook != nil, !creating {
            try package.checkFolders()
            try package.checkNothingLeadsOut()
        }
        do {
            manifest = try Self.manifest(at: url)
            lock = try LibraryLock.acquire(package)
        } catch {
            // There is no database yet, without which nobody opens it. Whoever has the lock all the
            // same is looking at it just now.
            if creating, error as? StoreError != .libraryLocked { removeBegun(package, options) }
            throw error
        }
        do {
            return try open(package, manifest, options: options, creating: creating, lock: lock)
        } catch {
            // Before the lock is let go: from then on another Squurl may open what is there.
            if creating { removeBegun(package, options) }
            lock.release()
            throw error
        }
    }

    private static func open(
        _ package: LibraryPackage, _ manifest: LibraryManifest, options: OpenOptions,
        creating: Bool, lock: LibraryLock, mended: Soundness? = nil
    ) throws -> LibraryStore {
        // A library whose database went missing must not open as a new, empty one.
        guard
            creating
                || [package.databaseURL, package.restoredURL].contains(where: {
                    FileManager.default.fileExists(atPath: $0.path)
                })
        else {
            throw StoreError.integrityCheckFailed(["squurl.db is missing"])
        }
        // Before anything is written: a linked folder would take the writes (and the pruning).
        try package.checkFolders()
        let isLookedAt = options.firstLook != nil && !creating
        let looked = isLookedAt ? try checkIsOurs(package, options) : Soundness()
        if !creating { try finishRestore(package) }
        // Then, still before anything is written: a database a newer Squurl migrated is left as
        // it is. After the folders, since this reader leaves its marks in `squurl.db-shm`.
        if !creating { try refuseNewerDatabase(package, options: options) }
        try package.ensureFolders()
        // Held by the lock, so no other process is adding; this one skips its live copies.
        PartialFiles.sweep(originals: package.originalsURL)
        Snapshots.sweep(package)
        DatabaseFiles.remove(package.restoringURL)

        var configuration = Configuration()
        configuration.busyMode = .timeout(5)
        configuration.label = "squurl"
        configuration.registerSearchWords()
        if let prepare = options.prepare { configuration.prepareDatabase(prepare) }
        let pool: DatabasePool
        do {
            pool = try DatabasePool(path: package.databaseURL.path, configuration: configuration)
        } catch let error as DatabaseError {
            throw damaged(error) ?? error
        }
        // The marker exists only between a clean close and the next open; a crash leaves none.
        let closedCleanly = FileManager.default.fileExists(atPath: package.cleanCloseURL.path)
        try? FileManager.default.removeItem(at: package.cleanCloseURL)
        let now = options.clock()
        do {
            let migrator = Schema.migrator(extra: options.extraMigrations)
            let (lastCheck, canWait) = try pool.read { db in
                try checkMigrationsCanBeRead(db)
                return (try lastLook(db), try migrator.hasCompletedMigrations(db))
            }
            let checkDue =
                lastCheck.map {
                    // One from days to come was written while the clock was ahead, and says nothing.
                    $0 > now.millis || $0 <= now.millis - integrityCheckInterval
                } ?? true
            // Put off on an ordinary day alone. After a bad end damage is likeliest, and what is typed
            // before it is found would be lost. An earlier look can have found what only an opening
            // sees to, and a migration would write to every part of a damaged database.
            let isMarked = looksFirst(package)
            let mustCheck =
                !closedCleanly || isMarked || checkDue && (!options.looksAfter || !canWait)
            // The first look was one as well. On the connection that writes: SQLite leaves out what the
            // columns' rules say on one that only reads.
            var sound = isLookedAt ? looked : nil
            if !isLookedAt, mustCheck {
                sound = try pool.writeWithoutTransaction(check)
            } else if !isLookedAt, checkDue {
                sound = try pool.writeWithoutTransaction { db in
                    try quickly(options.looksFirstFor, db, check)
                }
            }
            // A glance refuses nothing. What it sees may be a part that can be made again, which the
            // whole look tells from the rest.
            if sound == nil, try !pool.unsafeRead(isWholeAtAGlance) {
                sound = try pool.writeWithoutTransaction(check)
            }
            let isChecked = sound != nil
            let found = sound ?? Soundness()
            let needsMending = try pool.unsafeRead { db in
                let migrates =
                    try !migrator.appliedIdentifiers(db).isEmpty
                    && !migrator.hasCompletedMigrations(db)
                // Squurl did not end as it should. It can have ended at a value it could not read, and
                // would again, each time it is started. A library that comes back from somewhere can
                // say that it was closed whatever it holds. A migration reads and moves whole tables,
                // and goes no further where a row names one that is not there. Nothing reads such a row
                // wrongly, but whoever misses the tag it was should hear of it now. And where a change
                // failed at an index, that may have the right id, and is not made again before that is
                // known.
                let mayBeMixed =
                    isLookedAt
                    ? options.firstLook == .own
                    : found.hasOddValues || !closedCleanly && !creating || migrates || isMarked
                return try mayBeMixed
                    && (!tablesOfMixedValues(db).isEmpty || !idsThatDiffer(db).isEmpty
                        || hasLostReferences(db))
                    || migrates && hasLostReferences(db)
            }
            if found.isUnreadable || needsMending {
                guard mended == nil else {
                    throw StoreError.integrityCheckFailed(["what was mended is not whole"])
                }
                try pool.close()
                try mendInACopy(package, found, now: now)
                return try open(
                    package, manifest, options: options, creating: creating, lock: lock,
                    mended: found)
            }
            let isShort = !found.searchIndexes.isEmpty || !found.missing.isEmpty
            if isLookedAt || isMarked || isShort {
                try pool.write { db in
                    try makeAgain(db, found.missing)
                    try makeAgain(db, searchIndexes: found.searchIndexes)
                    if isLookedAt || isMarked { try makeIndexesAgain(db) }
                }
            }
            if isMarked { try? FileManager.default.removeItem(at: package.damagedURL) }

            let (superseded, applied, complete) = try pool.read { db in
                (
                    try migrator.hasBeenSuperseded(db), try migrator.appliedIdentifiers(db),
                    try migrator.hasCompletedMigrations(db)
                )
            }
            // Refused before the open already, unless the read-only look could not be made.
            guard !superseded else {
                throw StoreError.newerFormat(
                    found: Schema.formatVersion + 1, supported: Schema.formatVersion)
            }
            if !complete {
                // Older ones are pruned with the next daily snapshot, not while a person waits.
                let before =
                    applied.isEmpty
                    ? nil : try Snapshots.take(package, reason: .premigration, now: options.clock())
                do { try migrator.migrate(pool) } catch {
                    // Each migration is written by itself, so those before the one that failed stay,
                    // and the Squurl from before the update would take the library for a newer one's.
                    if let before, (try? pool.read(migrator.appliedIdentifiers)) != applied {
                        try? pool.close()
                        putBack(before, package)
                    }
                    // There is no daily snapshot while the library does not open, and every try at
                    // opening it makes one more of these. Not before that one was used.
                    Snapshots.pruneSafety(package, .premigration, now: options.clock())
                    throw error
                }
            }

            let (appClientID, look) = try pool.write { db -> (ClientID, OwedLook) in
                try forgetDeathsOfSquurl(db)
                if try String.fetchOne(
                    db, sql: "SELECT value FROM settings WHERE key = 'feed.epoch'") == nil
                {
                    try renewFeedEpoch(db)
                }
                var look = OwedLook(.passed, madeAgain: (mended ?? found).searchIndexes)
                if isChecked {
                    try noteLookPassed(db, now: now)
                } else if checkDue {
                    look = OwedLook(.owed, last: lastCheck.map { Date(millis: $0) })
                }
                return (try bootstrapAppClient(db, now: options.clock()), look)
            }
            // Before anything can be added: what is noted now is of an earlier run.
            let (unfinished, failing) = try pool.read { db in
                (try incomingNotes(db), BackupRecord.Failure.remembered(db))
            }
            let copied = try? Snapshots.newestDaily(in: package, now: now)
            removeOpeningNotes(package)
            let store = LibraryStore(
                package: package, manifest: manifest, pool: pool, appClientID: appClientID,
                options: options, lock: lock, ranIntegrityCheck: isChecked, look: look,
                unfinishedAdds: unfinished,
                backup: BackupRecord(lastAt: copied, remembered: failing), seenOpen: lastCheck)
            // The thirty-day rules, and files a deletion could not remove last time. With a look owed
            // they wait for it.
            if store.isLookedThrough {
                let opening = try? store.expireIfDaysCount()
                store.openingExpiry.withLock { $0 = opening }
            }
            // From here on, every committed write is noted (the open's own are not).
            pool.writeWithoutTransaction { db in store.lastWrite.start(db) }
            return store
        } catch {
            var told = error
            if let error = error as? DatabaseError {
                if let damaged = damaged(error) {
                    told = damaged
                } else if error.resultCode == .SQLITE_ERROR {
                    // A name in the schema that a fault changed is an unknown one to SQLite, and no more.
                    do {
                        try pool.read { db in
                            try checkHoldsOnlyOurs(db, extraMigrations: options.extraMigrations)
                        }
                    } catch StoreError.notOurs(let what) {
                        told = StoreError.integrityCheckFailed(["\(what) is not as it was made"])
                    } catch {}
                }
            }
            if !creating, case StoreError.integrityCheckFailed = told {
                noteDamage(package, try? pool.read { db in try sinceCopies(db, package) })
            }
            try? pool.close()
            throw told
        }
    }

    /// Lets a copy that was just taken be the database again. Best effort: without it the library is
    /// whole too, and goes on from there at the next try.
    private static func putBack(_ copy: Snapshot, _ package: LibraryPackage) {
        let staging = package.restoringURL
        DatabaseFiles.remove(staging)
        defer { DatabaseFiles.remove(staging) }
        do {
            try DatabaseFiles.copy(copy.url, to: staging)
            try putInPlace(staging, package)
        } catch {}
    }

    /// Refuses a database that holds a migration this build does not know (a newer Squurl wrote
    /// it), looking through a read-only connection, so nothing in the package changes.
    private static func refuseNewerDatabase(_ package: LibraryPackage, options: OpenOptions)
        throws
    {
        var configuration = Configuration()
        configuration.readonly = true
        configuration.busyMode = .timeout(5)
        configuration.label = "squurl.ledger"
        configuration.registerSearchWords()
        // A read-only connection still writes SQLite's `-shm` beside the database (and makes it
        // when it is missing). With no `-wal` there is nothing but the database file to read, so
        // it is read as immutable (a URI filename; Apple's SQLite takes them), which touches
        // neither. The lock this open holds keeps every other writer out meanwhile.
        let wal = package.databaseURL.path + "-wal"
        let hasWAL = FileManager.default.fileExists(atPath: wal)
        let path =
            hasWAL ? package.databaseURL.path : package.databaseURL.absoluteString + "?immutable=1"
        let superseded: Bool
        do {
            let queue = try DatabaseQueue(path: path, configuration: configuration)
            defer { try? queue.close() }
            let migrator = Schema.migrator(extra: options.extraMigrations)
            superseded = try queue.read { db in
                try checkMigrationsCanBeRead(db)
                return try migrator.hasBeenSuperseded(db)
            }
        } catch let error as DatabaseError where hasWAL && error.resultCode == .SQLITE_CANTOPEN {
            // A `-shm` that cannot be opened or made: left to the check after the open.
            return
        } catch let error as DatabaseError {
            throw damaged(error) ?? error
        }
        guard !superseded else {
            throw StoreError.newerFormat(
                found: Schema.formatVersion + 1, supported: Schema.formatVersion)
        }
    }

    /// A damaged database is reported as an integrity failure, so the app offers a restore.
    static func damaged(_ error: DatabaseError) -> StoreError? {
        guard error.resultCode == .SQLITE_NOTADB || error.resultCode == .SQLITE_CORRUPT else {
            return nil
        }
        return .integrityCheckFailed([error.message ?? "database is damaged"])
    }

    /// What the pass at open did, once: the host reads it to say what the store cannot.
    public func takeOpeningExpiry() -> ExpiryOutcome? {
        openingExpiry.withLock { outcome in
            defer { outcome = nil }
            return outcome
        }
    }

    /// Closes the database and releases the library. The store cannot be used afterwards. A
    /// snapshot being taken is cut short, leaving nothing. `squurl.db` alone is the whole library
    /// then (`foldLog`).
    ///
    /// It holds its thread until every read has ended, and an async read ends on a thread of
    /// Swift's cooperative pool, which has one per core. From a task, use the async `close()`: this
    /// one would hold such a thread, and on a Mac with few cores the read it waits for might never
    /// get one, so the close (and the quit it belongs to) would never end.
    @available(*, noasync, message: "From a task, use `try await close()`.")
    public func close() throws {
        copies.close()
        let changed = Self.believable(
            (try? pool.read(Self.lastChange)).flatMap(\.self), now: clock())
        foldLog()
        try pool.close()
        // Lets the next open skip `quick_check` if one ran in the last day. Not in a library that has
        // come to this place since, which was not the one closed: its disk may have been pulled.
        if isInPlace {
            // With when it was last changed, for whoever asks before it is opened again.
            let note = changed.map { Data(String($0.millis).utf8) }
            FileManager.default.createFile(atPath: package.cleanCloseURL.path, contents: note)
        }
        lock.release()
    }

    /// How long a close writes the log back at most: a log of 500 MB takes about that long.
    static let foldsLogAtMost = 1.0

    /// Moves what SQLite's log holds into the database, for whoever copies `squurl.db` by hand and
    /// knows nothing of a log. SQLite does that by itself when the last connection that closes can
    /// write, and the last ones of a pool only read. What cannot be done, or not in time, stays in
    /// the log, where the next open finds it as after a crash.
    func foldLog(atMost limit: TimeInterval = foldsLogAtMost) {
        // Once no read is in flight: one that is keeps the log in use.
        try? pool.barrierWriteWithoutTransaction { db in
            guard let connection = db.sqliteConnection else { return }
            // Another program can be reading the database, and is not waited for.
            sqlite3_busy_timeout(connection, 200)
            let isOver = Mutex(false)
            nonisolated(unsafe) let writing = connection
            DispatchQueue.global(qos: .userInitiated).asyncAfter(deadline: .now() + limit) {
                isOver.withLock { over in if !over { sqlite3_interrupt(writing) } }
            }
            defer { isOver.withLock { $0 = true } }
            try db.checkpoint(.truncate)
        }
    }

    /// Closes the database and releases the library, waiting for reads in flight on a thread of
    /// its own (see the other `close()`). The store cannot be used afterwards.
    public func close() async throws {
        try await withCheckedThrowingContinuation { (done: CheckedContinuation<Void, any Error>) in
            DispatchQueue.global(qos: .userInitiated).async {
                done.resume(with: Result { try self.close() })
            }
        }
    }

    /// The app's own client row is seeded with rev 0: it predates the change feed and must not
    /// be undoable.
    private static func bootstrapAppClient(_ db: Database, now: Date) throws -> ClientID {
        if let raw = try String.fetchOne(
            db, sql: "SELECT value FROM settings WHERE key = 'app.client_id'"),
            let id = ClientID(raw)
        {
            return id
        }
        let id = ClientID.generate(at: now)
        try db.execute(
            sql: """
                INSERT INTO clients (id, name, kind, scopes, created_at, rev)
                VALUES (?, 'Squurl', 'app', '["*"]', ?, 0)
                """,
            arguments: [id.rawValue, now.millis])
        try db.execute(
            sql: "INSERT INTO settings (key, value, rev) VALUES ('app.client_id', ?, 0)",
            arguments: [id.rawValue])
        return id
    }

    // MARK: Write path

    /// Calls `handler` after every commit that changed something, whoever wrote it, for as long as
    /// the library is open. On the writer's own queue, so it must be quick and ask the store
    /// nothing.
    public func onWrite(_ handler: @escaping @Sendable () -> Void) { lastWrite.tell(handler) }

    /// Calls `handler` with the items whose own files were removed for good, each time that happens, for
    /// whoever keeps something made of them. Quick, and asking the store nothing.
    public func onFilesGone(_ handler: @escaping @Sendable ([ItemID]) -> Void) {
        filesGone.withLock { $0.append(handler) }
    }

    /// Runs one mutation in a transaction and records its activity. A mutation that changes no
    /// rows records nothing.
    func write<T: Sendable>(
        _ kind: String, _ context: MutationContext?,
        _ body: @escaping @Sendable (inout WriteTx) throws -> T
    ) async throws -> T {
        let context = context ?? MutationContext(client: appClientID)
        let now = clock()
        do {
            return try await pool.write { [self] db in
                var tx = WriteTx(
                    db: db, activityID: .generate(at: now), client: context.client,
                    now: now.millis)
                let result = try body(&tx)
                try record(db, &tx, kind: kind, context: context)
                return result
            }
        } catch let error as DatabaseError {
            throw Self.translate(error)
        }
    }

    /// What a deletion forever deleted, and how many.
    enum DeletedForever {
        case items(Int)
        case boards(Int)
    }

    /// Ends a write: settles the boards it changed, stores its activity, and leaves what became of
    /// each board for the core to announce. A write that changed nothing records nothing.
    func record(
        _ db: Database, _ tx: inout WriteTx, kind: String, context: MutationContext,
        undoes: ActivityID? = nil, deletedForever: DeletedForever? = nil,
        cannotUndo: String? = nil
    ) throws {
        guard !tx.isEmpty else { return }
        try tx.settleBoards()
        // A batch belongs to the client that wrote in it first. Joining another client's batch
        // would let a client mix its work into someone else's undo (and block theirs).
        if try Bool.fetchOne(
            db,
            sql: "SELECT EXISTS (SELECT 1 FROM activity WHERE batch_id = ? AND client_id != ?)",
            arguments: [context.batch.rawValue, context.client.rawValue]) == true
        {
            throw StoreError.batchOfAnotherClient(context.batch.rawValue)
        }
        let encoder = JSONEncoder()
        encoder.outputFormatting = .sortedKeys
        // A deletion forever keeps no journal: it cannot be undone, and the rows it removed
        // (titles, addresses, file names) must not outlive them. Its sentence holds a count only.
        let cannotUndo = deletedForever == nil ? cannotUndo : "deleted_forever"
        let (forward, inverse) =
            cannotUndo == nil
            ? (
                try encoder.encode(tx.forward.packed(expecting: false)),
                try encoder.encode(tx.inverse.packed(expecting: true))
            ) : (Data("[]".utf8), Data("[]".utf8))
        // Who wrote it and what it touched, as they were now (contract 0.10.0).
        let writer = try Self.writer(db, context)
        try countOnBoards(db, tx, keeps: forward.count + inverse.count, by: writer.kind)
        var deleted: (items: Int?, boards: Int?) = (nil, nil)
        switch deletedForever {
        case .items(let count): deleted.items = count
        case .boards(let count): deleted.boards = count
        case nil: break
        }
        try db.execute(
            sql: """
                INSERT INTO activity
                    (id, batch_id, client_id, kind, summary, at, forward, inverse, undoes, rev,
                     deleted, deleted_boards, cannot_undo, client_kind, client_name, touched)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
            arguments: [
                tx.activityID.rawValue, context.batch.rawValue, context.client.rawValue, kind,
                context.summary ?? tx.summary, tx.now, String(decoding: forward, as: UTF8.self),
                String(decoding: inverse, as: UTF8.self), undoes?.rawValue, tx.lastSeq,
                deleted.items, deleted.boards, cannotUndo,
                writer.kind, writer.name,
                try Self.encodeTouched(Self.touched(tx.forward, boards: tx.boards.ids)),
            ])
        try leaveBoardNews(db, &tx)
    }

    /// Ends a further part of a deletion: what it did is added to the activity `record` stored for
    /// the first one, which then says of all of them together that `deleted` items went.
    func recordMore(
        _ db: Database, _ tx: inout WriteTx, context: MutationContext, deleted: Int
    ) throws {
        try tx.settleBoards()
        var touched = Self.touched(tx.forward, boards: tx.boards.ids)
        let before = try String.fetchOne(
            db, sql: "SELECT touched FROM activity WHERE id = ?",
            arguments: [tx.activityID.rawValue])
        if let before = Self.decodeTouched(before) { touched = Self.touched(before, and: touched) }
        try db.execute(
            sql: "UPDATE activity SET deleted = ?, summary = ?, touched = ?, rev = ? WHERE id = ?",
            arguments: [
                deleted, context.summary ?? tx.summary, try Self.encodeTouched(touched),
                tx.lastSeq, tx.activityID.rawValue,
            ])
        try leaveBoardNews(db, &tx)
    }

    /// What became of each board a write changed, for the core to announce.
    private func leaveBoardNews(_ db: Database, _ tx: inout WriteTx) throws {
        guard !tx.boards.all.isEmpty else { return }
        // Read here, so that what is announced is this change and not a later one.
        tx.boardChanges = try tx.boards.all.map {
            try Self.boardChange(db, $0, whole: tx.answersWithBoards)
        }
        let activity = tx.activityID
        boardNews.add(activity, tx.boardChanges.map(\.announced), at: tx.lastSeq)
        db.afterNextTransaction(
            onCommit: { [boardNews] _ in boardNews.confirm(activity) },
            onRollback: { [boardNews] _ in boardNews.forgetLast(activity) })
    }

    static func translate(_ error: DatabaseError) -> Error {
        if let message = error.message, message.contains("collections nest one level only") {
            return StoreError.nestingTooDeep
        }
        return error
    }

    // MARK: Clients

    /// Records a client (a paired agent, the extension, the CLI) under the id its host gave
    /// it, or updates the name, kind and scopes of the row with that id. Pairing and ids belong
    /// to the host's registry; this only keeps the row writes are attributed to. It is a system
    /// write: not in the change feed, the activity log or undo (like the app's own row).
    public func registerClient(id: ClientID, name: String, kind: ClientKind, scopes: [String])
        async throws
    {
        let scopesJSON = String(decoding: try JSONEncoder().encode(scopes), as: UTF8.self)
        let now = clock().millis
        try await systemWrite { db in
            try db.execute(
                sql: """
                    INSERT INTO clients (id, name, kind, scopes, created_at, last_seen_at, rev)
                    VALUES (?, ?, ?, ?, ?, ?, 0)
                    ON CONFLICT(id) DO UPDATE SET
                        name = excluded.name, kind = excluded.kind, scopes = excluded.scopes,
                        last_seen_at = excluded.last_seen_at
                    """,
                arguments: [id.rawValue, name, kind.rawValue, scopesJSON, now, now])
        }
    }
}

/// Notes when a transaction that changed something was committed, and tells who asked to hear of it.
/// A commit alone says nothing: a look for a job that finds none commits an empty transaction.
final class LastWrite: TransactionObserver, Sendable {
    private struct State {
        var at: Date?
        /// The writer's count of changed rows (SQLite's own) when a transaction last ended. Its
        /// change events would not do: they leave out the tables without row ids, and some
        /// writes of ingest and analysis touch no other.
        var changes = 0
    }

    private let state = Mutex(State())
    private let handlers = Mutex<[@Sendable () -> Void]>([])
    private let clock: @Sendable () -> Date

    init(clock: @escaping @Sendable () -> Date) { self.clock = clock }

    var at: Date? { state.withLock { $0.at } }

    func tell(_ handler: @escaping @Sendable () -> Void) {
        handlers.withLock { $0.append(handler) }
    }

    /// Notes what `db`, the writer, commits from now on.
    func start(_ db: Database) {
        state.withLock { $0.changes = db.totalChangesCount }
        db.add(transactionObserver: self, extent: .observerLifetime)
    }

    func observes(eventsOfKind eventKind: DatabaseEventKind) -> Bool { false }
    func databaseDidChange(with event: DatabaseEvent) {}
    func databaseDidCommit(_ db: Database) {
        let now = clock()
        let changes = db.totalChangesCount
        let wrote = state.withLock { state in
            guard state.changes != changes else { return false }
            state = State(at: now, changes: changes)
            return true
        }
        if wrote { for handler in handlers.withLock({ $0 }) { handler() } }
    }
    func databaseDidRollback(_ db: Database) {
        let changes = db.totalChangesCount
        state.withLock { $0.changes = changes }
    }
}
