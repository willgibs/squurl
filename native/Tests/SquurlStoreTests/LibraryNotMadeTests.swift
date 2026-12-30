import Darwin
import Foundation
import GRDB
import SquurlModels
import SquurlTestKit
import Synchronization
import Testing

@testable import SquurlStore

/// A library that cannot be made leaves nothing that keeps the next try from making it, and what
/// goes is never something another Squurl has open, nor a library that was there before.
@Suite struct LibraryNotMadeTests {
    typealias Step = LibraryStore.OpenOptions.CreateStep

    static func create(_ url: URL, _ change: (inout LibraryStore.OpenOptions) -> Void) throws
        -> LibraryStore
    {
        var options = TestClock().options
        change(&options)
        return try LibraryStore.create(at: url, name: "Test", options: options)
    }

    static func isThere(_ url: URL) -> Bool {
        FileManager.default.fileExists(atPath: url.path(percentEncoded: false))
    }

    /// Another Squurl that waits for the lock would open the library the moment it is let go, so
    /// the folder is gone by then.
    @Test func theLockIsHeldUntilItHasGone() async throws {
        let dir = try TempDir()
        let url = dir.libraryURL
        // The lock file, held open: the lock can be asked for also once the file has no name.
        let file = Mutex<Int32>(-1)
        defer { file.withLock { _ = Darwin.close($0) } }
        let seen = Mutex<[String]>([])
        #expect(throws: DatabaseError.self) {
            try Self.create(url) {
                $0.prepare = { _ in throw DatabaseError(resultCode: .SQLITE_FULL) }
                $0.atCreateStep = { step in
                    if step == .begun { return }
                    if step == .removing {
                        file.withLock {
                            $0 = Darwin.open(LibraryPackage(root: url).lockURL.path, O_RDWR)
                        }
                    }
                    let isHeld = file.withLock { flock($0, LOCK_EX | LOCK_NB) } != 0
                    seen.withLock {
                        $0.append(
                            "\(step), \(isHeld ? "held" : "free"), \(Self.isThere(url) ? "there" : "gone")"
                        )
                    }
                }
            }
        }
        #expect(seen.withLock { $0 } == ["removing, held, there", "removed, held, gone"])
        #expect(file.withLock { flock($0, LOCK_EX | LOCK_NB) } == 0, "let go afterwards")
        try await Self.create(url) { _ in }.close()
    }

    /// A folder with `library.json` and no database would be called damaged at the next launch.
    @Test func theLockFileCannotBeMade() async throws {
        let dir = try TempDir()
        let url = dir.libraryURL
        #expect(throws: CocoaError.self) {
            try Self.create(url) {
                $0.atCreateStep = { step in
                    guard step == .begun else { return }
                    try? FileManager.default.createDirectory(
                        at: LibraryPackage(root: url).lockURL, withIntermediateDirectories: false)
                }
            }
        }
        #expect(!Self.isThere(url))
        try await Self.create(url) { _ in }.close()
    }

    /// The folder can be made and nothing in it: here since a path in it would be too long.
    @Test func nothingCanBeMadeInTheFolder() throws {
        let dir = try TempDir()
        // By its real path: a link in it (`/var`) counts with the length of what it leads to.
        let real = try #require(realpath(dir.url.path, nil))
        defer { free(real) }
        var parent = URL(filePath: String(cString: real), directoryHint: .isDirectory)
        let name = "T.squurllibrary"
        // The longest path has 1,023 bytes; "/originals" goes past that, the folder does not.
        while true {
            let left = 1_018 - parent.path.utf8.count - name.utf8.count - 2
            guard left > 0 else { break }
            parent.append(path: String(repeating: "a", count: min(left, 200)))
        }
        let url = parent.appending(path: name, directoryHint: .isDirectory)
        #expect(throws: CocoaError.self) { try Self.create(url) { _ in } }
        #expect(Self.isThere(parent))
        #expect(!Self.isThere(url))
    }

    /// Someone has the lock of what was begun: it stays.
    @Test func whatAnotherHasLockedStays() throws {
        let dir = try TempDir()
        let url = dir.libraryURL
        let other = Mutex<LibraryLock?>(nil)
        #expect(throws: StoreError.libraryLocked) {
            try Self.create(url) {
                $0.atCreateStep = { step in
                    guard step == .begun else { return }
                    other.withLock { $0 = try? LibraryLock.acquire(LibraryPackage(root: url)) }
                }
            }
        }
        #expect(other.withLock { $0 != nil })
        #expect(Self.isThere(LibraryPackage(root: url).manifestURL))
        other.withLock { $0?.release() }
    }

    /// Every row of every table, read from a copy of the database and its log.
    static func rows(_ library: URL, in dir: TempDir) throws -> [String] {
        let copy = dir.url.appending(path: "rows-\(UUID().uuidString).db")
        try DatabaseFiles.copy(LibraryPackage(root: library).databaseURL, to: copy)
        let queue = try DatabaseQueue(path: copy.path, configuration: .searchWords)
        defer { try? queue.close() }
        return try queue.read { db in
            let tables = try String.fetchAll(
                db,
                sql: """
                    SELECT name FROM sqlite_master
                    WHERE type = 'table' AND sql NOT LIKE 'CREATE VIRTUAL%' ORDER BY name
                    """)
            return try tables.flatMap { table in
                try Row.fetchAll(db, sql: "SELECT * FROM \(table.quotedDatabaseIdentifier)")
                    .map { "\(table) \($0.debugDescription)" }.sorted()
            }
        }
    }

    /// A library that was there and does not open for a full disk has every file afterwards, byte
    /// for byte, and every row: also when it fails as late as in a migration. (The database and its
    /// log are compared by their rows: SQLite may fold the one into the other as it closes them.)
    @Test(arguments: [false, true])
    func aLibraryThatWasThereKeepsEverything(_ inAMigration: Bool) async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        for seed in 1...3 as ClosedRange<UInt8> {
            _ = try await store.addItem(fromFile: try dir.png("\(seed).png", seed: seed))
        }
        try store.snapshot()
        try await store.close()
        // With the database: SQLite's index of the log, and the mark of a clean end.
        let apart: Set = ["squurl.db", "squurl.db-wal", "squurl.db-shm", "squurl.closed"]
        func files() throws -> [String: Data] {
            let names = try FileManager.default.subpathsOfDirectory(atPath: dir.libraryURL.path)
            return try names.reduce(into: [:]) { files, name in
                let url = dir.libraryURL.appending(path: name)
                guard !apart.contains(name),
                    try url.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile == true
                else { return }
                files[name] = try Data(contentsOf: url)
            }
        }
        let (before, rows) = (try files(), try Self.rows(dir.libraryURL, in: dir))
        #expect(before.count >= 6, "three pictures, a copy, the lock and library.json")
        #expect(rows.count > 20)

        var options = clock.options
        let full = DatabaseError(resultCode: .SQLITE_FULL)
        if inAMigration {
            options.extraMigrations = [("v-test", { _ in throw full })]
        } else {
            options.prepare = { _ in throw full }
        }
        #expect(throws: DatabaseError.self) {
            try LibraryStore.open(at: dir.libraryURL, options: options)
        }
        let after = try files()
        for (name, bytes) in before { #expect(after[name] == bytes, "\(name)") }
        #expect(try Self.rows(dir.libraryURL, in: dir) == rows)
        let again = try LibraryStore.open(at: dir.libraryURL, options: clock.options)
        #expect(try await again.queryLayout().total == 3)
        try await again.close()
    }
    /// Each migration is written by itself. When a later one fails, none of them stays, so the Squurl from
    /// before the update opens the library as it was. Also where the clock was ahead once, and all the copies
    /// that are kept from before a migration are newer than the one it is taken back with.
    @Test(arguments: [false, true])
    func aFailedMigrationTakesThoseBeforeItBack(wasAhead: Bool) async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        _ = try await store.addItem(fromFile: dir.png("a.png"), options: .init(title: "Teal chair"))
        if wasAhead {
            let year: TimeInterval = 365 * 86_400
            clock.advance(year)
            for _ in 0..<Snapshots.keptPerSafetyReason {
                clock.advance(1)
                try store.snapshot(reason: .premigration)
            }
            clock.advance(-year)
        }
        try await store.close()
        let rows = try Self.rows(dir.libraryURL, in: dir)

        var options = clock.options
        let first = "UPDATE items SET title = 'Another'; CREATE TABLE extra (n INTEGER)"
        options.extraMigrations = [
            ("v-first", { try $0.execute(sql: first) }),
            ("v-second", { _ in throw DatabaseError(resultCode: .SQLITE_FULL) }),
        ]
        for _ in 0..<2 {
            clock.advance(60)
            #expect(throws: DatabaseError.self) {
                try LibraryStore.open(at: dir.libraryURL, options: options)
            }
            #expect(try Self.rows(dir.libraryURL, in: dir) == rows)
        }
        let before = try LibraryStore.open(at: dir.libraryURL, options: clock.options)
        #expect(try await before.queryLayout().total == 1)
        try await before.close()

        // And once nothing is in its way, the update goes through.
        options.extraMigrations[1] = ("v-second", { _ in })
        let after = try LibraryStore.open(at: dir.libraryURL, options: options)
        let title = try await after.pool.read { db in
            try String.fetchOne(db, sql: "SELECT title FROM items")
        }
        #expect(title == "Another")
        try await after.close()
    }
}
