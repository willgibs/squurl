import Foundation
import GRDB
import SquurlModels
import SquurlTestKit
import Testing

@testable import SquurlStore

/// A fault of a disk asks no column what it holds. Whichever it meets, and whether it leaves another
/// type or another letter, the library opens, and what is whole is never touched.
@Suite struct EveryColumnMendedTests {
    typealias Made = SearchIndexAgainTests

    /// The one that needs no migration any more.
    static let newest = "hidden-2026-12"
    static var fixtures: [String] {
        get throws {
            try FileManager.default.contentsOfDirectory(
                atPath: FixtureLibraryTests.fixtures.path
            ).filter { !$0.hasPrefix(".") }.sorted()
        }
    }

    /// Which migrations ran is not guessed at, and SQLite reads its own tables itself.
    private static func isNotAsked(_ table: String) -> Bool {
        table == "grdb_migrations" || table.hasPrefix("sqlite_")
    }

    // MARK: Faults

    enum Fault: String, CaseIterable {
        /// A value of another type than the column says.
        case type
        /// One of the right type that breaks the column's rule.
        case rule
    }

    /// The first row of a table, and how it is found.
    struct Spot {
        let table: String
        let place: String
        let arguments: StatementArguments

        init?(_ table: String, _ db: Database) throws {
            self.table = table
            let hasNoRowID = try Bool.fetchOne(
                db, sql: "SELECT wr FROM pragma_table_list(?)", arguments: [table])
            guard hasNoRowID == true else {
                place = "rowid = ?"
                guard
                    let id = try Int64.fetchOne(db, sql: "SELECT min(rowid) FROM \(table)")
                else { return nil }
                arguments = [id]
                return
            }
            let keys = try db.primaryKey(table)
            place = keys.columns.map { "\($0) = ?" }.joined(separator: " AND ")
            guard
                let row = try Row.fetchOne(
                    db, sql: "SELECT \(keys.columns.joined(separator: ", ")) FROM \(table)")
            else { return nil }
            arguments = StatementArguments(row.databaseValues)
        }

        /// False when the column cannot hold such a fault.
        func spoil(_ column: TypedColumn, _ fault: Fault, _ db: Database) throws -> Bool {
            let values =
                switch (fault, column.kind) {
                case (.type, .blob): ["'words'"]
                case (.type, _): ["x'FFFE'"]
                case (.rule, .text): ["''", "'usgr'"]
                case (.rule, _): ["-1", "9", "2000000"]
                }
            guard fault == .type || column.rule != nil else { return false }
            for value in values {
                do {
                    try db.execute(
                        sql: "UPDATE \(table) SET \(column.name) = \(value) WHERE \(place)",
                        arguments: arguments)
                } catch let error as DatabaseError where error.resultCode == .SQLITE_MISMATCH {
                    // The number of a row is nothing but a number.
                    return false
                }
                let isSpoilt = try Bool.fetchOne(
                    db,
                    sql: "SELECT EXISTS (SELECT 1 FROM \(table) WHERE \(column.isBroken ?? "0"))")
                if isSpoilt == true { return true }
            }
            return false
        }
    }

    /// Something in each table that the newest of the fixtures has nothing in.
    private static let more = """
        INSERT INTO item_media (item_id, idx, kind, path, width, rev)
            SELECT id, 0, 'image', 'a.png', 4, 1 FROM items LIMIT 1;
        INSERT INTO dismissed_social VALUES ('web', '1', 1, 1);
        INSERT INTO external_refs VALUES ('web', '1', 'item', 'itm_1', NULL, NULL, 1, 1, NULL);
        INSERT INTO pending_removals VALUES ('a', 1);
        INSERT INTO incoming VALUES ('a', 'b', 1, 'c');
        INSERT INTO jobs (kind, item_id, created_at, updated_at, rev)
            SELECT 'ingest.probe', id, 1, 1, 0 FROM items LIMIT 1;
        INSERT INTO item_details
            (id, item_id, x, y, w, h, words, made_by, created_at, updated_at, rev)
            SELECT 'det_01JD3R5V8Q2W6Y9Z0A1B2C3D4E', id, 1, 1, 5, 5, 'Grain', 'cli_1', 1, 1, 1 FROM items LIMIT 1;
        INSERT INTO searches VALUES ('sch_01JD3R5V8Q2W6Y9Z0A1B2C3D4E', 'Lamps', 1, 'lamp', '{}', NULL, 1, 1, 1);
        INSERT INTO models VALUES ('mdl_1', 'Feature print', '2', 1, 1, 1);
        INSERT INTO embeddings SELECT id, 'mdl_1', x'00000000', 1, 1 FROM items LIMIT 1;
        INSERT OR IGNORE INTO item_analysis (item_id, state, analyzed_at) SELECT id, 'done', 1 FROM items LIMIT 1;
        INSERT INTO item_text SELECT id, 'ocr', 'Kiln', NULL, 1, 1 FROM items LIMIT 1;
        """

    /// A closed fixture that is only read and rolled back here.
    private static func database(_ name: String, _ dir: TempDir) throws -> DatabaseQueue {
        let package = try Made.copy(ofFixture: name, in: dir)
        return try DatabaseQueue(path: package.databaseURL.path, configuration: .searchWords)
    }

