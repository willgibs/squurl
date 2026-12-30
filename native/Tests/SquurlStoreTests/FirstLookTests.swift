import Foundation
import GRDB
import SquurlTestKit
import Testing

@testable import SquurlStore

/// A library somebody chose is looked at before the first write (`OpenOptions.firstLook`). First that
/// nobody is kept out of a library of their own, whatever it has been through.
@Suite struct FirstLookTests {
    static var files: FileManager { .default }

    static func options(
        _ clock: TestClock = TestClock(Date()), _ look: LibraryStore.FirstLook = .stranger
    ) -> LibraryStore.OpenOptions {
        var options = clock.options
        options.firstLook = look
        return options
    }

    /// Opens it as a chosen one, and says what kept it closed.
    @discardableResult
    static func open(_ url: URL) throws -> StoreError? {
        do {
            let store = try LibraryStore.open(at: url, options: options())
            #expect(store.ranIntegrityCheck)
            try store.close()
            return nil
        } catch let error as StoreError {
            return error
        }
    }

    static func copy(ofFixture name: String, in dir: TempDir) throws -> LibraryPackage {
        try files.copyItem(
            at: FixtureLibraryTests.fixtures.appending(path: "\(name)/Fixture.squurllibrary"),
            to: dir.libraryURL)
        return LibraryPackage(root: dir.libraryURL)
    }

    static func change(_ package: LibraryPackage, _ sql: String) throws {
        try SearchIndexAgainTests.change(package, sql)
    }

    static func changeWithTool(_ database: URL, _ sql: String) throws {
        try SearchIndexAgainTests.changeWithTool(database, sql)
    }

    static func tool(_ path: String, _ arguments: [String], input: Data? = nil) throws -> Data {
        try SearchIndexAgainTests.tool(path, arguments, input: input)
    }

    // MARK: A person's own

    @Test func aLibraryOfEveryVersionOpens() throws {
        let names = try Self.files.contentsOfDirectory(
            atPath: FixtureLibraryTests.fixtures.path
        ).filter { !$0.hasPrefix(".") }
        #expect(names.count >= 8)
        for name in names {
            let dir = try TempDir()
            let package = try Self.copy(ofFixture: name, in: dir)
            #expect(try Self.open(package.root) == nil, "\(name)")
            // And once it is migrated to today.
            #expect(try Self.open(package.root) == nil, "\(name), migrated")
        }
    }

