import Foundation
import GRDB
import SQLite3
import SquurlModels
import SquurlTestKit
import Testing

@testable import SquurlStore

/// A search index is made from the library, so nothing that is wrong with one keeps a person out or
/// costs a copy: it is made again.
@Suite struct SearchIndexAgainTests {
    static var files: FileManager { .default }

    /// A library of an earlier version, to be changed.
    static func copy(ofFixture name: String, in dir: TempDir) throws -> LibraryPackage {
        try files.copyItem(
            at: FixtureLibraryTests.fixtures.appending(path: "\(name)/Fixture.squurllibrary"),
            to: dir.libraryURL)
        return LibraryPackage(root: dir.libraryURL)
    }

    /// Changes a closed library's database by hand.
    static func change(_ package: LibraryPackage, _ sql: String) throws {
        let queue = try DatabaseQueue(
            path: package.databaseURL.path, configuration: .searchWords)
        try queue.writeWithoutTransaction { db in try db.execute(sql: sql) }
        try queue.close()
    }

    /// The same with macOS's own tool, for what SQLite does not let a program do: to change what a
    /// database says of itself, or the parts of a search index.
    static func changeWithTool(_ database: URL, _ sql: String) throws {
        let input = ".bail on\n.dbconfig defensive off\n\(sql)\nSELECT 'done';\n"
        let answer = try tool("/usr/bin/sqlite3", [database.path], input: Data(input.utf8))
        #expect(String(decoding: answer, as: UTF8.self).hasSuffix("done\n"))
    }

    static func tool(_ path: String, _ arguments: [String], input: Data? = nil) throws -> Data {
        let process = Process()
        process.executableURL = URL(filePath: path)
        process.arguments = arguments
        let (answers, asks) = (Pipe(), Pipe())
        process.standardOutput = answers
        process.standardError = FileHandle.nullDevice
        process.standardInput = asks
        try process.run()
        if let input { try asks.fileHandleForWriting.write(contentsOf: input) }
        try asks.fileHandleForWriting.close()
        let answer = try answers.fileHandleForReading.readToEnd() ?? Data()
        process.waitUntilExit()
        return answer
    }

    /// A closed library with one item in it.
    static func made(_ dir: TempDir, _ clock: TestClock) async throws -> LibraryPackage {
        let store = try makeStore(dir, clock: clock)
        _ = try await store.addItem(fromFile: dir.png("a.png"), options: .init(title: "Teal chair"))
        try await store.close()
        return LibraryPackage(root: dir.libraryURL)
    }

    /// Opens it, reads, and closes it again.
    static func read<T: Sendable>(
        _ package: LibraryPackage, _ options: LibraryStore.OpenOptions,
        _ body: @Sendable @escaping (Database) throws -> T
    ) async throws -> T {
        let store = try LibraryStore.open(at: package.root, options: options)
        let answer = try await store.pool.read(body)
        try await store.close()
        return answer
    }

    /// How a search index can come to disagree with the library it is made from. SQLite's own check
    /// calls the last two whole.
    enum Disagreement: CaseIterable {
        case rowMissing, rowTooMany, partsUnreadable, pageUnreadable, pageOfTextUnreadable
        case formatUnknown
        case itemNeverHeardOf, itemLongGone

        /// What a fault of the disk leaves of the first page of a table.
        func spoil(_ table: String, _ package: LibraryPackage) throws {
            let answer = try SearchIndexAgainTests.tool(
                "/usr/bin/sqlite3",
                [
                    package.databaseURL.path,
                    """
                    SELECT (rootpage - 1) * page_size FROM sqlite_master, pragma_page_size
                    WHERE name = '\(table)'
                    """,
                ])
            let place = try #require(
                UInt64(String(decoding: answer, as: UTF8.self).trimmingCharacters(in: .newlines)))
            let file = try FileHandle(forWritingTo: package.databaseURL)
            try file.seek(toOffset: place)
            try file.write(contentsOf: Data(repeating: 0xFF, count: 60))
            try file.close()
        }

