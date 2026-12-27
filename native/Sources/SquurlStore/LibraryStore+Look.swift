import Foundation
import GRDB
import SQLite3
import SquurlModels
import Synchronization

// The look through the whole database (`LibraryStore.check`) that a library owes once a day. It reads
// every page, which takes seconds in a large library, so an app opens first and looks then. A few
// things that tell most are looked at before (`isWholeAtAGlance`). After a run that did not end as it
// should the look comes before the opening, however long it takes.

/// What the look through an open library's database has come to.
public enum LookOutcome: Hashable, Sendable {
    /// The database is whole, or no look was owed. A search index that disagreed with the library was
    /// made again from it.
    case passed
    case damaged([String])
    /// Something that would keep the library from being used, and nothing worse: a part of a search
    /// index that cannot be read, with which nothing can be added, a value that ends the app as it is
    /// read, or an index or a trigger that is gone. The next opening mends it, for which the database
    /// has to be closed: what it is made of never changes under an open library.
    case leftToOpening
    /// The library closed before the look had ended, or its disk did not answer. It is owed still.
    case stopped
}

/// What is known of a library that was found damaged: what came into it after each of its copies. It is
/// kept beside the database, for the page that offers one of them.
struct DamageNote: Codable, Hashable, Sendable {
    var since: [AddedSince]
}

/// What was added to a library after one of its copies was taken.
public struct AddedSince: Codable, Hashable, Sendable {
    /// When the copy was taken.
    var copy: Date
    /// Without what is in the Trash.
    public var added: Int
    /// How many of them have a file of their own, and the one folder in the package that holds all
    /// of these files; nil when they lie in several.
    public var files: Int
    public var folder: String?
}

/// The look an open library owes, until it has passed.
final class OwedLook: Sendable {
    enum State: Hashable, Sendable {
        case owed, passed, leftToOpening
        case damaged([String])
    }

    private let state: Mutex<State>
    private let ended = Mutex(false)
    private let waiting = Mutex(0)
    private let indexes: Mutex<[String]>
    /// When the one before it passed, if one ever did.
    let last: Date?

    init(_ state: State, last: Date? = nil, madeAgain: [String] = []) {
        self.state = Mutex(state)
        indexes = Mutex(madeAgain)
        self.last = last
    }

    var now: State { state.withLock { $0 } }
    func become(_ new: State) { state.withLock { $0 = new } }

    /// The search indexes that were made again.
    var madeAgain: [String] { indexes.withLock { $0 } }
    func makes(_ again: [String]) { indexes.withLock { $0 = again } }

    var isEnded: Bool { ended.withLock { $0 } }
    func end() { ended.withLock { $0 = true } }

    /// Whether somebody can do nothing until it has ended. It then gives way to nobody.
    var isAwaited: Bool { waiting.withLock { $0 > 0 } }
    func waits(_ more: Int) { waiting.withLock { $0 += more } }
}

extension LibraryStore {
    /// Once the last look is this old, the one that is owed waits for nobody. Who opens Squurl for half a
    /// minute at a time would else never have one that ended, and with it no daily copy.
    static let lookWaitsAtMost: TimeInterval = 2 * 24 * 3600
    /// How long one look gives way to a person at work, all in all.
    static let lookGivesWay: Duration = .seconds(60)

    private static let checkedKey = "integrity.checked_at"

    /// Whether the database was found whole in this run, or lately enough that no look is owed. Until
    /// then nothing is deleted by itself: no copy of the library, and nothing in it.
    public var isLookedThrough: Bool { look.now == .passed }

    /// Whether the look that is owed gives way to a person's work (`lookWaitsAtMost`).
    public var lookMayWait: Bool {
        // One from days to come was written while the clock was ahead, and says nothing.
        look.last.map { (0..<Self.lookWaitsAtMost).contains(clock().timeIntervalSince($0)) }
            ?? false
    }

