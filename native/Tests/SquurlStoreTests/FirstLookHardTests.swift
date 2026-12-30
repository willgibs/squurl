import Foundation
import GRDB
import SquurlTestKit
import Testing

@testable import SquurlStore

/// What a library can hold that is odd and no reason to keep a person out of it, and what the first
/// look (`OpenOptions.firstLook`) has to see all the same.
@Suite struct FirstLookHardTests {
    static var files: FileManager { .default }

    static func made(_ dir: TempDir, _ clock: TestClock) async throws -> LibraryPackage {
        try await SearchIndexAgainTests.made(dir, clock)
    }

    static func read<T: Sendable>(
        _ package: LibraryPackage, _ options: LibraryStore.OpenOptions,
        _ body: @Sendable @escaping (Database) throws -> T
    ) async throws -> T {
        try await SearchIndexAgainTests.read(package, options, body)
    }

    // MARK: A person's own

    /// The database is damaged and the copies are what is left. Each holds what the library held.
    @Test(arguments: [
        "CREATE INDEX extra ON items(title)", "CREATE TABLE extra (id TEXT)",
        "CREATE VIEW extra AS SELECT id FROM items",
    ])
    func aCopyOfALibraryWithSomethingExtraComesBack(_ sql: String) async throws {
        let dir = try TempDir()
        let clock = TestClock(Date())
        let package = try await Self.made(dir, clock)
        try FirstLookTests.change(package, sql)
        let store = try LibraryStore.open(at: package.root, options: clock.options)
        let copy = try store.snapshot(reason: .daily)
        try await store.close()
        DatabaseFiles.remove(package.databaseURL)
        try Data(repeating: 0x5A, count: 8192).write(to: package.databaseURL)

        #expect(LibraryStore.snapshotPassesCheck(copy))
        try LibraryStore.restore(libraryAt: package.root, from: copy, now: clock.now)
        let titles = try await Self.read(package, clock.options) { db in
            try String.fetchAll(db, sql: "SELECT title FROM items")
        }
        #expect(titles == ["Teal chair"])
    }

    /// In a chosen library too a search index that disagrees is made again, and refuses nothing.
    @Test(arguments: SearchIndexAgainTests.Disagreement.allCases)
    func aSearchIndexThatDisagreesIsNoReason(
        _ disagreement: SearchIndexAgainTests.Disagreement
    ) async throws {
        let dir = try TempDir()
        let clock = TestClock(Date())
        let package = try await Self.made(dir, clock)
        try disagreement.make(package)
        let found = try await Self.read(package, FirstLookTests.options(clock)) { db in
            try Int.fetchOne(
                db, sql: "SELECT count(*) FROM item_search WHERE item_search MATCH 'chair'")
        }
        #expect(found == 1)
        #expect(try FirstLookTests.open(package.root) == nil)
    }

    /// One version at a time, each by a Squurl of its own, as years of updates make it.
    @Test func oneThatWasMigratedStepByStepHoldsNothingStrange() throws {
        let dir = try TempDir()
        let path = dir.url.appending(path: "steps.db").path
        for step in Schema.migrator().migrations {
            let queue = try DatabaseQueue(path: path, configuration: .searchWords)
            try Schema.migrator().migrate(queue, upTo: step)
            let strange = try queue.read { db in try LibraryStore.strangeObjects(db) }
            #expect(strange.isEmpty, "\(step): \(strange)")
            try queue.close()
        }
    }

