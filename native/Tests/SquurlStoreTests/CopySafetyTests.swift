import Foundation
import GRDB
import SquurlModels
import SquurlTestKit
import Testing

@testable import SquurlStore

/// What a backup promises: a copy that fails harms nothing, only a whole copy counts as one, and
/// a restore cut short leaves one library or the other.
@Suite struct CopySafetyTests {
    static var files: FileManager { .default }

    /// A closed library of 3,000 items with nothing left in its WAL, where one page that holds
    /// items is damaged: it opens (it was checked within the day), and a copy of it fails partway.
    struct Damaged {
        let dir: TempDir
        let clock: TestClock
        let page: (offset: UInt64, bytes: Data)

        init() throws {
            dir = try TempDir()
            clock = TestClock()
            let store = try makeStore(dir, clock: clock)
            try store.seedSyntheticItems(
                count: 3_000, start: clock.now, taggedEvery: 10, tag: .generate(at: clock.now))
            let (number, size) = try store.pool.writeWithoutTransaction { db in
                try db.execute(sql: "PRAGMA wal_checkpoint(TRUNCATE)")
                return (
                    try Int.fetchOne(
                        db,
                        sql: """
                            SELECT pageno FROM dbstat WHERE name = 'items' AND pagetype = 'leaf'
                            ORDER BY pageno LIMIT 1 OFFSET 20
                            """)!,
                    try Int.fetchOne(db, sql: "PRAGMA page_size")!
                )
            }
            try store.close()
            let file = try FileHandle(forUpdating: store.package.databaseURL)
            defer { try? file.close() }
            let offset = UInt64((number - 1) * size)
            try file.seek(toOffset: offset)
            page = (offset, try file.read(upToCount: size)!)
            try file.seek(toOffset: offset)
            try file.write(contentsOf: Data(repeating: 0xFF, count: size))
        }

        /// Puts the page back as it was.
        func repair() throws {
            let file = try FileHandle(
                forUpdating: LibraryPackage(root: dir.libraryURL).databaseURL)
            defer { try? file.close() }
            try file.seek(toOffset: page.offset)
            try file.write(contentsOf: page.bytes)
        }
    }

    static func names(_ package: LibraryPackage) throws -> [String] {
        try files.contentsOfDirectory(atPath: package.snapshotsURL.path).sorted()
    }

    // MARK: A copy that fails

    @Test func aDailyCopyThatFailsDoesNotStopTheOpen() async throws {
        let damaged = try Damaged()
        var options = damaged.clock.options
        options.dailySnapshot = true
        let store = try LibraryStore.open(at: damaged.dir.libraryURL, options: options)
        try await store.close()
    }

    @Test func aCopyThatFailsPartwayLeavesNothingAndIsTriedAgain() async throws {
        let damaged = try Damaged()
        let store = try LibraryStore.open(
            at: damaged.dir.libraryURL, options: damaged.clock.options)
        #expect(throws: (any Error).self) { try store.snapshotIfDue() }
        #expect(try Self.names(store.package) == [])
        #expect(try store.dailySnapshotDue())
        try damaged.repair()
        let copy = try #require(try store.snapshotIfDue())
        #expect(LibraryStore.snapshotPassesCheck(copy))
        #expect(try Self.names(store.package) == [copy.url.lastPathComponent])
        try await store.close()
    }

    /// What a copy cut short left under a copy's name in earlier versions: a database with no
    /// tables, which passes `quick_check`.
    static func plantBroken(_ package: LibraryPackage, _ date: Date) throws -> URL {
        let url = package.snapshotsURL.appending(path: Snapshots.name(date: date, reason: .daily))
        try Data(count: 64 * 1024).write(to: url)
        return url
    }