        func make(_ package: LibraryPackage) throws {
            switch self {
            case .rowMissing:
                try SearchIndexAgainTests.changeWithTool(
                    package.databaseURL,
                    "DELETE FROM item_search_content; DELETE FROM item_search_docsize;")
            case .rowTooMany:
                try SearchIndexAgainTests.changeWithTool(
                    package.databaseURL,
                    """
                    INSERT INTO item_search_content (id, c0) VALUES (999, 'ghost');
                    INSERT INTO item_search_docsize SELECT 999, sz FROM item_search_docsize;
                    """)
            case .partsUnreadable:
                try SearchIndexAgainTests.changeWithTool(
                    package.databaseURL, "UPDATE item_search_data SET block = x'FFFFFFFFFF';")
            case .pageUnreadable: try spoil("item_search_data", package)
            case .pageOfTextUnreadable: try spoil("item_search_content", package)
            case .formatUnknown:
                try SearchIndexAgainTests.changeWithTool(
                    package.databaseURL,
                    "UPDATE item_search_config SET v = 99 WHERE k = 'version';")
            case .itemNeverHeardOf:
                try SearchIndexAgainTests.change(package, "DELETE FROM item_search")
            case .itemLongGone:
                try SearchIndexAgainTests.change(
                    package, "INSERT INTO item_search (rowid, title) VALUES (999, 'ghost')")
            }
        }
    }

    /// It is made from the library, and can be made again. Words are also told apart by the tables of
    /// macOS, and a newer macOS brings newer ones: an index can disagree with nothing at fault.
    @Test(arguments: Disagreement.allCases)
    func aSearchIndexThatDisagreesIsMadeAgain(_ disagreement: Disagreement) async throws {
        let dir = try TempDir()
        let clock = TestClock(Date())
        let package = try await Self.made(dir, clock)
        try disagreement.make(package)
        try Self.files.removeItem(at: package.cleanCloseURL)

        let found = try await Self.read(package, clock.options) { db in
            try ["teal", "ghost"].map { word in
                try Int.fetchOne(
                    db, sql: "SELECT count(*) FROM item_search WHERE item_search MATCH ?",
                    arguments: [word]) ?? -1
            }
        }
        #expect(found == [1, 0])
        // A connection that read nothing before says what is so.
        let checks = try DatabaseQueue(
            path: package.databaseURL.path, configuration: .searchWords)
        let problems = try await checks.read { db in
            try String.fetchAll(db, sql: "PRAGMA integrity_check")
        }
        try checks.close()
        #expect(problems == ["ok"])
        // What had to be cut out was kept as it was.
        let kept = try LibraryStore.snapshots(libraryAt: package.root).map(\.reason)
        let isUnreadable = [.pageUnreadable, .pageOfTextUnreadable, .formatUnknown].contains(
            disagreement)
        #expect(kept == (isUnreadable ? [.prerestore] : []))
        // And what is there is what our migrations make.
        let last = try #require(Schema.migrator().migrations.last)
        let schema = "SELECT ifnull(sql, name) FROM sqlite_master ORDER BY 1"
        let ours = try LibraryStore.made(by: Schema.migrator(), upTo: last) { db in
            try String.fetchAll(db, sql: schema)
        }
        let there = try await Self.read(package, clock.options) { db in
            try String.fetchAll(db, sql: schema)
        }
        #expect(there == ours)
    }

    /// What can happen to the index of descriptions. It keeps no words, so it is filled from the ones
    /// that stand.
    enum DescriptionsDisagree: String, CaseIterable {
        case neverHeardOf = "DELETE FROM description_search;"
        case longGone = "INSERT INTO description_search (rowid, words) VALUES (999, 'ghost');"
        case rowMissing = "DELETE FROM description_search_docsize;"
        case partsUnreadable = "UPDATE description_search_data SET block = x'FFFFFFFFFF';"
        case formatUnknown = "UPDATE description_search_config SET v = 99 WHERE k = 'version';"
        case pageUnreadable = ""

        func make(_ package: LibraryPackage) throws {
            switch self {
            // These go through the index, which needs the words of its own.
            case .neverHeardOf, .longGone: try SearchIndexAgainTests.change(package, rawValue)
            case .pageUnreadable:
                try Disagreement.pageUnreadable.spoil("description_search_data", package)
            default: try SearchIndexAgainTests.changeWithTool(package.databaseURL, rawValue)
            }
        }
    }

    @Test(arguments: DescriptionsDisagree.allCases)
    func theIndexOfDescriptionsIsFilledAgainFromThoseThatStand(_ disagreement: DescriptionsDisagree)
        async throws
    {
        let dir = try TempDir()
        let clock = TestClock(Date())
        let store = try makeStore(dir, clock: clock)
        let agent = ClientID.generate()
        try await store.registerClient(
            id: agent, name: "Agent", kind: .agent, scopes: ["read", "organize"])
        var items: [ItemID] = []
        for seed in UInt8(1)...3 {
            let file = try dir.png("\(seed).png", seed: seed)
            items.append(try await store.addItem(fromFile: file).itemID)
        }
        // The first is the agent's, over the second the person wrote, and the third is taken away.
        _ = try await store.writeDescriptions(
            [
                (items[0], "A teal chair"), (items[1], "A covered lamp"),
                (items[2], "A removed kettle"),
            ],
            language: nil, replace: false, asPerson: false,
            context: MutationContext(client: agent))
        _ = try await store.writeDescriptions(
            [(items[1], "Grandmother's lantern"), (items[2], nil)],
            language: nil, replace: false, asPerson: true)
        try await store.close()
        let package = LibraryPackage(root: dir.libraryURL)
        try disagreement.make(package)
        try Self.files.removeItem(at: package.cleanCloseURL)

        let words = ["teal", "lantern", "covered", "removed", "ghost"]
        let found = try await Self.read(package, clock.options) { db in
            try words.map { word in
                try String.fetchAll(
                    db,
                    sql: """
                        SELECT id FROM items WHERE rid IN (SELECT rowid FROM description_search
                                                           WHERE description_search MATCH ?)
                        """, arguments: [word])
            }
        }
        #expect(found == [[items[0].rawValue], [items[1].rawValue], [], [], []])
        let checks = try DatabaseQueue(
            path: package.databaseURL.path, configuration: .searchWords)
        let (problems, sound) = try await checks.read { db in
            (try String.fetchAll(db, sql: "PRAGMA integrity_check"), try LibraryStore.check(db))
        }
        try checks.close()
        #expect(problems == ["ok"] && sound.searchIndexes.isEmpty && !sound.isUnreadable)
        // The words themselves are the library's, and nothing touched them.
        let again = try LibraryStore.open(at: package.root, options: clock.options)
        #expect(try await again.items([items[0]]).first?.description?.words == "A teal chair")
        try await again.close()
    }

    /// A check that was cut short says nothing of the index, which is left alone.
    @Test func aCheckThatWasInterruptedIsNoWordAboutTheIndex() async throws {
        let dir = try TempDir()
        let package = try await Self.made(dir, TestClock(Date()))
        var (interrupted, ended) = (0, false)
        for steps in stride(from: Int32(20), to: 40_000, by: 20) where !ended {
            let queue = try DatabaseQueue(
                path: package.databaseURL.path, configuration: .searchWords)
            try queue.inDatabase { db in
                sqlite3_progress_handler(db.sqliteConnection, steps, { _ in 1 }, nil)
                defer { sqlite3_progress_handler(db.sqliteConnection, 0, nil, nil) }
                do {
                    let sound = try LibraryStore.check(db)
                    #expect(sound.searchIndexes.isEmpty && !sound.isUnreadable, "\(steps)")
                    ended = true
                } catch let error as DatabaseError {
                    #expect(error.resultCode == .SQLITE_INTERRUPT, "\(steps): \(error)")
                    interrupted += 1
                }
            }
            try queue.close()
        }
        #expect(interrupted > 0 && ended)
    }

    @Test func whatAgreesIsLeftAsItIs() throws {
        let names = try Self.files.contentsOfDirectory(
            atPath: FixtureLibraryTests.fixtures.path
        ).filter { !$0.hasPrefix(".") }
        #expect(names.count >= 8)
        for name in names {
            let dir = try TempDir()
            let package = try Self.copy(ofFixture: name, in: dir)
            let queue = try DatabaseQueue(
                path: package.databaseURL.path, configuration: .searchWords)
            let sound = try queue.read(LibraryStore.check)
            #expect(sound.searchIndexes.isEmpty && !sound.isUnreadable, "\(name): \(sound)")
            try queue.close()
        }
    }

    /// One that a later migration makes has to be in the list of those that can be made again.
    @Test func everySearchIndexIsKnown() throws {
        let last = try #require(Schema.migrator().migrations.last)
        let (tables, indexes) = try LibraryStore.made(by: Schema.migrator(), upTo: last) { db in
            (
                try String.fetchAll(db, sql: "SELECT name FROM sqlite_master WHERE type = 'table'"),
                try String.fetchAll(
                    db,
                    sql: "SELECT name FROM sqlite_master WHERE sql LIKE 'CREATE VIRTUAL TABLE %'")
            )
        }
        let parts = tables.filter { name in
            indexes.contains { name == $0 || name.hasPrefix($0 + "_") }
        }
        #expect(!indexes.isEmpty)
        #expect(Set(parts).isSubset(of: LibraryStore.searchTables), "\(parts)")
    }

    /// Everything else that cannot be read is damage still, also when the index is broken as well.
    @Test func aTableOfTheLibraryThatCannotBeReadIsDamage() async throws {
        let dir = try TempDir()
        let clock = TestClock(Date())
        let package = try await Self.made(dir, clock)
        for table in ["item_search_data", "items"] {
            try Disagreement.pageUnreadable.spoil(table, package)
        }
        try Self.files.removeItem(at: package.cleanCloseURL)
        do {
            try await LibraryStore.open(at: package.root, options: clock.options).close()
            Issue.record("opened")
        } catch StoreError.integrityCheckFailed {}
        #expect(try LibraryStore.snapshots(libraryAt: package.root).isEmpty)
    }

    /// Nor does it cost the copies, which hold the same index.
    @Test func aCopyWhoseSearchIndexDisagreesIsWhole() async throws {
        let dir = try TempDir()
        let clock = TestClock(Date())
        let package = try await Self.made(dir, clock)
        let store = try LibraryStore.open(at: package.root, options: clock.options)
        let copy = try store.snapshot(reason: .daily)
        try await store.close()
        try Self.changeWithTool(
            copy.url,
            """
            UPDATE item_search_content SET c0 = 'Teal chair lamp';
            PRAGMA journal_mode = DELETE;
            """)
        #expect(LibraryStore.snapshotPassesCheck(copy))
        try LibraryStore.restore(libraryAt: package.root, from: copy, now: clock.now)
        _ = try await Self.read(package, clock.options) { _ in true }
        // A connection that read nothing before says what is so.
        let checks = try DatabaseQueue(
            path: package.databaseURL.path, configuration: .searchWords)
        let problems = try await checks.read { db in
            try String.fetchAll(db, sql: "PRAGMA integrity_check")
        }
        try checks.close()
        #expect(problems == ["ok"])
    }
}