    /// Whoever opens it tells a person what to allow, and not that there is no library.
    @Test func whatMayNotBeReadIsToldFromWhatIsNoLibrary() async throws {
        let dir = try TempDir()
        let package = try await Self.made(dir, TestClock(Date()))
        #expect(chmod(package.manifestURL.path, 0) == 0)
        let error = #expect(throws: CocoaError.self) {
            try LibraryPackage.read(package.manifestURL, maxBytes: 1024)
        }
        #expect(error?.code == .fileReadNoPermission)
    }

    // MARK: Theirs, in another place

    /// It says that it was closed as it should be, whoever had it meanwhile.
    @Test func whatIsOnlyBrokenInOneOfTheirsIsMended() async throws {
        let dir = try TempDir()
        let clock = TestClock(Date())
        let package = try await Self.made(dir, clock)
        try FirstLookTests.change(package, "UPDATE items SET note = x'FF'")
        try FirstLookTests.expectRefused(dir, package, "a stranger's") {
            if case .integrityCheckFailed = $0 { true } else { false }
        }
        let store = try LibraryStore.open(
            at: package.root, options: FirstLookTests.options(clock, .own))
        #expect(try await store.mended()?.reset == 1)
        try await store.close()
    }

    @Test(arguments: [
        """
        CREATE TRIGGER extra AFTER UPDATE ON items BEGIN
            UPDATE items SET note = '' WHERE id = NEW.id; END
        """, "CREATE VIEW extra AS SELECT id FROM items",
    ])
    func whatCouldDoSomethingInOneOfTheirsKeepsItClosed(_ sql: String) async throws {
        let dir = try TempDir()
        let clock = TestClock(Date())
        let package = try await Self.made(dir, clock)
        let store = try LibraryStore.open(at: package.root, options: clock.options)
        let plain = try store.snapshot(reason: .manual)
        try await store.pool.write { db in try db.execute(sql: sql) }
        clock.advance(60)
        let holds = try store.snapshot(reason: .manual)
        try await store.close()
        #expect(throws: StoreError.self) {
            try LibraryStore.open(
                at: package.root, options: FirstLookTests.options(clock, .own))
        }
        // A copy can hold it too, and takes the database's place with a write.
        #expect(LibraryStore.holdsOnlyOurs(plain))
        #expect(!LibraryStore.holdsOnlyOurs(holds))
    }

    /// A copy that is only broken holds nothing that is not ours.
    @Test func aCopyIsAskedOnlyWhoseItIs() async throws {
        let dir = try TempDir()
        let clock = TestClock(Date())
        let package = try await Self.made(dir, clock)
        try FirstLookTests.change(package, "UPDATE items SET note = x'FF'")
        let kept = Snapshot(
            url: try Snapshots.keepRaw(package, now: clock.now), date: clock.now,
            reason: .prerestore)
        #expect(LibraryStore.holdsOnlyOurs(kept))
        try Data(repeating: 0x5A, count: 8192).write(to: kept.url)
        #expect(!LibraryStore.holdsOnlyOurs(kept))
    }

    // MARK: What the look has to see

    /// SQLite's quick check does not compare an index with its table, and a query can be answered from
    /// the index alone: a value of another type there would end the app like one in the table.
    @Test func whatAnIndexSaysIsMadeAnew() async throws {
        let dir = try TempDir()
        let clock = TestClock(Date())
        let package = try await Self.made(dir, clock)
        let index = "items_library_added"
        let words = "ON items(added_at, id) WHERE trashed_at IS NULL AND hidden_at IS NULL"
        func say(_ text: String) -> String {
            """
            PRAGMA writable_schema = ON;
            UPDATE sqlite_master SET sql = 'CREATE INDEX \(index) \(text)' WHERE name = '\(index)';
            PRAGMA writable_schema = RESET;
            """
        }
        let other = words.replacing("added_at,", with: "CAST(added_at AS BLOB),")
        try FirstLookTests.changeWithTool(
            package.databaseURL, say(other) + "\nREINDEX \(index);\n" + say(words))

        let types = try await Self.read(package, FirstLookTests.options(clock)) { db in
            try String.fetchAll(
                db,
                sql: """
                    SELECT typeof(added_at) FROM items INDEXED BY items_library_added
                    WHERE trashed_at IS NULL AND hidden_at IS NULL
                    """)
        }
        #expect(types == ["integer"])
    }

    /// Most disks take one for the other, so the link is what would be opened.
    @Test(arguments: [
        ("Squurl.db", "squurl.db"), ("SQUURL.LOCK", "squurl.lock"),
        ("Library.json", "library.json"), ("\u{17F}quurl.db", "squurl.db"),
    ])
    func aLinkInThePlaceOfAFileOfOursIsSeenHoweverItIsSpelled(
        _ name: String, _ own: String
    ) async throws {
        let dir = try TempDir()
        let package = try await Self.made(dir, TestClock(Date()))
        let place = package.root.appending(path: own)
        let moved = package.originalsURL.appending(path: "kept")
        try Self.files.moveItem(at: place, to: moved)
        try Self.files.createSymbolicLink(
            at: package.root.appending(path: name), withDestinationURL: moved)
        // On a disk that tells them apart nothing of ours is there.
        guard Self.files.fileExists(atPath: place.path) else { return }
        try FirstLookTests.expectRefused(dir, package, name) { $0 == .leadsOut(own) }
    }

    /// What was written last lies in the log beside the database, and nothing of it is moved.
    @Test func whatTheLogAloneHoldsIsSeen() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir, clock: TestClock(Date()))
        try await store.pool.write { db in try db.execute(sql: "CREATE VIEW extra AS SELECT 1") }
        let left = dir.url.appending(path: "Left.squurllibrary", directoryHint: .isDirectory)
        try Self.files.copyItem(at: dir.libraryURL, to: left)
        try await store.close()
        let package = LibraryPackage(root: left)
        try? Self.files.removeItem(atPath: package.databaseURL.path + "-shm")
        #expect(Self.files.fileExists(atPath: package.databaseURL.path + "-wal"))
        try FirstLookTests.expectRefused(dir, package, "in the log")
    }

    /// Swift takes some characters for others that SQLite reads as part of a name.
    @Test func aStatementIsComparedByItsBytes() {
        #expect(SchemaObject.words(of: "a \u{37E} b") != SchemaObject.words(of: "a ; b"))
        #expect(SchemaObject.words(of: "'\u{212A}'") != SchemaObject.words(of: "'K'"))
        #expect(SchemaObject.words(of: "\"\u{E9}\"") == SchemaObject.words(of: "\u{E9}"))
        // A name in one, a number in the other.
        #expect(
            SchemaObject.words(of: "DEFAULT \"true\"") != SchemaObject.words(of: "DEFAULT TRUE"))
    }
}
