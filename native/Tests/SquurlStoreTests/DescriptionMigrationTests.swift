import Foundation
import GRDB
import SquurlModels
import Testing

@testable import SquurlStore

/// A library from before descriptions, opened where the migration cannot end, and opened again.
@Suite struct DescriptionMigrationTests {
    /// A copy of a library that a build without descriptions wrote, with no room to spare in its
    /// database: the last one, or the one before, to which kept searches come first.
    private func earlier(_ dir: TempDir, _ name: String = "searches-2026-12") throws -> URL {
        let url = dir.url.appending(path: "Fixture.squurllibrary", directoryHint: .isDirectory)
        try FileManager.default.copyItem(
            at: FixtureLibraryTests.fixtures
                .appending(path: "\(name)/Fixture.squurllibrary"), to: url)
        let database = try DatabaseQueue(
            path: url.appending(path: "squurl.db").path, configuration: .searchWords)
        try database.vacuum()
        try database.close()
        return url
    }

    /// All that is in the database but the note of when it was last checked.
    private func contents(_ url: URL) throws -> [String: [String]] {
        let database = try DatabaseQueue(
            path: url.appending(path: "squurl.db").path, configuration: .searchWords)
        defer { try? database.close() }
        return try database.read { db in
            #expect(try String.fetchAll(db, sql: "PRAGMA integrity_check") == ["ok"])
            var all = ["schema": try String.fetchAll(db, sql: "SELECT name FROM sqlite_master")]
            for table in [
                "grdb_migrations", "items", "item_details", "item_tags", "collections", "searches",
                "activity", "changes",
            ] where try db.tableExists(table) {
                all[table] = try Row.fetchAll(db, sql: "SELECT * FROM \(table)").map { "\($0)" }
            }
            return all
        }
    }

    /// The disk is full after so many more pages, up to one fewer than it takes. Each leaves the library as it was, for this build
    /// and for the one before, and with room again it opens whole. In the older library the kept searches
    /// are written by then, and are taken back with it.
    @Test(arguments: ["searches-2026-12", "details-2026-12"], 0...4)
    func theDiskIsFullInTheMiddle(_ name: String, _ pages: Int) async throws {
        let dir = try TempDir()
        let url = try earlier(dir, name)
        let before = try contents(url)
        let ids = try #require(before["items"]).count

        var options = LibraryStore.OpenOptions(
            dailySnapshot: false, clock: { Date(timeIntervalSince1970: 1_798_200_000) })
        options.prepare = { db in
            let there = try Int.fetchOne(db, sql: "PRAGMA page_count") ?? 0
            _ = try Int.fetchOne(db, sql: "PRAGMA max_page_count = \(there + pages)")
        }
        let error = #expect(throws: DatabaseError.self) {
            try LibraryStore.open(at: url, options: options)
        }
        #expect(error?.resultCode == .SQLITE_FULL)
        #expect(try contents(url) == before)

        options.prepare = nil
        let store = try LibraryStore.open(at: url, options: options)
        let all = try await store.pool.read { db in
            try String.fetchAll(db, sql: "SELECT id FROM items")
        }
        #expect(all.count == ids)
        let id = try #require(
            try await store.queryLayout(ItemFilter(description: .wanted)).rows.first?.id)
        _ = try await store.writeDescriptions(
            [(id, "A quokka")], language: nil, replace: false, asPerson: true)
        #expect(try await store.queryLayout(ItemFilter(text: "quokka")).rows.map(\.id) == [id])
        try await store.close()
    }

    /// A build that knows nothing of descriptions refuses the library, with nothing in it changed.
    @Test func theBuildBeforeRefusesIt() async throws {
        let dir = try TempDir()
        let url = try earlier(dir)
        try await LibraryStore.open(at: url).close()
        let database = try DatabaseQueue(
            path: url.appending(path: "squurl.db").path, configuration: .searchWords)
        defer { try? database.close() }
        var before = DatabaseMigrator()
        for name in Schema.migrator().migrations where name != "v23_descriptions" {
            before.registerMigration(name) { _ in }
        }
        let superseded = try await database.read { [before] db in try before.hasBeenSuperseded(db) }
        #expect(superseded)
    }
}
