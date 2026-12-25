import Foundation
import GRDB
import SquurlModels
import Testing

@testable import SquurlStore

/// A value of another type than its column says ends whoever reads it. A person's own library that holds
/// one is mended as it opens after Squurl did not end as it should, in a copy, and what was there stays.
@Suite struct ValuesMendedTests {
    typealias Made = SearchIndexAgainTests

    /// A closed library with one item, changed by hand, and closed as an end in the middle leaves it.
    static func broken(_ dir: TempDir, _ clock: TestClock, _ sql: String) async throws
        -> LibraryPackage
    {
        let package = try await Made.made(dir, clock)
        try Made.change(package, sql)
        try FileManager.default.removeItem(at: package.cleanCloseURL)
        return package
    }

    /// What the copy that was kept holds.
    static func kept<T>(_ package: LibraryPackage, _ name: String?, _ read: (Database) throws -> T)
        throws -> T
    {
        let url = package.snapshotsURL.appending(path: try #require(name))
        let queue = try DatabaseQueue(path: url.path, configuration: .searchWords)
        defer { try? queue.close() }
        return try queue.read(read)
    }

    /// The columns of the one row there is, as SQL writes them.
    static func row(_ store: LibraryStore, _ columns: [String], from: String = "items") async throws
        -> [String]
    {
        try await store.pool.read { db in
            try columns.map { column in
                try String.fetchOne(db, sql: "SELECT quote(\(column)) FROM \(from)") ?? "no row"
            }
        }
    }

    static func epoch(_ package: LibraryPackage) throws -> String? {
        let queue = try DatabaseQueue(
            path: package.databaseURL.path, configuration: .searchWords)
        defer { try? queue.close() }
        return try queue.read { db in
            try String.fetchOne(db, sql: "SELECT value FROM settings WHERE key = 'feed.epoch'")
        }
    }

    /// Nothing is lost where the value can be read all the same.
    @Test func whatCanBeReadIsReadAsWhatItShouldBe() async throws {
        let dir = try TempDir()
        let clock = TestClock(Date())
        let package = try await Self.broken(
            dir, clock,
            """
            UPDATE items SET title = CAST('Yellow lamp' AS BLOB), width = CAST(' 640' AS BLOB),
                height = 479.6, duration = CAST('1.5' AS BLOB)
            """)
        let before = try Self.epoch(package)

        let store = try LibraryStore.open(at: package.root, options: clock.options)
        #expect(
            try await Self.row(store, ["title", "width", "height", "duration"])
                == ["'Yellow lamp'", "640", "480", "1.5"])
        let mended = try #require(try await store.mended())
        #expect((mended.read, mended.lost) == (4, 0))
        // It is found by its words, and whoever follows the feed reads everything again.
        let found = try await store.pool.read { db in
            try Int.fetchOne(
                db, sql: "SELECT count(*) FROM item_search WHERE item_search MATCH 'yellow'")
        }
        #expect(found == 1)
        try await store.close()
        #expect(try Self.epoch(package) != before)
        // The library as it was is there.
        let was = try Self.kept(package, mended.kept) { db in
            try String.fetchAll(db, sql: "SELECT typeof(title) FROM items")
        }
        #expect(was == ["blob"])
    }

    /// Runs `sql` while the table of the items says something else of some of its columns.
    static func change(
        _ package: LibraryPackage, whileItSays others: [(own: String, other: String)], _ sql: String
    ) throws {
        let words = others.reduce("sql") { "replace(\($0), '\($1.own)', '\($1.other)')" }
        try Made.changeWithTool(
            package.databaseURL,
            """
            CREATE TABLE was AS SELECT sql FROM sqlite_master WHERE name = 'items';
            PRAGMA writable_schema = ON;
            UPDATE sqlite_master SET sql = \(words) WHERE name = 'items';
            PRAGMA writable_schema = RESET;
            \(sql);
            PRAGMA writable_schema = ON;
            UPDATE sqlite_master SET sql = (SELECT sql FROM was) WHERE name = 'items';
            PRAGMA writable_schema = RESET;
            DROP TABLE was;
            """)
    }