    @Test func aBrokenCopyFromAnEarlierVersionDoesNotCount() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        let good = try #require(try store.snapshotIfDue())
        clock.advance(3 * 3600)
        _ = try Self.plantBroken(store.package, clock.now)
        // Today has its good copy, and the broken one, though newer, does not take its place.
        #expect(try !store.dailySnapshotDue())
        try store.snapshotIfDue()
        #expect(try Self.names(store.package).contains(good.url.lastPathComponent))
        // A day on, a broken copy an hour old does not put the next one off.
        clock.advance(24 * 3600)
        _ = try Self.plantBroken(store.package, clock.now.addingTimeInterval(-3600))
        #expect(try store.dailySnapshotDue())
        #expect(try store.snapshotIfDue() != nil)
        #expect(try Self.names(store.package).contains(good.url.lastPathComponent))
        try await store.close()
    }

    /// Eight days with a good copy and a broken one beside or between them: the seven newest good
    /// ones stay.
    @Test func brokenCopiesTakeNoPlaceFromGoodOnes() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        let store = try makeStore(dir, clock: clock)
        var good: [URL] = []
        for _ in 0..<4 {
            good.append(try #require(try store.snapshotIfDue(calendar: calendar)).url)
            _ = try Self.plantBroken(store.package, clock.now.addingTimeInterval(60))
            clock.advance(86_400)
            _ = try Self.plantBroken(store.package, clock.now)
            clock.advance(86_400)
        }
        good.append(try #require(try store.snapshotIfDue(calendar: calendar)).url)
        let left = Set(try store.snapshots().map(\.url.lastPathComponent))
        #expect(good.allSatisfy { left.contains($0.lastPathComponent) })
        try await store.close()
    }

    /// A copy that cannot be read just now (here for its permissions) may be whole, so it is not
    /// cleared away with the broken ones.
    @Test func aCopyThatCannotBeReadJustNowStays() async throws {
        let (dir, clock, copy) = try await Self.crashed(.none)
        let package = LibraryPackage(root: dir.libraryURL)
        func plant(_ reason: Snapshot.Reason, _ before: TimeInterval) throws -> URL {
            let url = package.snapshotsURL.appending(
                path: Snapshots.name(date: clock.now.addingTimeInterval(-before), reason: reason))
            try Self.files.copyItem(at: copy.url, to: url)
            return url
        }
        // The oldest of three daily copies, and a pre-restore copy beside three raw ones.
        var kept = [try plant(.daily, 3 * 86_400), try plant(.prerestore, 60)]
        for url in kept {
            try Self.files.setAttributes([.posixPermissions: 0], ofItemAtPath: url.path)
        }
        kept.append(try plant(.daily, 2 * 86_400))
        for index in 1...3 {
            let raw = try plant(.prerestore, 3_600 * Double(index))
            try Data("x".utf8).write(to: URL(filePath: raw.path + "-wal"))
            kept.append(raw)
        }
        let store = try LibraryStore.open(at: dir.libraryURL, options: clock.options)
        #expect(try store.snapshotIfDue() != nil)
        let left = try Self.names(package)
        for url in kept { #expect(left.contains(url.lastPathComponent)) }
        try await store.close()
    }

    /// Each try at opening a library whose migration fails takes a copy first, and no daily copy
    /// comes to clear the older ones away.
    @Test func aMigrationThatKeepsFailingDoesNotFillTheDisk() async throws {
        struct Refused: Error {}
        let dir = try TempDir()
        let clock = TestClock()
        try await makeStore(dir, clock: clock).close()
        var options = clock.options
        options.extraMigrations = [("v2-test", { _ in throw Refused() })]
        for _ in 0..<5 {
            clock.advance(60)
            #expect(throws: Refused.self) {
                try LibraryStore.open(at: dir.libraryURL, options: options)
            }
        }
        let copies = try LibraryStore.snapshots(libraryAt: dir.libraryURL)
        #expect(copies.map(\.reason) == [.premigration, .premigration, .premigration])
        #expect(copies.first?.date == clock.now)
    }

    @Test func anOldCopyThatCannotBeDeletedStopsNothing() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        let manual = try store.snapshot()
        // Two old copies of one day, both past keeping, and the older of them locked in Finder.
        let old = clock.now.addingTimeInterval(-400 * 86_400)
        for index in 0..<14 {
            let date = old.addingTimeInterval(Double(index) * 7 * 86_400)
            try Self.files.copyItem(
                at: manual.url,
                to: store.package.snapshotsURL.appending(
                    path: Snapshots.name(date: date, reason: .daily)))
        }
        // And one that was cut short, older still, which goes with them.
        _ = try Self.plantBroken(store.package, old.addingTimeInterval(-86_400))
        let locked = store.package.snapshotsURL.appending(
            path: Snapshots.name(date: old, reason: .daily))
        try Self.files.setAttributes([.immutable: true], ofItemAtPath: locked.path)
        defer { try? Self.files.setAttributes([.immutable: false], ofItemAtPath: locked.path) }
        try await store.close()

        var options = clock.options
        options.dailySnapshot = true
        let opened = try LibraryStore.open(at: dir.libraryURL, options: options)
        try opened.snapshotIfDue()
        let daily = try opened.snapshots().filter { $0.reason == .daily }
        #expect(daily.first?.date == clock.now)
        // Everything else past keeping has gone: seven days, four weeks and the locked one.
        #expect(daily.count == 12)
        try await opened.close()
    }

    /// A copy is taken while something else is writing: it needs no turn at the writer, so
    /// nothing that writes waits for it either.
    @Test func aCopyIsTakenWhileTheLibraryIsWritten() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let copy = try await store.pool.write { db in
            try db.execute(sql: "INSERT INTO settings (key, value, rev) VALUES ('x', '1', 0)")
            return try store.snapshot()
        }
        #expect(LibraryStore.snapshotPassesCheck(copy))
        try await store.close()
    }

    /// The read a copy is busy with would never end by itself.
    @Test(.timeLimit(.minutes(1))) func closingInterruptsWhatACopyReads() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let (begun, begin) = AsyncStream<Void>.makeStream()
        let copying = Task.detached {
            Result {
                try store.copies.inTurn {
                    let queue = try DatabaseQueue()
                    return try store.copies.read(queue) { db in
                        begin.finish()
                        return try Int.fetchOne(
                            db,
                            sql: """
                                WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n)
                                SELECT count(*) FROM n
                                """)
                    }
                }
            }
        }
        for await _ in begun {}
        try await store.close()
        let copied = await copying.value
        #expect(throws: CancellationError.self) { try copied.get() }
    }

    /// Closing the library in the middle of a copy cuts it short rather than waiting for it, and
    /// what is left is nothing, or (had it just ended) a whole copy.
    @Test func closingCutsACopyShort() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        try await store.pool.write { db in
            try db.execute(sql: "CREATE TABLE ballast (x BLOB)")
            for _ in 0..<80 {
                try db.execute(sql: "INSERT INTO ballast VALUES (randomblob(1000000))")
            }
        }
        let copying = Task.detached { Result { try store.snapshot() } }
        while try Self.names(store.package).isEmpty { await Task.yield() }
        try await store.close()
        let left = try Self.names(store.package)
        switch await copying.value {
        case .success(let copy):
            #expect(left == [copy.url.lastPathComponent])
            #expect(LibraryStore.snapshotPassesCheck(copy))
        case .failure(let error):
            #expect(error is CancellationError)
            #expect(left == [])
        }
        #expect(throws: CancellationError.self) { try store.snapshot() }
    }

    /// What a crash in the middle of a copy or a restore left is removed at the next open, and
    /// nothing else is.
    @Test func leftoversGoAtTheNextOpen() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        let copy = try store.snapshot()
        try await store.close()
        let partial = PartialFiles.prefix + UUID().uuidString
        let package = store.package
        for name in [partial, partial + "-journal", "kept.txt", ".partial-notes"] {
            try Data("x".utf8).write(to: package.snapshotsURL.appending(path: name))
        }
        try Data("x".utf8).write(to: package.restoringURL)
        #expect(
            try LibraryStore.snapshots(libraryAt: dir.libraryURL).map(\.url.lastPathComponent)
                == [copy.url.lastPathComponent])
        let opened = try LibraryStore.open(at: dir.libraryURL, options: clock.options)
        #expect(
            try Self.names(package) == [".partial-notes", "kept.txt", copy.url.lastPathComponent])
        #expect(!Self.files.fileExists(atPath: package.restoringURL.path))
        try await opened.close()
    }

    // MARK: Copies people already have

    /// A daily copy an earlier build made (the fixture's own database) and a raw one with its WAL
    /// beside it, as a restore over a damaged database kept them. The first is locked in Finder,
    /// as someone who wants to keep it might.
    @Test func copiesFromEarlierVersionsListAndRestore() async throws {
        let (dir, clock, _) = try await Self.crashed(.none)
        let package = LibraryPackage(root: dir.libraryURL)
        let daily = package.snapshotsURL.appending(path: "squurl-20261130-090000-daily.db")
        try Self.files.copyItem(
            at: FixtureLibraryTests.fixtures.appending(
                path: "main-2026-12/Fixture.squurllibrary/squurl.db"), to: daily)
        try Self.files.setAttributes([.immutable: true], ofItemAtPath: daily.path)
        defer { try? Self.files.setAttributes([.immutable: false], ofItemAtPath: daily.path) }
        let raw = package.snapshotsURL.appending(path: "squurl-20261129-090000-prerestore.db")
        for suffix in ["", "-wal"] {
            try Self.files.copyItem(
                atPath: package.databaseURL.path + suffix, toPath: raw.path + suffix)
        }
        let listed = try LibraryStore.snapshots(libraryAt: dir.libraryURL)
        let fixture = try #require(
            listed.first { $0.url.lastPathComponent == daily.lastPathComponent })
        #expect(LibraryStore.snapshotPassesCheck(fixture))
        try LibraryStore.restore(libraryAt: dir.libraryURL, from: fixture, now: clock.now)
        var store = try LibraryStore.open(at: dir.libraryURL, options: clock.options)
        let expected = try await DatabaseQueue(
            path: daily.absoluteString + "?immutable=1", configuration: .searchWords
        ).read { db in try String.fetchAll(db, sql: "SELECT id FROM items ORDER BY id") }
        let items = try await store.pool.read { db in
            try String.fetchAll(db, sql: "SELECT id FROM items ORDER BY id")
        }
        #expect(items == expected && !items.isEmpty)
        try await store.close()

        // The third item is only in the raw copy's WAL.
        let kept = try #require(
            listed.first { $0.url.lastPathComponent == raw.lastPathComponent })
        clock.advance(5)
        try LibraryStore.restore(libraryAt: dir.libraryURL, from: kept, now: clock.now)
        store = try LibraryStore.open(at: dir.libraryURL, options: clock.options)
        #expect(try await store.queryLayout().total == 3)
        try await store.close()
    }

    // MARK: When the library was last written

    @Test func onlyACommitThatChangedSomethingIsAWrite() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        #expect(store.lastWriteAt == nil)
        // An idle worker's look for a job.
        #expect(try await store.claimJobs(prefix: "ingest.", limit: 1).isEmpty)
        #expect(store.lastWriteAt == nil)
        // A write that is taken back, then another look.
        struct Refused: Error {}
        await #expect(throws: Refused.self) {
            try await store.pool.write { db in
                try db.execute(sql: "INSERT INTO settings (key, value, rev) VALUES ('x', '1', 0)")
                throw Refused()
            }
        }
        #expect(try await store.claimJobs(prefix: "ingest.", limit: 1).isEmpty)
        #expect(store.lastWriteAt == nil)
        // A table without row ids, for which SQLite reports no change event.
        try await store.pool.write { db in
            try db.execute(sql: "INSERT INTO settings (key, value, rev) VALUES ('x', '1', 0)")
        }
        let written = clock.now
        #expect(store.lastWriteAt == written)
        clock.advance(60)
        #expect(try await store.claimJobs(prefix: "ingest.", limit: 1).isEmpty)
        #expect(store.lastWriteAt == written)
        _ = try await store.createCollection(named: "New")
        #expect(store.lastWriteAt == clock.now)
        try await store.close()
    }

    // MARK: A restore cut short

    enum Damage: CaseIterable { case none, aPage, theHeader }

    /// A library as a crash leaves it: three items, the third only in the WAL. The copy to go
    /// back to holds the first alone, so the total tells which library opened: 1 the copy, 3 the
    /// old one whole, 2 the old one without its latest writes.
    static func crashed(_ damage: Damage) async throws -> (TempDir, TestClock, Snapshot) {
        let dir = try TempDir()
        let clock = TestClock()
        let live = dir.url.appending(path: "Live.squurllibrary", directoryHint: .isDirectory)
        let store = try LibraryStore.create(at: live, name: "Test", options: clock.options)
        _ = try await store.addItem(fromFile: try dir.png("a.png", seed: 1))
        let copy = try store.snapshot()
        clock.advance(5)
        _ = try await store.addItem(fromFile: try dir.png("b.png", seed: 2))
        // Not among the tables the third item touches, so its damage stays in the database file.
        let page = try await store.pool.writeWithoutTransaction { db in
            try db.execute(sql: "PRAGMA wal_checkpoint(TRUNCATE)")
            return try Int.fetchOne(
                db, sql: "SELECT rootpage FROM sqlite_master WHERE name = 'clients'")!
        }
        clock.advance(5)
        _ = try await store.addItem(fromFile: try dir.png("c.png", seed: 3))
        try files.copyItem(at: live, to: dir.libraryURL)
        try await store.close()
        let package = LibraryPackage(root: dir.libraryURL)
        if damage != .none {
            let file = try FileHandle(forUpdating: package.databaseURL)
            try file.seek(toOffset: damage == .aPage ? UInt64((page - 1) * 4096) : 0)
            try file.write(contentsOf: Data(repeating: 0xFF, count: 4096))
            try file.close()
        }
        let moved = package.snapshotsURL.appending(path: copy.url.lastPathComponent)
        clock.advance(5)
        return (dir, clock, Snapshot(url: moved, date: copy.date, reason: copy.reason))
    }

    /// The items in the library at `url`, opened as the next launch would. When it is too
    /// damaged to open: 3 if the database and its WAL are as they were (`before`) or its history
    /// still has all three adds, else the adds left (none when nothing can read it).
    static func items(_ url: URL, _ clock: TestClock, before: [Data?]) async throws -> Int {
        let package = LibraryPackage(root: url)
        if try bytes(package) == before, before.count == 2 {
            // Untouched, whether or not it opens.
            return 3
        }
        do {
            let store = try LibraryStore.open(at: url, options: clock.options)
            let total = try await store.queryLayout().total
            try await store.close()
            return total
        } catch StoreError.integrityCheckFailed {
            guard
                let queue = try? DatabaseQueue(
                    path: package.databaseURL.path, configuration: .searchWords)
            else { return 0 }
            defer { try? queue.close() }
            return try await queue.read { db in
                try Int.fetchOne(db, sql: "SELECT count(*) FROM activity") ?? 0
            }
        }
    }

    /// The database and its WAL, byte for byte; two nils after a decided restore.
    static func bytes(_ package: LibraryPackage) throws -> [Data?] {
        guard !files.fileExists(atPath: package.restoredURL.path) else { return [nil, nil] }
        return ["", "-wal"].map { files.contents(atPath: package.databaseURL.path + $0) }
    }

    /// Every state a restore leaves on the disk between two changes is kept and opened as a
    /// library of its own, as the first launch after a crash there would.
    @Test(arguments: Damage.allCases)
    func aRestoreCutShortLeavesOneLibraryOrTheOther(_ damage: Damage) async throws {
        let (dir, clock, copy) = try await Self.crashed(damage)
        let before = try Self.bytes(LibraryPackage(root: dir.libraryURL))
        #expect(before.allSatisfy { ($0?.count ?? 0) > 0 })
        var states: [URL] = []
        try LibraryStore.restore(libraryAt: dir.libraryURL, from: copy, now: clock.now) {
            let state = dir.url.appending(
                path: "State \(states.count).squurllibrary", directoryHint: .isDirectory)
            try Self.files.copyItem(at: dir.libraryURL, to: state)
            states.append(state)
        }
        var totals: [Int] = []
        for state in states {
            totals.append(try await Self.items(state, clock, before: before))
        }
        // The old library, whole, and from some step on the copy.
        #expect(totals == totals.sorted(by: >) && Set(totals) == [3, 1], "\(totals)")
        #expect(try await Self.items(dir.libraryURL, clock, before: before) == 1)
        // What was replaced is kept, its latest writes with it.
        let kept = try LibraryStore.snapshots(libraryAt: dir.libraryURL)
            .filter { $0.reason == .prerestore }
        #expect(kept.count == 1)
        if damage == .none, let replaced = kept.first {
            #expect(LibraryStore.snapshotPassesCheck(replaced))
            clock.advance(5)
            try LibraryStore.restore(libraryAt: dir.libraryURL, from: replaced, now: clock.now)
            #expect(try await Self.items(dir.libraryURL, clock, before: before) == 3)
        }
    }

    /// A library and a copy of it made in Finder have the same id, and snapshots of the same names. The
    /// one's is never put into the other, and nothing of either is changed by asking for it.
    @Test func aSnapshotGoesBackOnlyIntoItsOwnLibrary() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let snapshot = try store.snapshot()
        try await store.close()
        let copy = dir.url.appending(path: "Copy.squurllibrary", directoryHint: .isDirectory)
        try Self.files.copyItem(at: dir.libraryURL, to: copy)
        let database = copy.appending(path: "squurl.db")
        let before = try Data(contentsOf: database)
        #expect(throws: StoreError.self) {
            try LibraryStore.restore(libraryAt: copy, from: snapshot)
        }
        #expect(try Data(contentsOf: database) == before)
        #expect(try LibraryStore.snapshots(libraryAt: copy).map(\.reason) == [snapshot.reason])
        let its = try #require(try LibraryStore.snapshots(libraryAt: copy).first)
        try LibraryStore.restore(libraryAt: copy, from: its)
        try await LibraryStore.open(at: copy, options: .init(dailySnapshot: false)).close()
    }

    /// An older Squurl knows nothing of a restore that was cut short: it opens `squurl.db` as it
    /// stands. It finds one library whole, and what is saved there (and still in the WAL, if it
    /// was then killed) is not undone when this version opens the library again.
    @Test(arguments: [false, true])
    func anOlderVersionCanOpenWhatACutShortRestoreLeft(_ killed: Bool) async throws {
        let (dir, clock, copy) = try await Self.crashed(.none)
        var states: [URL] = []
        try LibraryStore.restore(libraryAt: dir.libraryURL, from: copy, now: clock.now) {
            let state = dir.url.appending(path: "State \(states.count).squurllibrary")
            try Self.files.copyItem(at: dir.libraryURL, to: state)
            states.append(state)
        }
        for (index, state) in states.enumerated() {
            let older = try DatabasePool(
                path: LibraryPackage(root: state).databaseURL.path, configuration: .searchWords)
            let found = try await older.write { db in
                try db.execute(sql: "INSERT INTO settings (key, value, rev) VALUES ('x', '1', 0)")
                return try Int.fetchOne(db, sql: "SELECT count(*) FROM items")
            }
            #expect(found == 3 || found == 1, "state \(index)")
            if !killed { try older.close() }
            let later = dir.url.appending(path: "Later \(index).squurllibrary")
            try Self.files.copyItem(at: state, to: later)
            if killed { try older.close() }
            let store = try LibraryStore.open(at: later, options: clock.options)
            #expect(try await store.queryLayout().total == found, "state \(index)")
            let saved = try await store.pool.read { db in
                try String.fetchOne(db, sql: "SELECT value FROM settings WHERE key = 'x'")
            }
            #expect(saved == "1", "state \(index)")
            #expect(!Self.files.fileExists(atPath: store.package.restoredURL.path))
            try await store.close()
        }
    }

    /// A clock that was ahead when the library was last written does not stop a restore.
    @Test func aLibraryWrittenInTheFutureIsRestored() async throws {
        let (dir, clock, copy) = try await Self.crashed(.none)
        let before = try Self.bytes(LibraryPackage(root: dir.libraryURL))
        for suffix in ["", "-wal"] {
            try Self.files.setAttributes(
                [.modificationDate: Date(timeIntervalSinceNow: 400 * 86_400)],
                ofItemAtPath: LibraryPackage(root: dir.libraryURL).databaseURL.path + suffix)
        }
        try LibraryStore.restore(libraryAt: dir.libraryURL, from: copy, now: clock.now)
        #expect(try await Self.items(dir.libraryURL, clock, before: before) == 1)
    }

    /// A step that fails (here the database is locked in Finder, so it cannot be replaced) is
    /// no different.
    @Test func aRestoreThatCannotFinishLosesNoWrites() async throws {
        let (dir, clock, copy) = try await Self.crashed(.none)
        let database = LibraryPackage(root: dir.libraryURL).databaseURL
        let before = try Self.bytes(LibraryPackage(root: dir.libraryURL))
        try Self.files.setAttributes([.immutable: true], ofItemAtPath: database.path)
        #expect(throws: (any Error).self) {
            try LibraryStore.restore(libraryAt: dir.libraryURL, from: copy, now: clock.now)
        }
        try Self.files.setAttributes([.immutable: false], ofItemAtPath: database.path)
        #expect([1, 3].contains(try await Self.items(dir.libraryURL, clock, before: before)))
    }
}
