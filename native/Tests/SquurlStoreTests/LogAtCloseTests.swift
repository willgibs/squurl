import Foundation
import GRDB
import SquurlTestKit
import Testing

@testable import SquurlStore

/// After a clean close `squurl.db` alone is the whole library, for whoever copies it by hand.
@Suite struct LogAtCloseTests {
    static func sizeOfLog(_ package: LibraryPackage) throws -> Int {
        let log = package.databaseURL.path + "-wal"
        guard FileManager.default.fileExists(atPath: log) else { return 0 }
        return try #require(
            try FileManager.default.attributesOfItem(atPath: log)[.size] as? Int)
    }

    /// The titles in a copy of `squurl.db` and nothing beside it, which has to be whole.
    static func titlesInACopy(of package: LibraryPackage, _ dir: TempDir) throws -> [String] {
        let copy = dir.url.appending(path: "copied by hand.db")
        try? FileManager.default.removeItem(at: copy)
        try FileManager.default.copyItem(at: package.databaseURL, to: copy)
        var configuration = Configuration.searchWords
        configuration.readonly = true
        let queue = try DatabaseQueue(
            path: copy.absoluteString + "?immutable=1", configuration: configuration)
        defer { try? queue.close() }
        return try queue.read { db in
            #expect(try String.fetchAll(db, sql: "PRAGMA quick_check") == ["ok"])
            return try String.fetchAll(db, sql: "SELECT title FROM items ORDER BY title")
        }
    }

    @Test func theDatabaseAloneIsTheWholeLibrary() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        // Two with other bytes: the same file twice is one item.
        for (seed, title) in ["Alder", "Birch"].enumerated() {
            _ = try await store.addItem(
                fromFile: dir.png("\(title).png", seed: UInt8(seed)), options: .init(title: title))
        }
        // A read that has just ended does not keep the log in use.
        _ = try await store.pool.read { db in try Int.fetchOne(db, sql: "SELECT 1") }
        #expect(try Self.sizeOfLog(store.package) > 0)
        try await store.close()
        #expect(try Self.sizeOfLog(store.package) == 0)
        #expect(try Self.titlesInACopy(of: store.package, dir) == ["Alder", "Birch"])
    }

    /// Somebody looks into the database with a tool of their own. The library closes all the same,
    /// and what could not be written back is in the log as before.
    @Test func whoReadsItWithAnotherToolKeepsNothingOpen() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        var configuration = Configuration.searchWords
        configuration.allowsUnsafeTransactions = true
        let tool = try DatabaseQueue(
            path: store.package.databaseURL.path, configuration: configuration)
        try await tool.writeWithoutTransaction { db in
            try db.execute(sql: "BEGIN; SELECT count(*) FROM items;")
        }
        _ = try await store.addItem(fromFile: dir.png("a.png"), options: .init(title: "Alder"))
        try await store.close()
        #expect(FileManager.default.fileExists(atPath: store.package.cleanCloseURL.path))
        try await tool.writeWithoutTransaction { db in try db.execute(sql: "COMMIT") }
        try tool.close()
        let next = try LibraryStore.open(at: dir.libraryURL)
        let titles = try await next.pool.read { db in
            try String.fetchAll(db, sql: "SELECT title FROM items")
        }
        #expect(titles == ["Alder"])
        try await next.close()
        #expect(try Self.titlesInACopy(of: next.package, dir) == ["Alder"])
    }

    /// Cut short at any moment it loses nothing, and the next one goes on.
    @Test func whatIsCutShortStaysInTheLog() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        try await store.pool.writeWithoutTransaction { db in
            try db.execute(sql: "PRAGMA wal_autocheckpoint = 0")
        }
        try store.seedSyntheticItems(
            count: 3_000, start: clock.now, taggedEvery: 10, tag: .generate(at: clock.now))
        for microseconds in stride(from: 0.0, to: 4_000, by: 200) {
            store.foldLog(atMost: microseconds / 1_000_000)
            let count = try await store.pool.read { db in
                try Int.fetchOne(db, sql: "SELECT count(*) FROM items")
            }
            #expect(count == 3_000)
        }
        try await store.close()
        #expect(try Self.titlesInACopy(of: store.package, dir).count == 3_000)
    }
}