    /// SQLite's own check finds these two, also in a library that was closed as it should be.
    @Test(arguments: [false, true])
    func whatSQLiteSeesItselfIsNoDamage(wasClosed: Bool) async throws {
        let dir = try TempDir()
        let clock = TestClock(Date())
        let package = try await Made.made(dir, clock)
        try Self.change(
            package,
            whileItSays: [
                ("width INTEGER", "width TEXT"), ("added_at INTEGER NOT NULL", "added_at INTEGER"),
            ], "UPDATE items SET width = '640', added_at = NULL")
        // The check of the day is due.
        clock.advance(25 * 3600)
        if !wasClosed { try FileManager.default.removeItem(at: package.cleanCloseURL) }

        let store = try LibraryStore.open(at: package.root, options: clock.options)
        let row = try await Self.row(store, ["width", "id", "added_at"])
        let id = try #require(ItemID(row[1].trimmingCharacters(in: ["'"])))
        let added = try #require(id.date).millis
        #expect(row[0] == "640" && row[2] == "\(added)")
        let mended = try #require(try await store.mended())
        #expect((mended.read, mended.reset, mended.removed) == (1, 1, 0))
        #expect(
            try Self.kept(package, mended.kept) { db in
                try String.fetchAll(db, sql: "SELECT typeof(width) || typeof(added_at) FROM items")
            } == ["textnull"])
        try await store.close()
    }

    /// As many of them as SQLite would name at most do not hide what is damage.
    @Test func whatIsDamageIsNotHiddenByThem() async throws {
        let dir = try TempDir()
        let clock = TestClock(Date())
        let package = try await Made.made(dir, clock)
        try Made.changeWithTool(
            package.databaseURL,
            """
            CREATE TABLE last (n INTEGER);
            INSERT INTO last VALUES (1);
            PRAGMA writable_schema = ON;
            UPDATE sqlite_master SET sql = 'CREATE TABLE last (n INTEGER CHECK (n > 1))'
            WHERE name = 'last';
            PRAGMA writable_schema = RESET;
            CREATE TABLE extra (n TEXT);
            INSERT INTO extra WITH RECURSIVE c(x) AS (SELECT 1 UNION SELECT x + 1 FROM c WHERE x < 200)
            SELECT x FROM c;
            PRAGMA writable_schema = ON;
            UPDATE sqlite_master SET sql = 'CREATE TABLE extra (n INTEGER)' WHERE name = 'extra';
            PRAGMA writable_schema = RESET;
            """)
        let queue = try DatabaseQueue(
            path: package.databaseURL.path, configuration: .searchWords)
        defer { try? queue.close() }
        #expect(throws: StoreError.self) { try queue.unsafeRead(LibraryStore.check) }
    }

    /// What cannot be read is left out, and the row stays: with nothing, with what its column has by
    /// itself, or with what stands for it.
    @Test func whatCannotBeReadIsLeftOutAndTheRestStays() async throws {
        let dir = try TempDir()
        let clock = TestClock(Date())
        let store = try makeStore(dir, clock: clock)
        let id = try await store.addItem(
            fromFile: dir.png("a.png"), options: .init(title: "Teal chair", note: "By the window")
        ).itemID
        let shelf = try await store.createCollection(named: "Chairs")
        try await store.addItems([id], to: shelf)
        try await store.close()
        let package = LibraryPackage(root: dir.libraryURL)
        try Made.change(
            package,
            """
            UPDATE items SET title = x'FF', view_count = x'FF', added_at = 'soon', rev = x'FF';
            UPDATE collections SET name = x'C328';
            UPDATE collection_items SET position = 'first';
            """)
        try FileManager.default.removeItem(at: package.cleanCloseURL)

        let opened = try LibraryStore.open(at: package.root, options: clock.options)
        let added = try #require(id.date).millis
        #expect(
            try await Self.row(opened, ["title", "note", "view_count", "added_at", "rev"])
                == ["NULL", "'By the window'", "0", "\(added)", "0"])
        #expect(try await Self.row(opened, ["name"], from: "collections") == ["'Untitled'"])
        #expect(try await Self.row(opened, ["position"], from: "collection_items") == ["0.0"])
        let mended = try #require(try await opened.mended())
        #expect((mended.read, mended.reset, mended.removed) == (0, 6, 0))
        try await opened.close()
    }

    /// A row that is nothing without the value goes, with what belongs to it, and stays in the copy.
    @Test func aRowThatCannotStandWithoutItGoes() async throws {
        let dir = try TempDir()
        let clock = TestClock(Date())
        let store = try makeStore(dir, clock: clock)
        var ids: [ItemID] = []
        for name in ["a", "b"] {
            ids.append(
                try await store.addItem(
                    fromFile: dir.png("\(name).png", width: name == "a" ? 3 : 5),
                    options: .init(title: name)
                ).itemID)
        }
        _ = try await store.addTag(named: "teal", to: ids)
        try await store.close()
        let package = LibraryPackage(root: dir.libraryURL)
        try Made.change(package, "UPDATE items SET kind = x'FF' WHERE title = 'a'")
        try FileManager.default.removeItem(at: package.cleanCloseURL)

        let opened = try LibraryStore.open(at: package.root, options: clock.options)
        let (titles, tagged, orphans) = try await opened.pool.read { db in
            (
                try String.fetchAll(db, sql: "SELECT title FROM items"),
                try Int.fetchOne(db, sql: "SELECT count(*) FROM item_tags"),
                try Row.fetchAll(db, sql: "PRAGMA foreign_key_check").count
            )
        }
        #expect(titles == ["b"] && tagged == 1 && orphans == 0)
        let mended = try #require(try await opened.mended())
        #expect((mended.read, mended.reset, mended.removed) == (0, 0, 1))
        #expect(
            try Self.kept(package, mended.kept) { db in
                try String.fetchAll(db, sql: "SELECT title FROM items ORDER BY title")
            } == ["a", "b"])
        // It is said until the person was told, and not again.
        try await opened.close()
        let again = try LibraryStore.open(at: package.root, options: clock.options)
        #expect(try await again.mended() == mended)
        try await again.forgetMended()
        #expect(try await again.mended() == nil)
        try await again.close()
    }

    /// Every table we have, in a library of every version, whatever the version made of it.
    @Test func anyTableOfAnyVersionIsMended() async throws {
        let names = try FileManager.default.contentsOfDirectory(
            atPath: FixtureLibraryTests.fixtures.path
        ).filter { !$0.hasPrefix(".") }
        for name in names {
            let dir = try TempDir()
            let clock = TestClock(Date())
            let package = try Made.copy(ofFixture: name, in: dir)
            let queue = try DatabaseQueue(
                path: package.databaseURL.path, configuration: .searchWords)
            let tables = try await queue.writeWithoutTransaction { db in
                // A fault of a disk asks nobody either.
                try db.execute(sql: "PRAGMA foreign_keys = OFF")
                let tables = try String.fetchAll(
                    db,
                    sql: """
                        SELECT name FROM sqlite_master WHERE type = 'table'
                        AND sql NOT LIKE 'CREATE VIRTUAL TABLE %' AND name NOT LIKE 'sqlite_%'
                        AND name <> 'grdb_migrations'
                        """
                ).filter { !LibraryStore.searchTables.contains($0) }
                for table in tables {
                    // A value that is no part of the key and has no index of its own to upset.
                    for column in try db.columns(in: table).map(TypedColumn.init)
                    where !column.isKey && column.name != "id" && column.kind != nil {
                        try? db.execute(
                            sql: """
                                UPDATE \(table) SET \(column.name) = x'FFFE'
                                WHERE rowid = (SELECT min(rowid) FROM \(table))
                                """)
                    }
                }
                return tables
            }
            try queue.close()
            try? FileManager.default.removeItem(at: package.cleanCloseURL)
            #expect(tables.count > 10)
            let store = try LibraryStore.open(at: package.root, options: clock.options)
            let left = try await store.pool.read(LibraryStore.tablesOfMixedValues)
            #expect(left.isEmpty, "\(name)")
            #expect(try await store.mended() != nil, "\(name)")
            try await store.close()
        }
    }

    /// Which migrations ran is no place to guess: one that runs twice is worse than a copy.
    @Test func whatSaysWhichMigrationsRanIsNotGuessedAt() async throws {
        let dir = try TempDir()
        let clock = TestClock(Date())
        let package = try await Self.broken(
            dir, clock,
            """
            UPDATE grdb_migrations SET identifier = CAST(identifier AS BLOB)
            WHERE identifier = 'v21_details'
            """)
        let copy = Snapshot(
            url: package.databaseURL, date: clock.now, reason: .manual)
        #expect(!LibraryStore.snapshotPassesCheck(copy))
        for _ in 0..<2 {
            #expect(
                throws: StoreError.integrityCheckFailed([
                    "values of another type in grdb_migrations"
                ])
            ) {
                try LibraryStore.open(at: package.root, options: clock.options)
            }
        }
    }

    /// Copies go on being made and offered, and one that comes back is mended on the way.
    @Test func aCopyThatHoldsOneIsACopyLikeAnyOther() async throws {
        let dir = try TempDir()
        let clock = TestClock(Date())
        let package = try await Made.made(dir, clock)
        try Made.change(package, "UPDATE items SET title = x'FF', note = CAST('Oak' AS BLOB)")
        let store = try LibraryStore.open(at: package.root, options: clock.options)
        let copy = try store.snapshot(reason: .daily)
        try await store.close()
        #expect(LibraryStore.snapshotPassesCheck(copy))
        try LibraryStore.restore(libraryAt: package.root, from: copy, now: clock.now)
        let opened = try LibraryStore.open(at: package.root, options: clock.options)
        #expect(try await Self.row(opened, ["title", "note"]) == ["NULL", "'Oak'"])
        let mended = try #require(try await opened.mended())
        #expect((mended.read, mended.reset, mended.kept) == (1, 1, copy.url.lastPathComponent))
        try await opened.close()
    }

    /// A change notes what was there before it, whatever that was.
    @Test func whatAChangeTookThePlaceOfDoesNotComeBack() async throws {
        let dir = try TempDir()
        let clock = TestClock(Date())
        let package = try await Made.made(dir, clock)
        try Made.change(package, "UPDATE items SET title = x'FF'")
        let store = try LibraryStore.open(at: package.root, options: clock.options)
        let id = try await store.pool.read { db in
            ItemID(try #require(try String.fetchOne(db, sql: "SELECT id FROM items")))
        }
        try await store.updateItem(try #require(id), ItemPatch(title: .set("Oak table")))
        let change = try #require(try await store.activity(limit: 1).first)
        await #expect(
            throws: StoreError.undoConflict("a value in items could not be read any more")
        ) { try await store.undo(change.id) }
        #expect(try await Self.row(store, ["title"]) == ["'Oak table'"])
        try await store.close()
    }

    /// The journal of an earlier change can name what the library held then.
    @Test func anUndoWritesNoSuchValueBack() async throws {
        let dir = try TempDir()
        let clock = TestClock(Date())
        let store = try makeStore(dir, clock: clock)
        let id = try await store.addItem(fromFile: dir.png("a.png")).itemID
        try await store.pool.write { db in
            for (column, value) in [
                ("title", SQLValue.blob(Data([0xFF]))), ("width", .text("wide")),
                ("width", .real(1.5)),
                ("kind", .null),
            ] {
                let key: SQLRow = ["id": .text(id.rawValue)]
                var tx = WriteTx(
                    db: db, activityID: .generate(), client: store.appClientID,
                    now: clock.now.millis)
                tx.checkExpectations = true
                #expect(throws: StoreError.self, "\(column)") {
                    try tx.apply(
                        .update(table: "items", key: key, set: [column: value], expect: [:]))
                }
            }
            let types = try String.fetchOne(
                db, sql: "SELECT typeof(title) || typeof(width) || typeof(kind) FROM items")
            #expect(types == "nullintegertext")
        }
        try await store.close()
    }

    /// A tag is found by a key made of its name, so one goes by the other.
    @Test func aTagKeepsBeingFoundByItsName() async throws {
        let dir = try TempDir()
        let clock = TestClock(Date())
        let store = try makeStore(dir, clock: clock)
        let id = try await store.addItem(fromFile: dir.png("a.png")).itemID
        let tag = try await store.addTag(named: "Teal", to: [id])
        try await store.close()
        let package = LibraryPackage(root: dir.libraryURL)
        try Made.change(package, "UPDATE tags SET name = CAST(name AS BLOB), name_key = x'FF'")
        try FileManager.default.removeItem(at: package.cleanCloseURL)
        let opened = try LibraryStore.open(at: package.root, options: clock.options)
        #expect(try await opened.addTag(named: "teal", to: [id]) == tag)
        try await opened.close()
    }

    /// Squurl never reads such a table, so nothing in it can end the app.
    @Test func whatATableThatIsNotOursHoldsIsLeftAsItIs() async throws {
        let dir = try TempDir()
        let clock = TestClock(Date())
        let package = try await Self.broken(
            dir, clock, "CREATE TABLE extra (n INTEGER); INSERT INTO extra VALUES ('many')")
        let store = try LibraryStore.open(at: package.root, options: clock.options)
        #expect(try await store.mended() == nil)
        #expect(try await Self.row(store, ["n"], from: "extra") == ["'many'"])
        #expect(LibraryStore.snapshotPassesCheck(try store.snapshot(reason: .daily)))
        try await store.close()
    }

    /// Nothing is looked at, and nothing written, where Squurl ended as it should.
    @Test func aLibraryThatWasClosedIsLeftAsItIs() async throws {
        let dir = try TempDir()
        let clock = TestClock(Date())
        let package = try await Made.made(dir, clock)
        let store = try LibraryStore.open(at: package.root, options: clock.options)
        #expect(try await store.mended() == nil)
        try await store.close()
        #expect(try LibraryStore.snapshots(libraryAt: package.root).isEmpty)
    }
}