    /// Looks through the whole database, when that is owed, and writes down that it passed. Holds its
    /// thread until it has ended: seconds in a large library, longer while `givesWay` says that a
    /// person is at work. `endLook()` and `close()` cut it short. Reading and writing go on meanwhile.
    public func lookThrough(givesWay: @escaping @Sendable () -> Bool = { false }) -> LookOutcome {
        do {
            return try copies.inTurn {
                switch look.now {
                case .passed: return .passed
                case .damaged(let problems): return .damaged(problems)
                case .leftToOpening: return .leftToOpening
                case .owed: break
                }
                // It is read by its path, where another may have come.
                guard isInPlace else { return .stopped }
                let mayWait = lookMayWait
                let patience = Patience(
                    { [look] in mayWait && !look.isAwaited && givesWay() },
                    isOver: { [copies, look] in copies.isClosed || look.isEnded })
                let (sound, mixed) = try copies.read(Self.lookingQueue(package)) { db in
                    try patience.during(db) {
                        let sound = try Self.check(db)
                        return (sound, sound.hasOddValues ? try Self.tablesOfMixedValues(db) : [])
                    }
                }
                try copies.checkOpen()
                guard !look.isEnded, isInPlace else { return .stopped }
                guard !sound.isUnreadable, sound.missing.isEmpty, mixed.isEmpty else {
                    // Without the mark the next opening would come to the same again.
                    guard Self.noteDamage(package, nil) else {
                        throw CocoaError(.fileWriteUnknown)
                    }
                    look.become(.leftToOpening)
                    return .leftToOpening
                }
                try pool.write { db in
                    try Self.makeAgain(db, searchIndexes: sound.searchIndexes)
                    try Self.noteLookPassed(db, now: clock())
                }
                look.makes(sound.searchIndexes)
                look.become(.passed)
                return .passed
            }
        } catch StoreError.integrityCheckFailed(let problems) {
            return foundDamage(problems)
        } catch let error as DatabaseError {
            if case .integrityCheckFailed(let problems)? = Self.damaged(error) {
                return foundDamage(problems)
            }
            return couldNotLook(error)
        } catch { return couldNotLook(error) }
    }

    /// The disk did not answer, say, or is full: nothing is known, and the look is owed still. No copy is
    /// made for as long as that is so, and a person hears of it as of copies that fail.
    private func couldNotLook(_ error: any Error) -> LookOutcome {
        if !copies.isClosed, !look.isEnded, isInPlace { noteBackup(failed: error, at: clock()) }
        return .stopped
    }

    /// The look goes no further, and is owed still if it had not ended.
    public func endLook() { look.end() }

    /// The next opening looks before it opens anything.
    private func foundDamage(_ problems: [String]) -> LookOutcome {
        // A disk that went in the middle of it leaves pages that cannot be read, and is no damage.
        guard isInPlace else { return .stopped }
        look.become(.damaged(problems))
        Self.noteDamage(package, try? pool.read { db in try Self.sinceCopies(db, package) })
        return .damaged(problems)
    }

    /// Whether the look has passed, waiting for it for at most `limit`. False also when it found damage.
    public func waitForLook(_ limit: Duration) async -> Bool {
        guard look.now == .owed else { return look.now == .passed }
        look.waits(1)
        defer { look.waits(-1) }
        let end = ContinuousClock.now + limit
        while look.now == .owed, ContinuousClock.now < end {
            do { try await Task.sleep(for: .milliseconds(20)) } catch { return false }
        }
        return look.now == .passed
    }

    /// What `look` finds, if it ends within `limit`: a small library is looked through in a moment. It is
    /// asked only every so many steps, so a very small one is never cut short, however busy the Mac.
    static func quickly<T>(
        _ limit: Duration, _ db: Database, _ look: (Database) throws -> T
    ) throws -> T? {
        guard limit > .zero else { return nil }
        let end = ContinuousClock.now + limit
        let patience = Patience(
            { false }, isOver: { ContinuousClock.now >= end }, asked: Patience.stepsForAMoment)
        do { return try patience.during(db) { try look(db) } } catch let error as DatabaseError
            where error.resultCode == .SQLITE_INTERRUPT
        {
            return nil
        }
    }

    // MARK: What is known of the damage

    /// A command failed at a part of the database that is not as it should be. That can be an index that
    /// does not name a row: SQLite's quick check says nothing of it, and every change of that row fails,
    /// for good. The next opening looks first, and makes every index again.
    public func hasMetDamage() { if isInPlace { Self.noteDamage(package, nil) } }