    /// Runs `body` while the library has no triggers: a fault of a disk sets none off.
    private static func withoutTriggers<T>(_ db: Database, _ body: () throws -> T) throws -> T {
        let triggers = try Row.fetchAll(
            db, sql: "SELECT name, sql FROM sqlite_master WHERE type = 'trigger'")
        for one in triggers { try db.execute(sql: "DROP TRIGGER \(one["name"] as String)") }
        let result = try body()
        for one in triggers { try db.execute(sql: one["sql"]) }
        return result
    }

    // MARK: Tests

    /// Each column by itself, so that none hides behind another that took its row away.
    @Test func eachColumnOfEachTable() async throws {
        let dir = try TempDir()
        let queue = try Self.database(Self.newest, dir)
        defer { try? queue.close() }
        try await queue.writeWithoutTransaction { db in
            try #require(try Schema.migrator().hasCompletedMigrations(db), "there is a newer one")
            try db.execute(sql: Self.more)
            var reached: [Fault: Set<String>] = [:]
            var (every, ruled, numbers) = (Set<String>(), Set<String>(), Set<String>())
            for (table, columns) in try LibraryStore.ourTables(db) where !Self.isNotAsked(table) {
                for column in columns {
                    let name = "\(table).\(column.name)"
                    every.insert(name)
                    if column.rule != nil { ruled.insert(name) }
                    for fault in Fault.allCases where fault == .type || column.rule != nil {
                        try db.inTransaction {
                            // A fault asks neither what a column may hold, nor who names it.
                            try db.execute(sql: "PRAGMA defer_foreign_keys = ON")
                            try db.execute(sql: "PRAGMA ignore_check_constraints = ON")
                            let spot = try #require(try Spot(table, db), "\(table) is empty")
                            let isSpoilt = try Self.withoutTriggers(db) {
                                try spot.spoil(column, fault, db)
                            }
                            try db.execute(sql: "PRAGMA ignore_check_constraints = OFF")
                            guard isSpoilt else {
                                if fault == .type { numbers.insert(name) }
                                return .rollback
                            }
                            reached[fault, default: []].insert(name)
                            let mended = try LibraryStore.mendValues(db, now: Date())
                            #expect(
                                mended.read + mended.lost + mended.again > 0, "\(name) \(fault)")
                            #expect(try LibraryStore.tablesOfMixedValues(db).isEmpty, "\(name)")
                            #expect(
                                try Row.fetchAll(db, sql: "PRAGMA foreign_key_check").isEmpty,
                                "\(name) \(fault)")
                            #expect(
                                try String.fetchAll(db, sql: "PRAGMA quick_check") == ["ok"],
                                "\(name) \(fault)")
                            return .rollback
                        }
                    }
                }
            }
            #expect(
                numbers == [
                    "changes.seq", "item_details.rid", "items.rid", "jobs.id", "page_text.rid",
                ])
            #expect(reached[.type] == every.subtracting(numbers))
            #expect(reached[.rule] == ruled)
            print("Of another type:", reached[.type, default: []].sorted().joined(separator: ", "))
            print("Against its rule:", reached[.rule, default: []].sorted().joined(separator: ", "))
        }
    }

    /// What a fault leaves of descriptions. One that cannot be read goes, and the person is told: were it
    /// only empty, it would say that the person wants none. Whose it is, stands also in where it lies, and
    /// the other way about.
    @Test(arguments: [
        "words = x'FFFE'", "words = ''", "origin = 'usgr'", "made_by = x'FFFE'",
        "picture = x'FFFE'",
        "layer = 'x' || substr(layer, 2)",
    ])
    func aDescriptionIsReadOrGoes(_ fault: String) async throws {
        let dir = try TempDir()
        let clock = TestClock(Date())
        let package = try Made.copy(ofFixture: Self.newest, in: dir)
        func rows(_ db: Database) throws -> [String: [String?]] {
            let all = try Row.fetchAll(
                db,
                sql: "SELECT item_id || ' ' || layer AS place, words, origin FROM item_descriptions"
            )
            return Dictionary(
                uniqueKeysWithValues: all.map {
                    ($0["place"] as String, [$0["words"], $0["origin"]])
                })
        }
        let store = try LibraryStore.open(at: package.root, options: clock.options)
        let before = try await store.pool.read(rows)
        let app = try await store.pool.read { db in
            try String.fetchOne(db, sql: "SELECT value FROM settings WHERE key = 'app.client_id'")
        }
        try await store.close()
        // An item of which the agent and the person said something.
        let both = try #require(
            before.keys.filter { $0.hasSuffix(" own") && before[$0]?[0] != nil }
                .map { String($0.dropLast(4)) }.first { before["\($0) written"] != nil })
        for layer in ["own", "written"] {
            try Made.change(
                package,
                """
                PRAGMA ignore_check_constraints = ON;
                UPDATE item_descriptions SET \(fault) WHERE item_id = '\(both)' AND layer = '\(layer)';
                """)
            try? FileManager.default.removeItem(at: package.cleanCloseURL)
            let opened = try LibraryStore.open(at: package.root, options: clock.options)
            let after = try await opened.pool.read(rows)
            // The words are gone, or who wrote the agent's.
            let goes =
                fault.hasPrefix("words")
                || fault.hasPrefix("made_by") && layer == "written"
            var expected = before
            if layer == "written", fault.hasPrefix("words") {
                expected["\(both) own"] = nil
            }
            if goes { expected["\(both) \(layer)"] = nil }
            #expect(after == expected, "\(layer)")
            let lost = try await opened.mended()?.lost ?? 0
            // Nobody misses which picture it was: the item is described again. The key is whole again.
            let isTold = !["picture", "layer"].contains { fault.hasPrefix($0) }
            #expect((lost > 0) == isTold, "\(layer)")
            if !goes, fault.hasPrefix("made_by") {
                let by = try await opened.pool.read { db in
                    try String.fetchOne(
                        db,
                        sql:
                            "SELECT made_by FROM item_descriptions WHERE item_id = ? AND layer = 'own'",
                        arguments: [both])
                }
                #expect(by == app)
            }
            // The search goes by what stands now.
            let (index, standing) = try await opened.pool.read { db in
                (
                    try Int64.fetchSet(db, sql: "SELECT id FROM description_search_docsize"),
                    try Int64.fetchSet(
                        db, sql: "SELECT rid FROM (\(LibraryStore.standingDescriptions))")
                )
            }
            #expect(index == standing, "\(layer)")
            try await opened.close()
        }
    }

    /// What a mending makes of rows that name one that is not there, and what it says of that.
    private static func mended(
        _ package: LibraryPackage, after fault: String, _ rows: String
    ) throws -> (rows: [String], its: LibraryStore.Mended) {
        let queue = try DatabaseQueue(
            path: package.databaseURL.path, configuration: .searchWords)
        defer { try? queue.close() }
        var result: (rows: [String], its: LibraryStore.Mended) = ([], .init())
        try queue.inDatabase { db in
            try db.inTransaction {
                // A fault asks nobody who names what it changes.
                try db.execute(sql: "PRAGMA defer_foreign_keys = ON")
                try db.execute(sql: fault)
                result.its = try LibraryStore.mendValues(db, now: Date())
                result.rows = try String.fetchAll(db, sql: rows)
                #expect(try !LibraryStore.hasLostReferences(db))
                return .rollback
            }
        }
        return result
    }

    /// One letter of an id that a row names is not enough to lose the row, where that can only be a fault.
    @Test(arguments: [
        ("item_descriptions", "item_id, layer, words"), ("item_tags", "item_id, tag_id, origin"),
        ("collection_items", "item_id, collection_id, position"),
    ])
    func aRowIsGivenBackToTheOneItNames(_ table: String, _ columns: String) throws {
        let dir = try TempDir()
        let package = try Made.copy(ofFixture: Self.newest, in: dir)
        let says = columns.split(separator: ", ").map { "quote(\($0))" }.joined(
            separator: " || ' ' || ")
        let rows = "SELECT \(says) FROM \(table) ORDER BY 1"
        let before = try Self.mended(package, after: "SELECT 1", rows).rows
        #expect(before.count >= 2)
        let first = "(SELECT min(item_id) FROM \(table))"
        for changed in [
            "'i4m' || substr(item_id, 4)", "substr(item_id, 1, 11) || '?' || substr(item_id, 13)",
        ] {
            let (after, its) = try Self.mended(
                package,
                after: "UPDATE \(table) SET item_id = \(changed) WHERE item_id = \(first)", rows)
            #expect(after == before, "\(changed)")
            #expect(its.read > 0 && its.lost == 0, "\(changed)")
        }
        // The last letters say nothing certain, so it goes, and is told of.
        let (after, its) = try Self.mended(
            package,
            after:
                "UPDATE \(table) SET item_id = substr(item_id, 1, 29) || '?' WHERE item_id = \(first)",
            rows)
        #expect(after.count < before.count && Set(after).isSubset(of: before))
        #expect(its.read == 0 && its.lost == before.count - after.count)
    }

    /// The person did not see the first any more, and wrote it again.
    @Test func whatWasWrittenAgainSinceStands() throws {
        let dir = try TempDir()
        let package = try Made.copy(ofFixture: Self.newest, in: dir)
        let own =
            "SELECT words FROM item_descriptions WHERE layer = 'own' AND words IS NOT NULL ORDER BY 1"
        let before = try Self.mended(package, after: "SELECT 1", own).rows
        let first =
            "(SELECT min(item_id) FROM item_descriptions WHERE layer = 'own' AND words IS NOT NULL)"
        let (after, its) = try Self.mended(
            package,
            after: """
                CREATE TEMP TABLE said AS SELECT * FROM item_descriptions
                    WHERE layer = 'own' AND item_id = \(first);
                UPDATE said SET item_id = substr(item_id, 1, 11) || '?' || substr(item_id, 13), words = 'Old';
                INSERT INTO item_descriptions SELECT * FROM said;
                """, own)
        #expect(after == before)
        #expect(its.read == 0 && its.lost == 1)
    }

    /// A fault changes one id. Where a hundred are not found, it is what they name that is gone.
    @Test(arguments: [100, 101]) func manyThatNameNothingAreNotLookedFor(_ count: Int) throws {
        let dir = try TempDir()
        let package = try Made.copy(ofFixture: Self.newest, in: dir)
        let tags = "SELECT tag_id FROM item_tags WHERE tag_id GLOB 'tag_01JD3R5?8Q*' ORDER BY 1"
        let (after, its) = try Self.mended(
            package,
            after: """
                CREATE TEMP TABLE numbers AS WITH RECURSIVE n(i) AS
                    (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < \(count)) SELECT i FROM n;
                INSERT INTO tags (id, name, name_key, created_at, rev)
                    SELECT printf('tag_01JD3R5V8Q2W6Y9Z0A1%03d2C3D', i), 'Tag ' || i, 'tag ' || i, 1, 1
                    FROM numbers;
                INSERT INTO item_tags (item_id, tag_id, origin, added_at, rev)
                    SELECT (SELECT min(id) FROM items), printf('tag_01JD3R5?8Q2W6Y9Z0A1%03d2C3D', i), 'user', 1, 1
                    FROM numbers;
                """, tags)
        #expect(after.count == (count == 100 ? 100 : 0))
        #expect(after.allSatisfy { $0.hasPrefix("tag_01JD3R5V8Q") })
        #expect(its.read == after.count && its.lost == count - after.count)
    }

    /// Ids that are made at once count up in their last letters. Where the row of one is gone, what it had is
    /// not its neighbour's.
    @Test func whatOneHadIsNotGivenToItsNeighbour() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir, clock: TestClock(Date()))
        var ids: [String] = []
        for seed in UInt8(1)...2 {
            ids.append(
                try await store.addItem(fromFile: dir.png("\(seed).png", seed: seed)).itemID
                    .rawValue)
        }
        let id = ItemID(unchecked: ids[0])
        _ = try await store.writeDescriptions(
            [(id, "Grandmother's lantern")], language: nil, replace: false, asPerson: true)
        _ = try await store.addTag(named: "teal", to: [id])
        try await store.close()
        // As near to each other as two ids can be, and what the first had stays behind.
        let near = ids[0].dropLast() + (ids[0].hasSuffix("Z") ? "Y" : "Z")
        let (left, its) = try Self.mended(
            LibraryPackage(root: dir.libraryURL),
            after: """
                CREATE TEMP TABLE said AS SELECT * FROM item_descriptions;
                CREATE TEMP TABLE tagged AS SELECT * FROM item_tags;
                UPDATE items SET id = '\(near)' WHERE id = '\(ids[1])';
                DELETE FROM items WHERE id = '\(ids[0])';
                INSERT INTO item_descriptions SELECT * FROM said;
                INSERT INTO item_tags SELECT * FROM tagged;
                """,
            """
            SELECT item_id FROM item_descriptions UNION ALL SELECT item_id FROM item_tags
            """)
        #expect(left == [])
        #expect(its.read == 0 && its.lost == 2)
    }

    /// Every table of every version at once, whatever that version made of it, and as it is opened.
    @Test(arguments: Fault.allCases) func anyTableOfAnyVersion(_ fault: Fault) async throws {
        for name in try Self.fixtures {
            let dir = try TempDir()
            let clock = TestClock(Date())
            let queue = try Self.database(name, dir)
            let spoilt = try await queue.writeWithoutTransaction { db in
                try db.execute(
                    sql: "PRAGMA foreign_keys = OFF; PRAGMA ignore_check_constraints = ON")
                return try Self.withoutTriggers(db) {
                    var spoilt = 0
                    for (table, columns) in try LibraryStore.ourTables(db)
                    where !Self.isNotAsked(table) {
                        guard let spot = try Spot(table, db) else { continue }
                        // The rest of the row would be looked for by another key.
                        for column in columns where !column.isKey {
                            if try spot.spoil(column, fault, db) { spoilt += 1 }
                        }
                    }
                    return spoilt
                }
            }
            try queue.close()
            #expect(spoilt >= (fault == .type ? 40 : 2), "\(name)")
            let package = LibraryPackage(root: dir.libraryURL)
            try? FileManager.default.removeItem(at: package.cleanCloseURL)
            let store = try LibraryStore.open(at: package.root, options: clock.options)
            let (mixed, lost) = try await store.pool.read { db in
                (
                    try LibraryStore.tablesOfMixedValues(db),
                    try LibraryStore.hasLostReferences(db)
                )
            }
            #expect(mixed.isEmpty && !lost, "\(name)")
            let kept = try await store.keptBeforeMending()
            #expect(kept != package.snapshotsURL, "\(name)")
            try await store.close()
        }
    }

    /// A whole library is never written anew, whichever version made it and however Squurl ended.
    @Test func aWholeLibraryOfAnyVersionIsLeftAsItIs() async throws {
        for name in try Self.fixtures {
            let dir = try TempDir()
            let clock = TestClock(Date())
            let package = try Made.copy(ofFixture: name, in: dir)
            try? FileManager.default.removeItem(at: package.cleanCloseURL)
            // Nor is anything in it made again, which takes a while in a large one.
            let queue = try DatabaseQueue(
                path: package.databaseURL.path, configuration: .searchWords)
            let sound = try await queue.writeWithoutTransaction { try LibraryStore.check($0) }
            try queue.close()
            #expect(sound.missing.isEmpty && !sound.isUnreadable, "\(name)")
            let before = try LibraryStore.snapshots(libraryAt: package.root).map(\.url)
            let store = try LibraryStore.open(at: package.root, options: clock.options)
            #expect(try await store.mended() == nil, "\(name)")
            try await store.close()
            // Before a migration there is a copy, as ever.
            let made = try LibraryStore.snapshots(libraryAt: package.root)
                .filter { !before.contains($0.url) }
            #expect(made.allSatisfy { $0.reason == .premigration }, "\(name)")
        }
    }

    /// Every rule that our tables have is known, with all that it says.
    @Test func everyRuleIsRead() throws {
        let sql = """
            CREATE TABLE t (
                "a" TEXT NOT NULL DEFAULT 'x, (y' CHECK (a IN ('(', 'it''s', 'b')),
                b INTEGER, c REAL CHECK (c IS NULL OR (c > 0 AND c + b <= 5)),
                PRIMARY KEY (a, b)
            ) WITHOUT ROWID
            """
        #expect(
            LibraryStore.rules(in: sql) == [
                "a": "a IN ('(', 'it''s', 'b')", "c": "c IS NULL OR (c > 0 AND c + b <= 5)",
            ])
        let queue = try DatabaseQueue(configuration: .searchWords)
        try Schema.migrator().migrate(queue)
        try queue.read { db in
            let tables = try String.fetchAll(
                db, sql: "SELECT sql FROM sqlite_master WHERE type = 'table' AND sql LIKE '%CHECK%'"
            )
            let written = tables.reduce(0) { $0 + $1.ranges(of: /CHECK\s*\(/).count }
            let read = tables.reduce(0) { $0 + LibraryStore.rules(in: $1).count }
            #expect(read == written && read > 15)
        }
    }

    /// SQLite's own check finds a broken rule, also in a library that was closed as it should be, and
    /// what a person made stays.
    @Test func aBrokenRuleIsNoDamage() async throws {
        let dir = try TempDir()
        let clock = TestClock(Date())
        let store = try makeStore(dir, clock: clock)
        let id = try await store.addItem(fromFile: dir.png("a.png")).itemID
        _ = try await store.addTag(named: "teal", to: [id])
        try await store.close()
        let package = LibraryPackage(root: dir.libraryURL)
        try Made.change(
            package,
            """
            PRAGMA ignore_check_constraints = ON;
            UPDATE items SET ingest_state = 'ready';
            UPDATE item_tags SET origin = 'usgr', confidence = 7;
            UPDATE clients SET kind = 'apq';
            INSERT INTO searches VALUES ('sch_01JD3R5V8Q2W6Y9Z0A1B2C3D4E', '', 1, '', '{}', NULL, 1, 1, 1);
            INSERT INTO item_details
                (id, item_id, x, y, w, h, page, moment, words, made_by, created_at, updated_at, rev)
                SELECT 'det_01JD3R5V8Q2W6Y9Z0A1B2C3D4E', id, -5, 7, 10, 10, 0, -1, 'Grain', 'c', 1, 1, 1 FROM items
                UNION ALL SELECT 'det_01JD3R5V8Q2W6Y9Z0A1B2C3D4F', id, 1, 1, 0, 9, 1, 1, NULL, 'c', 1, 1, 1 FROM items;
            INSERT INTO item_colors SELECT id, 9, '#000000', 0, 0, 0, 1, 0 FROM items;
            INSERT INTO item_analysis (item_id, state, analyzed_at) SELECT id, 'dome', 1 FROM items;
            """)
        // The check of the day is due.
        clock.advance(25 * 3600)

        let opened = try LibraryStore.open(at: package.root, options: clock.options)
        typealias One = ValuesMendedTests
        #expect(
            try await One.row(opened, ["origin", "confidence"], from: "item_tags")
                == ["'user'", "NULL"])
        #expect(
            try await One.row(opened, ["name", "words"], from: "searches") == [
                "'Untitled'", "NULL",
            ])
        #expect(
            try await One.row(
                opened, ["id", "x", "y", "w", "h", "page", "moment", "words"], from: "item_details")
                == [
                    "'det_01JD3R5V8Q2W6Y9Z0A1B2C3D4E'", "0", "0", "1000000", "1000000", "NULL",
                    "NULL", "'Grain'",
                ])
        #expect(try await One.row(opened, ["kind"], from: "clients") == ["'app'"])
        // Read again from the picture.
        #expect(try await One.row(opened, ["ingest_state"]) == ["'pending'"])
        for table in ["item_colors", "item_analysis"] {
            #expect(try await One.row(opened, ["item_id"], from: table) == ["no row"])
        }
        let mended = try #require(try await opened.mended())
        #expect((mended.read, mended.reset, mended.removed) == (0, 7, 1))
        #expect(mended.again == 3)
        #expect(
            try One.kept(package, mended.kept) { db in
                try String.fetchAll(db, sql: "SELECT origin FROM item_tags")
            } == ["usgr"])
        try await opened.close()
    }

    /// No migration ends where a row names one that is not there, so the next version would not open the
    /// library any more.
    @Test(arguments: [nil, .own, .stranger] as [LibraryStore.FirstLook?])
    func whatNamesNothingKeepsNoVersionOut(_ look: LibraryStore.FirstLook?) async throws {
        let dir = try TempDir()
        let clock = TestClock(Date())
        var options = clock.options
        options.firstLook = look
        let package = try Made.copy(ofFixture: "pages-2026-12", in: dir)
        let lost = """
            PRAGMA foreign_keys = OFF;
            UPDATE item_tags SET item_id = 'itm_gone'
            WHERE item_id = (SELECT min(item_id) FROM item_tags);
            UPDATE board_nodes SET item_id = 'itm_gone'
            WHERE id = (SELECT min(id) FROM board_nodes WHERE item_id IS NOT NULL);
            """
        try Made.change(package, lost)
        let store = try LibraryStore.open(at: package.root, options: options)
        let mended = try #require(try await store.mended())
        #expect((mended.read, mended.reset, mended.removed) == (0, 1, 1))
        let (tags, things) = try await store.pool.read { db in
            (
                try Int.fetchOne(db, sql: "SELECT count(*) FROM item_tags"),
                try Int.fetchOne(db, sql: "SELECT count(*) FROM board_nodes")
            )
        }
        #expect(tags == 1 && things == 3)
        try await store.forgetMended()
        try await store.close()
        // Nothing reads it wrongly. After an ordinary end it waits for the next look at the values, which
        // one's own has at once when it comes back. What somebody else made stays as it is.
        try Made.change(
            package, "PRAGMA foreign_keys = OFF; UPDATE item_tags SET tag_id = 'tag_gone'")
        let again = try LibraryStore.open(at: package.root, options: options)
        #expect(try await again.mended()?.removed == (look == .own ? 1 : nil))
        try await again.close()
    }
    /// A row that is there is not found through a damaged index. Nothing that names it is lost for that.
    @Test func aDamagedIndexLosesNothing() async throws {
        let dir = try TempDir()
        let clock = TestClock(Date())
        let package = try Made.copy(ofFixture: "pages-2026-12", in: dir)
        func rows(_ package: LibraryPackage) throws -> [Int] {
            let queue = try DatabaseQueue(
                path: package.databaseURL.path, configuration: .searchWords)
            defer { try? queue.close() }
            return try queue.read { db in
                try ["items", "item_tags", "collection_items", "board_nodes", "item_colors"].map {
                    try Int.fetchOne(db, sql: "SELECT count(*) FROM \($0) NOT INDEXED") ?? 0
                }
            }
        }
        let before = try rows(package)
        // In the index that finds an item by its id, one has another id than in its table.
        try Made.changeWithTool(
            package.databaseURL,
            """
            CREATE TABLE stand (id TEXT, rid INTEGER, PRIMARY KEY (id, rid)) WITHOUT ROWID;
            CREATE TABLE roots AS SELECT name, rootpage FROM sqlite_master
            WHERE name IN ('stand', 'sqlite_autoindex_items_1');
            PRAGMA writable_schema = ON;
            UPDATE sqlite_master SET rootpage =
                (SELECT rootpage FROM roots WHERE name = 'sqlite_autoindex_items_1')
            WHERE name = 'stand';
            PRAGMA writable_schema = RESET;
            INSERT INTO stand SELECT 'itm_gone', rid FROM stand
            WHERE id = (SELECT min(item_id) FROM item_tags);
            DELETE FROM stand WHERE id = (SELECT min(item_id) FROM item_tags);
            PRAGMA writable_schema = ON;
            UPDATE sqlite_master SET rootpage = (SELECT rootpage FROM roots WHERE name = 'stand')
            WHERE name = 'stand';
            PRAGMA writable_schema = RESET;
            DROP TABLE stand;
            DROP TABLE roots;
            """)
        let queue = try DatabaseQueue(
            path: package.databaseURL.path, configuration: .searchWords)
        let isLost = try await queue.read(LibraryStore.hasLostReferences)
        try queue.close()
        #expect(isLost, "the index still finds it")

        let store = try LibraryStore.open(at: package.root, options: clock.options)
        #expect(try await store.mended() == nil)
        try await store.close()
        #expect(try rows(package) == before)
    }

    /// Its table and the index of it each have an item's id. Where one letter differs, the one that others
    /// name is right, whether the other still looks like an id or not, and when it is the id of the picture
    /// that was saved with it.
    @Test(arguments: [(27, "!"), (27, "7"), (27, "Z"), (29, "R")])
    func anIdIsReadFromItsIndex(_ at: Int, _ letter: String) async throws {
        let dir = try TempDir()
        let clock = TestClock(Date())
        let package = try Made.copy(ofFixture: "searches-2026-12", in: dir)
        let queue = try DatabaseQueue(
            path: package.databaseURL.path, configuration: .searchWords)
        @Sendable func ids(_ db: Database) throws -> [String] {
            try String.fetchAll(
                db, sql: "SELECT id FROM items UNION ALL SELECT item_id FROM item_tags ORDER BY 1")
        }
        let (own, before) = try await queue.read { db in
            (
                try String.fetchOne(
                    db,
                    sql: """
                        SELECT id || kind FROM items WHERE id = (SELECT min(item_id) FROM item_tags)
                        """), try ids(db)
            )
        }
        try queue.close()
        var bytes = try Data(contentsOf: package.databaseURL)
        // In the table its kind comes right after it.
        let row = Data(try #require(own).utf8)
        let place = try #require(bytes.range(of: row)).lowerBound + at
        let other = try #require(letter.utf8.first)
        try #require(bytes[place] != other)
        bytes[place] = other
        let isNext = before.contains(
            String(decoding: bytes[(place - at)...(place - at + 29)], as: UTF8.self))
        #expect(isNext == (at == 29))
        try bytes.write(to: package.databaseURL)
        try? FileManager.default.removeItem(at: package.cleanCloseURL)

        let store = try LibraryStore.open(at: package.root, options: clock.options)
        let mended = try #require(try await store.mended())
        #expect((mended.read, mended.lost) == (1, 0))
        let after = try await store.pool.read { try ids($0) }
        #expect(after == before)
        try await store.close()
    }

    /// Not only before a migration: a tag that is on no picture any more is told of as the library opens.
    @Test func whatNamesNothingIsToldAtOnce() async throws {
        let dir = try TempDir()
        let clock = TestClock(Date())
        let store = try makeStore(dir, clock: clock)
        let id = try await store.addItem(fromFile: dir.png("a.png")).itemID
        _ = try await store.addTag(named: "teal", to: [id])
        try await store.close()
        let package = LibraryPackage(root: dir.libraryURL)
        try Made.change(
            package,
            """
            PRAGMA foreign_keys = OFF;
            UPDATE item_tags SET item_id = 'itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E';
            """)
        try? FileManager.default.removeItem(at: package.cleanCloseURL)
        let opened = try LibraryStore.open(at: package.root, options: clock.options)
        #expect(try await opened.mended()?.lost == 1)
        #expect(
            try await ValuesMendedTests.row(opened, ["tag_id"], from: "item_tags") == ["no row"])
        try await opened.close()
    }

    /// What a picture shows is said again of the picture it was said of, and found by, as the library opens.
    @Test func aDescriptionIsGivenBackAsTheLibraryOpens() async throws {
        let dir = try TempDir()
        let clock = TestClock(Date())
        let store = try makeStore(dir, clock: clock)
        let id = try await store.addItem(fromFile: dir.png("a.png")).itemID
        let other = try await store.addItem(fromFile: dir.png("b.png", seed: 9)).itemID
        _ = try await store.writeDescriptions(
            [(item: id, words: "A carved lintel")], language: nil, replace: false, asPerson: true)
        try await store.close()
        let package = LibraryPackage(root: dir.libraryURL)
        try Made.change(
            package,
            """
            PRAGMA foreign_keys = OFF;
            UPDATE item_descriptions SET item_id = substr(item_id, 1, 11)
                || CASE substr(item_id, 12, 1) WHEN '7' THEN '8' ELSE '7' END || substr(item_id, 13);
            """)
        try? FileManager.default.removeItem(at: package.cleanCloseURL)
        let opened = try LibraryStore.open(at: package.root, options: clock.options)
        let mended = try #require(try await opened.mended())
        #expect((mended.read, mended.lost) == (1, 0))
        #expect(
            try await opened.items([id, other]).map(\.description?.words) == [
                "A carved lintel", nil,
            ])
        let found = try await opened.queryLayout(ItemFilter(text: "lintel"), limit: 10).rows.map(
            \.id)
        #expect(found == [id])
        try await opened.close()
    }

    /// Ids were written by every version and will be by others. How one looks is no reason to touch it.
    @Test func idsOfAnotherFormAreLeftAsTheyAre() async throws {
        let dir = try TempDir()
        let clock = TestClock(Date())
        let package = try Made.copy(ofFixture: Self.newest, in: dir)
        let queue = try DatabaseQueue(
            path: package.databaseURL.path, configuration: .searchWords)
        /// All that is written in our tables but what Squurl notes at each opening.
        @Sendable func all(_ db: Database) throws -> [String: [String]] {
            var all: [String: [String]] = [:]
            for (table, columns) in try LibraryStore.ourTables(db) where table != "settings" {
                let values = columns.map { "quote(\($0.name))" }.joined(separator: " || ' ' || ")
                all[table] = try String.fetchAll(
                    db, sql: "SELECT \(values) FROM \(table) NOT INDEXED ORDER BY 1")
            }
            return all
        }
        let before = try await queue.writeWithoutTransaction { db in
            try db.execute(sql: "PRAGMA foreign_keys = OFF")
            try Self.withoutTriggers(db) {
                for (table, columns) in try LibraryStore.ourTables(db)
                where !Self.isNotAsked(table) && table != "settings" {
                    for column in columns where column.kind == .text {
                        for prefix in ["itm", "col", "tag", "brd", "nod", "det", "sch", "act"] {
                            try db.execute(
                                sql: """
                                    UPDATE \(table) SET \(column.name) =
                                        replace(\(column.name), '\(prefix)_01', '\(prefix)-of old ')
                                    WHERE instr(\(column.name), '\(prefix)_01')
                                    """)
                        }
                    }
                }
            }
            return try all(db)
        }
        try queue.close()
        #expect(before["items"]?.first?.contains("itm-of old ") == true)
        #expect(before["item_tags"]?.first?.contains("tag-of old ") == true)
        try? FileManager.default.removeItem(at: package.cleanCloseURL)
        let copies = try LibraryStore.snapshots(libraryAt: package.root).count

        let store = try LibraryStore.open(at: package.root, options: clock.options)
        #expect(try await store.mended() == nil)
        let after = try await store.pool.read { try all($0) }
        for (table, rows) in before { #expect(after[table] == rows, "\(table)") }
        #expect(try store.snapshots().count == copies)
        try await store.close()
    }

    /// The person is told that the library is damaged, and offered its copies.
    @Test(arguments: [
        ("settings", "key TEXT", "kez TEXT"), ("collections", "updated_at", "updAted_ao"),
        ("item_tags", "rev INTEGER", "rex INTEGER"),
        ("items", "INTEGER PRIMARY KEY", "INTEGER PRIMlRY KEY"),
    ])
    func aChangedNameInTheSchemaIsDamage(_ table: String, _ own: String, _ changed: String)
        async throws
    {
        let dir = try TempDir()
        let clock = TestClock(Date())
        let package = try await Made.made(dir, clock)
        try Made.changeWithTool(
            package.databaseURL,
            """
            PRAGMA writable_schema = ON;
            UPDATE sqlite_master SET sql = replace(sql, '\(own)', '\(changed)')
            WHERE name = '\(table)';
            """)
        try FileManager.default.removeItem(at: package.cleanCloseURL)
        #expect(throws: StoreError.integrityCheckFailed(["table \(table) is not as it was made"])) {
            try LibraryStore.open(at: package.root, options: clock.options)
        }
    }

    /// Nothing else shows that a trigger is gone: a search index would only no longer be fed.
    @Test func everyIndexAndTriggerIsMissedAndMadeAgain() async throws {
        let dir = try TempDir()
        let queue = try Self.database("searches-2026-12", dir)
        defer { try? queue.close() }
        try await queue.writeWithoutTransaction { db in
            #expect(try LibraryStore.check(db).missing.isEmpty)
            let whole = Set(try SchemaObject.all(in: db))
            let parts = try Row.fetchAll(
                db,
                sql: """
                    SELECT type, name FROM sqlite_master
                    WHERE type IN ('index', 'trigger') AND sql IS NOT NULL
                    """)
            #expect(parts.count > 30)
            for part in parts {
                let (type, name): (String, String) = (part["type"], part["name"])
                try db.execute(sql: "DROP \(type) \(name)")
                let sound = try LibraryStore.check(db)
                #expect(sound.missing.map(\.object.name) == [name])
                #expect(sound.searchIndexes.isEmpty == (type == "index"), "\(name)")
                try LibraryStore.makeAgain(db, sound.missing)
                #expect(Set(try SchemaObject.all(in: db)) == whole, "\(name)")
            }
        }
    }

    /// A person's own library opens with all it needs. One that somebody else made is refused, unless it
    /// is only a search index, which holds nothing of its own.
    @Test(arguments: [
        "DROP TRIGGER item_search_insert", "DROP TABLE item_search",
        "DROP INDEX items_trashed; CREATE INDEX items_trashed ON items(id)",
    ])
    func whatIsMissingIsMadeAgainInOnesOwn(_ sql: String) async throws {
        for look in [nil, .stranger] as [LibraryStore.FirstLook?] {
            let dir = try TempDir()
            let clock = TestClock(Date())
            let package = try await Made.made(dir, clock)
            // Without its table the triggers of a search index would fail.
            let isWithoutTable = sql.contains("TABLE")
            let note = """
                INSERT INTO items (id, kind, title, width, height, added_at, updated_at, rev)
                VALUES ('itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E', 'note', 'Bauhaus', 1, 1, 1, 1, 0);
                """
            try Made.change(package, isWithoutTable ? "\(note) \(sql);" : "\(sql); \(note)")
            try FileManager.default.removeItem(at: package.cleanCloseURL)
            var options = clock.options
            options.firstLook = look
            guard look == nil || isWithoutTable else {
                #expect(throws: StoreError.self) {
                    try LibraryStore.open(at: package.root, options: options)
                }
                continue
            }
            let store = try LibraryStore.open(at: package.root, options: options)
            #expect(try await store.mended() == nil)
            let (missing, found) = try await store.pool.read { db in
                (
                    try LibraryStore.check(db).missing.count,
                    try Int.fetchOne(
                        db,
                        sql: "SELECT count(*) FROM item_search WHERE item_search MATCH 'bauhaus'")
                )
            }
            #expect(missing == 0 && found == 1)
            try await store.close()
        }
    }

    @Test(arguments: [nil, .own, .stranger] as [LibraryStore.FirstLook?])
    func aTableThatIsGoneIsDamage(_ look: LibraryStore.FirstLook?) async throws {
        let dir = try TempDir()
        let clock = TestClock(Date())
        let package = try await Made.made(dir, clock)
        try Made.change(package, "DROP TABLE item_colors;")
        try FileManager.default.removeItem(at: package.cleanCloseURL)
        var options = clock.options
        options.firstLook = look
        #expect(
            throws: StoreError.integrityCheckFailed(["table item_colors is not as it was made"])
        ) {
            try LibraryStore.open(at: package.root, options: options)
        }
    }

    /// What would work is not kept closed: a column more, one that says something else of itself.
    @Test func whatElseTheSchemaSaysIsNoDamage() async throws {
        let dir = try TempDir()
        let clock = TestClock(Date())
        let package = try await Made.made(dir, clock)
        try Made.change(
            package, "ALTER TABLE items ADD COLUMN more TEXT; CREATE TABLE another (a);")
        try Made.changeWithTool(
            package.databaseURL,
            """
            PRAGMA writable_schema = ON;
            UPDATE sqlite_master SET sql = replace(sql, 'updated_at INTEGER', 'UPDATED_at INTEGES')
            WHERE name = 'collections';
            """)
        try FileManager.default.removeItem(at: package.cleanCloseURL)
        let store = try LibraryStore.open(at: package.root, options: clock.options)
        #expect(try await store.mended() == nil)
        try await store.close()
    }
}