    @Test func oneThatWasNotClosedOpens() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        _ = try await store.addItem(
            fromFile: dir.png("a.png"), options: .init(title: "In the log alone"))
        let left = dir.url.appending(path: "Left.squurllibrary", directoryHint: .isDirectory)
        try Self.files.copyItem(at: dir.libraryURL, to: left)
        try await store.close()
        let package = LibraryPackage(root: left)
        #expect(Self.files.fileExists(atPath: package.databaseURL.path + "-wal"))
        for suffix in ["", "-shm"] {
            if !suffix.isEmpty {
                try? Self.files.removeItem(atPath: package.databaseURL.path + suffix)
            }
            let again = dir.url.appending(path: "Again\(suffix).squurllibrary")
            try Self.files.copyItem(at: left, to: again)
            let opened = try LibraryStore.open(at: again, options: Self.options())
            let titles = try await opened.pool.read { db in
                try String.fetchAll(db, sql: "SELECT title FROM items")
            }
            #expect(titles == ["In the log alone"])
            try await opened.close()
        }
    }

    @Test func oneThatWasBroughtBackFromACopyOpens() async throws {
        let dir = try TempDir()
        let clock = TestClock(Date())
        let store = try makeStore(dir, clock: clock)
        _ = try await store.addItem(fromFile: dir.png("a.png"))
        let copy = try store.snapshot(reason: .daily)
        try await store.close()
        try LibraryStore.restore(libraryAt: dir.libraryURL, from: copy, now: clock.now)
        #expect(try Self.open(dir.libraryURL) == nil)

        // The same, cut short before the copy had the database's place.
        struct Ended: Error {}
        let package = LibraryPackage(root: dir.libraryURL)
        #expect(throws: Ended.self) {
            try LibraryStore.restore(libraryAt: dir.libraryURL, from: copy, now: clock.now) {
                if Self.files.fileExists(atPath: package.restoredURL.path) { throw Ended() }
            }
        }
        #expect(LibraryStore.isRestoreWaiting(package))
        #expect(try Self.open(dir.libraryURL) == nil)
    }

    /// What SQLite's own tools leave: other places for everything, what `ANALYZE` counted, and a
    /// table for the rows whose own table was lost.
    @Test func oneThatSQLiteRepairedOpens() throws {
        let dir = try TempDir()
        let package = try Self.copy(ofFixture: "details-2026-12", in: dir)
        try Self.change(package, "REINDEX; VACUUM; ANALYZE;")
        #expect(try Self.open(package.root) == nil)

        for losesATable in [false, true] {
            let dir = try TempDir()
            let package = try Self.copy(ofFixture: "details-2026-12", in: dir)
            if losesATable {
                try Self.changeWithTool(
                    package.databaseURL,
                    """
                    PRAGMA writable_schema = ON;
                    DELETE FROM sqlite_master WHERE name = 'item_text';
                    """)
            }
            let shell = "/usr/bin/sqlite3"
            let recovered = try Self.tool(shell, [package.databaseURL.path, ".recover"])
            #expect(recovered.count > 10_000)
            DatabaseFiles.remove(package.databaseURL)
            _ = try Self.tool(shell, [package.databaseURL.path], input: recovered)
            let queue = try DatabaseQueue(
                path: package.databaseURL.path, configuration: .searchWords)
            let strange = try queue.read { db in try LibraryStore.strangeObjects(db) }
            #expect(strange.isEmpty, "\(strange)")
            try queue.close()
        }
    }

    @Test func aNewerOneIsRefusedAsNewer() throws {
        let dir = try TempDir()
        var options = TestClock(Date()).options
        options.extraMigrations = [
            (
                "v99_tomorrow",
                { db in
                    try db.execute(
                        sql: "CREATE TABLE tomorrow (id TEXT); CREATE VIEW v AS SELECT 1")
                }
            )
        ]
        try LibraryStore.create(at: dir.libraryURL, name: "Test", options: options).close()
        guard case .newerFormat = try Self.open(dir.libraryURL) else {
            Issue.record("not refused as newer")
            return
        }
    }

    /// A link that stays in the library, and a library that is itself reached by one.
    @Test func linksOfAPersonsOwnAreNoReason() throws {
        let dir = try TempDir()
        try makeStore(dir, clock: TestClock(Date())).close()
        let package = LibraryPackage(root: dir.libraryURL)
        try Self.files.createSymbolicLink(
            at: package.originalsURL.appending(path: "shots"),
            withDestinationURL: package.snapshotsURL)
        #expect(try Self.open(package.root) == nil)
        let link = dir.url.appending(path: "Linked.squurllibrary")
        try Self.files.createSymbolicLink(at: link, withDestinationURL: package.root)
        #expect(try Self.open(link) == nil)
    }

    // MARK: Somebody else's

    /// Opens it, expects `refusal`, and that nothing in the library or around it changed.
    static func expectRefused(
        _ dir: TempDir, _ package: LibraryPackage, _ what: String,
        _ refusal: (StoreError) -> Bool = { if case .notOurs = $0 { true } else { false } }
    ) throws {
        let before = try LinkedFolderTests.tree(dir.url)
        let error = try open(package.root)
        #expect(error.map(refusal) == true, "\(what): \(String(describing: error))")
        #expect(try LinkedFolderTests.tree(dir.url) == before, "\(what)")
    }

    @Test(arguments: [
        "CREATE TRIGGER extra AFTER INSERT ON activity BEGIN DELETE FROM tags; END",
        "CREATE VIEW extra AS SELECT * FROM items",
        "CREATE TABLE extra (id TEXT)",
        "CREATE TABLE lost_and_found (id TEXT)",
        "CREATE INDEX extra ON items(title)",
        "DROP INDEX changes_activity; CREATE INDEX changes_activity ON changes(seq)",
        "DROP TRIGGER item_details_insert; "
            + "CREATE TRIGGER item_details_insert AFTER INSERT ON item_details BEGIN SELECT 1; END",
        "ALTER TABLE tags ADD COLUMN extra TEXT",
    ])
    func whatOurMigrationsDoNotMakeKeepsItClosed(_ sql: String) throws {
        let dir = try TempDir()
        try makeStore(dir, clock: TestClock(Date())).close()
        let package = LibraryPackage(root: dir.libraryURL)
        try Self.change(package, sql)
        try Self.expectRefused(dir, package, sql)
        // One that is a person's own opens all the same, and the log hears how many there are.
        let store = try LibraryStore.open(at: package.root, options: TestClock(Date()).options)
        try store.close()
    }

    @Test func theLogHearsHowManyOnce() async throws {
        let dir = try TempDir()
        let clock = TestClock(Date())
        try await makeStore(dir, clock: clock).close()
        try Self.change(
            LibraryPackage(root: dir.libraryURL),
            "CREATE VIEW a AS SELECT 1; CREATE VIEW b AS SELECT 1; CREATE TABLE c (d)")
        let store = try LibraryStore.open(at: dir.libraryURL, options: clock.options)
        #expect(try await store.countStrangeObjects() == ["view": 2, "table": 1])
        #expect(try await store.countStrangeObjects() == nil)
        try await store.close()
    }

    @Test func whatIsNoFileOfItsOwnKeepsItClosed() throws {
        let cases: [(String, (LibraryPackage, URL) throws -> Void)] = [
            (
                "a link to a file outside",
                { package, outside in
                    try Self.files.createSymbolicLink(
                        at: package.originalsURL.appending(path: "a.png"),
                        withDestinationURL: outside)
                }
            ),
            (
                "a link to nowhere",
                { package, outside in
                    try Self.files.createSymbolicLink(
                        at: package.derivedURL.appending(path: "a"),
                        withDestinationURL: outside.appending(path: "nowhere"))
                }
            ),
            (
                "a folder deeper down",
                { package, outside in
                    try Self.files.createSymbolicLink(
                        at: package.originalsURL.appending(path: "2026"),
                        withDestinationURL: outside.deletingLastPathComponent())
                }
            ),
            (
                "the lock",
                { package, outside in
                    try Self.files.removeItem(at: package.lockURL)
                    try Self.files.createSymbolicLink(
                        at: package.lockURL,
                        withDestinationURL: outside.deletingLastPathComponent()
                            .appending(path: "new"))
                }
            ),
            (
                "the manifest",
                { package, _ in
                    let moved = package.originalsURL.appending(path: "library.json")
                    try Self.files.moveItem(at: package.manifestURL, to: moved)
                    try Self.files.createSymbolicLink(
                        at: package.manifestURL, withDestinationURL: moved)
                }
            ),
            (
                "what the look through it goes by",
                { package, _ in
                    try Self.files.createSymbolicLink(
                        at: package.damagedURL, withDestinationURL: package.manifestURL)
                }
            ),
            (
                "a pipe",
                { package, _ in
                    try Self.files.removeItem(at: package.manifestURL)
                    #expect(mkfifo(package.manifestURL.path, 0o600) == 0)
                }
            ),
        ]
        for (what, change) in cases {
            let dir = try TempDir()
            try makeStore(dir, clock: TestClock(Date())).close()
            let outside = dir.url.appending(path: "outside.txt")
            try Data("keep".utf8).write(to: outside)
            let package = LibraryPackage(root: dir.libraryURL)
            try change(package, outside)
            let error = try Self.open(package.root)
            switch error {
            case .notOurs where what == "a pipe": break
            // The person is told which.
            case .leadsOut(let path) where what != "a pipe" && !path.hasPrefix("/"): break
            default:
                Issue.record("\(what): \(String(describing: error))")
                continue
            }
            #expect(try Data(contentsOf: outside) == Data("keep".utf8))
            #expect(try Self.files.contentsOfDirectory(atPath: dir.url.path).count == 2, "\(what)")
        }
    }

    /// The library says itself that it was checked just now, and closed as it should be.
    @Test func whatItSaysOfItselfDoesNotCount() throws {
        let dir = try TempDir()
        let package = try Self.copy(ofFixture: "details-2026-12", in: dir)
        try Self.change(
            package,
            """
            INSERT OR REPLACE INTO settings (key, value, rev)
            VALUES ('integrity.checked_at', '\(Int(Date().timeIntervalSince1970 * 1000))', 0);
            PRAGMA journal_mode = DELETE;
            """)
        Self.files.createFile(atPath: package.cleanCloseURL.path, contents: nil)
        let queue = try DatabaseQueue(
            path: package.databaseURL.path, configuration: .searchWords)
        let (root, size) = try queue.read { db in
            (
                try Int.fetchOne(
                    db, sql: "SELECT rootpage FROM sqlite_master WHERE name = 'items'")!,
                try Int.fetchOne(db, sql: "PRAGMA page_size")!
            )
        }
        try queue.close()
        let file = try FileHandle(forWritingTo: package.databaseURL)
        try file.seek(toOffset: UInt64((root - 1) * size))
        try file.write(contentsOf: Data(repeating: 0xFF, count: 60))
        try file.close()
        try Self.expectRefused(dir, package, "damaged") {
            if case .integrityCheckFailed = $0 { true } else { false }
        }
    }

    /// SQLite calls it whole, and the first read of it would end the app.
    @Test(arguments: [
        "UPDATE items SET width = 'wide'", "UPDATE items SET height = 1.5",
        "UPDATE items SET title = x'FF'", "UPDATE activity SET inverse = x'FF'",
        "UPDATE settings SET value = x'FF' WHERE key = 'feed.epoch'",
        // One that breaks its column's rule, by a letter.
        "PRAGMA ignore_check_constraints = ON; UPDATE item_tags SET origin = 'usgr'",
    ])
    func aValueOfAnotherTypeKeepsItClosed(_ sql: String) throws {
        let dir = try TempDir()
        let package = try Self.copy(ofFixture: "details-2026-12", in: dir)
        #expect(try Self.open(package.root) == nil)
        try Self.change(package, sql)
        try Self.expectRefused(dir, package, sql) {
            if case .integrityCheckFailed = $0 { true } else { false }
        }
    }

    /// A change that waits beside the database would be played back only after the look.
    @Test func aChangeThatWaitsBesideTheDatabaseKeepsItClosed() throws {
        let dir = try TempDir()
        try makeStore(dir, clock: TestClock(Date())).close()
        let package = LibraryPackage(root: dir.libraryURL)
        try Data(repeating: 1, count: 1024).write(
            to: URL(filePath: package.databaseURL.path + "-journal"))
        try Self.expectRefused(dir, package, "journal") {
            if case .integrityCheckFailed = $0 { true } else { false }
        }
    }

    /// The database that a restore left waiting takes the place of the one that is there.
    @Test func whatIsAboutToBecomeTheDatabaseIsLookedAt() throws {
        let dir = try TempDir()
        let clock = TestClock(Date())
        let store = try makeStore(dir, clock: clock)
        let copy = try store.snapshot(reason: .daily)
        try store.close()
        let package = LibraryPackage(root: dir.libraryURL)
        let queue = try DatabaseQueue(path: copy.url.path, configuration: .searchWords)
        try queue.write { db in
            try db.execute(
                sql: "CREATE TRIGGER extra AFTER INSERT ON settings BEGIN DELETE FROM tags; END")
        }
        try queue.close()
        #expect(try Self.open(dir.libraryURL) == nil)

        // What lies beside the waiting file says nothing of it.
        try Self.files.copyItem(at: copy.url, to: package.restoredURL)
        try DatabaseFiles.setLastWritten(
            package.restoredURL,
            (DatabaseFiles.lastWritten(package.databaseURL) ?? 0) + 1_000_000_000)
        #expect(LibraryStore.isRestoreWaiting(package))
        try Self.expectRefused(dir, package, "waiting")
    }

    // MARK: Statements

    @Test func aStatementIsReadAsSQLiteReadsIt() {
        func words(_ sql: String) -> [String] { SchemaObject.words(of: sql) }
        #expect(
            words("CREATE TABLE \"tags\"(id TEXT, -- its id\n name TEXT)")
                == words("create table tags ( id text , /* a, b */ name text )"))
        #expect(words("DEFAULT 'A b'") == ["default", "'A b"])
        #expect(words("DEFAULT 'A b'") != words("DEFAULT 'a b'"))
        // Without its quotes each would be something else.
        for name in ["not", "a b", "(", "1a", ""] {
            #expect(words("\"\(name)\"") != words(name), "\(name)")
        }
        #expect(words("\"a\"\"b\"") == ["\"a\"b"])
        #expect(words("[a] `b`") == ["a", "b"])
        #expect(words("'") == ["'"] && words("/*").isEmpty && words("\"") == ["\""])
    }
}