    /// What came into a library that was found damaged after `copy` of it was taken; nil when nothing
    /// is known.
    public static func added(since copy: Snapshot) -> AddedSince? {
        let package = copy.url.deletingLastPathComponent().deletingLastPathComponent()
        return damage(ofLibraryAt: package)?.since.first {
            abs($0.copy.timeIntervalSince(copy.date)) < 1
        }
    }

    /// The note lies in the library, which can come from anywhere, and its folder is shown: only a
    /// small file is read, and only a folder of the library's own kind is taken from it.
    static func damage(ofLibraryAt url: URL) -> DamageNote? {
        let place = LibraryPackage(root: url).damagedURL
        let most = 16_384
        var info = stat()
        guard lstat(place.path, &info) == 0, info.st_mode & S_IFMT == S_IFREG,
            let data = try? LibraryPackage.read(place, maxBytes: most), data.count <= most,
            var note = try? JSONDecoder().decode(DamageNote.self, from: data)
        else { return nil }
        note.since = note.since.compactMap { one in
            guard one.added >= 0, (0...one.added).contains(one.files) else { return nil }
            var one = one
            if one.folder?.wholeMatch(of: /originals\/[0-9]{4}\/[0-9]{2}/) == nil {
                one.folder = nil
            }
            return one
        }
        return note
    }

    /// Writes down that the next opening has to look first, and what is known of the damage: nothing
    /// when there is none, or the database could not be read for it. False when it could not be written.
    @discardableResult
    static func noteDamage(_ package: LibraryPackage, _ note: DamageNote?) -> Bool {
        let known = note.flatMap { try? JSONEncoder().encode($0) }
        // What an earlier look knew stays when this one could not read it.
        if known == nil, looksFirst(package) { return true }
        do { try (known ?? Data()).write(to: package.damagedURL, options: .atomic) } catch {
            return false
        }
        return true
    }

    static func sinceCopies(_ db: Database, _ package: LibraryPackage) throws -> DamageNote {
        // Eleven are kept, and those from before a change of the database or a restore.
        let copies = try Snapshots.list(in: package).prefix(40)
        return DamageNote(since: try copies.map { try added(db, since: $0.date) })
    }

    private static func added(_ db: Database, since copy: Date) throws -> AddedSince {
        let own =
            "added_at > ? AND trashed_at IS NULL AND original_path IS NOT NULL"
            + " AND kind <> 'link'"
        // `originals/YYYY/MM/…`: the folder is what is left without the last part.
        let folders = Set(
            try String.fetchAll(
                db, sql: "SELECT original_path FROM items WHERE \(own)", arguments: [copy.millis]
            ).map { ($0 as NSString).deletingLastPathComponent })
        return AddedSince(
            copy: copy,
            added: try Int.fetchOne(
                db, sql: "SELECT COUNT(*) FROM items WHERE added_at > ? AND trashed_at IS NULL",
                arguments: [copy.millis]) ?? 0,
            files: try Int.fetchOne(
                db, sql: "SELECT COUNT(*) FROM items WHERE \(own)", arguments: [copy.millis]) ?? 0,
            folder: folders.count == 1 ? folders.first : nil)
    }

    // MARK: At the opening

    /// A look at the few things that tell most, in milliseconds however large the library: the small
    /// tables nothing works without, and the first and the last row of every table. SQLite itself
    /// refuses a file that is shorter than it says, but not while its log holds the first page. In no
    /// transaction, as `check`.
    static func isWholeAtAGlance(_ db: Database) throws -> Bool {
        do { return try glance(db) } catch let error as DatabaseError where isAboutTheFile(error) {
            return false
        }
    }

    private static func glance(_ db: Database) throws -> Bool {
        let tables = try Row.fetchAll(
            db,
            sql: """
                SELECT name, wr FROM pragma_table_list
                WHERE schema = 'main' AND type IN ('table', 'shadow') AND name <> 'sqlite_schema'
                """)
        for table in tables {
            let name: String = table["name"]
            let quoted = name.quotedDatabaseIdentifier
            if smallTables.contains(name) {
                let found = try String.fetchAll(db, sql: "PRAGMA quick_check(\(quoted))")
                if found != ["ok"] { return false }
            }
            _ = try Row.fetchOne(db, sql: "SELECT * FROM \(quoted) LIMIT 1")
            if (table["wr"] as Int) == 0 {
                _ = try Row.fetchOne(
                    db, sql: "SELECT * FROM \(quoted) ORDER BY rowid DESC LIMIT 1")
            }
        }
        return true
    }

    private static let smallTables: Set<String> = [
        "settings", "clients", "collections", "tags", "boards", "models", "incoming",
        "grdb_migrations",
    ]

    /// Whether the last look, or the opening after it, found something that an opening has to see to.
    static func looksFirst(_ package: LibraryPackage) -> Bool {
        FileManager.default.fileExists(atPath: package.damagedURL.path)
    }

    static func lastLook(_ db: Database) throws -> Int64? {
        guard try db.tableExists("settings") else { return nil }
        return try setting(checkedKey, db).flatMap { Int64($0) }
    }

    private static func setting(_ key: String, _ db: Database) throws -> String? {
        try String.fetchOne(db, sql: "SELECT value FROM settings WHERE key = ?", arguments: [key])
    }

    /// Bookkeeping, not a synced change: written directly with rev 0.
    static func noteLookPassed(_ db: Database, now: Date) throws {
        try db.execute(
            sql: "INSERT OR REPLACE INTO settings (key, value, rev) VALUES (?, ?, 0)",
            arguments: [checkedKey, String(now.millis)])
    }

    /// A connection of its own, and a new one: one that read the search index before calls it damaged
    /// once another has written to it. It could write and is told not to: on one that is opened to read
    /// alone, SQLite leaves out what the columns' rules say.
    private static func lookingQueue(_ package: LibraryPackage) throws -> DatabaseQueue {
        var configuration = Configuration()
        configuration.prepareDatabase { try $0.execute(sql: "PRAGMA query_only = 1") }
        configuration.busyMode = .timeout(5)
        configuration.label = "squurl.look"
        configuration.registerSearchWords()
        return try DatabaseQueue(path: package.databaseURL.path, configuration: configuration)
    }
}

extension LibraryPackage {
    /// Made when the look through an open library finds what only an opening can see to: damage, or
    /// something that is mended while the database is closed. The next opening looks first, and takes it
    /// away when all is well. An older Squurl does not know it, and looks at a time of its own.
    var damagedURL: URL { root.appending(path: "squurl.damaged") }
}

/// Lets a long statement give way: SQLite asks every so many steps whether to go on, and is held up
/// for a moment while somebody works.
final class Patience {
    private let givesWay: () -> Bool
    private let isOver: () -> Bool
    private var left = LibraryStore.lookGivesWay

    private let steps: Int32
    /// How many steps went by since it gave way, or could have.
    private var since: Int32 = 0

    /// After so many steps it gives way for a moment: about a hundredth of those for 25,000 things.
    static let stepsForAMoment: Int32 = 100_000
    private static let moment = Duration.milliseconds(20)

    /// `asked`: how many steps lie between two questions whether it is over. A page of a table that is
    /// read is a step as well, and from a slow disk it takes its time: whoever quits, or ejects that
    /// disk, waits for all of them.
    init(
        _ givesWay: @escaping () -> Bool, isOver: @escaping () -> Bool, asked steps: Int32 = 1_000
    ) {
        (self.givesWay, self.isOver, self.steps) = (givesWay, isOver, steps)
    }

    func during<T>(_ db: Database, _ body: () throws -> T) rethrows -> T {
        sqlite3_progress_handler(
            db.sqliteConnection, steps,
            { patience in
                guard let patience else { return 0 }
                return Unmanaged<Patience>.fromOpaque(patience).takeUnretainedValue().ask()
            }, Unmanaged.passUnretained(self).toOpaque())
        defer { sqlite3_progress_handler(db.sqliteConnection, 0, nil, nil) }
        return try body()
    }

    /// Anything but 0 ends the statement.
    private func ask() -> Int32 {
        if isOver() { return 1 }
        since += steps
        guard since >= Self.stepsForAMoment else { return 0 }
        since = 0
        if left > .zero, givesWay() {
            left -= Self.moment
            usleep(20_000)
        }
        return 0
    }
}
