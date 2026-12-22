import Foundation
import GRDB
import SquurlModels
import Testing

@testable import SquurlStore

@Suite struct SnapshotTests {
    @Test func snapshotsAndRestores() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        let first = try await store.addItem(fromFile: try dir.png("a.png", seed: 1)).itemID
        let snapshot = try store.snapshot()
        #expect(snapshot.reason == .manual)
        clock.advance(5)
        _ = try await store.addItem(fromFile: try dir.png("b.png", seed: 2))
        #expect(try await store.queryLayout().total == 2)
        try await store.close()

        clock.advance(5)
        try LibraryStore.restore(libraryAt: dir.libraryURL, from: snapshot, now: clock.now)
        let restored = try LibraryStore.open(at: dir.libraryURL, options: clock.options)
        let page = try await restored.queryLayout()
        #expect(page.rows.map(\.id) == [first])
        let reasons = try restored.snapshots().map(\.reason)
        #expect(reasons == [.prerestore, .manual])
        // The pre-restore snapshot holds the state that was replaced.
        let undoRestore = try #require(try restored.snapshots().first)
        try await restored.close()
        try LibraryStore.restore(libraryAt: dir.libraryURL, from: undoRestore, now: clock.now)
        let again = try LibraryStore.open(at: dir.libraryURL, options: clock.options)
        #expect(try await again.queryLayout().total == 2)
        try await again.close()
    }

    @Test func snapshotsBeforeAMigration() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        _ = try await store.addItem(fromFile: try dir.png("a.png"))
        try await store.close()

        var options = clock.options
        options.extraMigrations = [
            (
                "v2-test",
                { db in try db.execute(sql: "ALTER TABLE items ADD COLUMN test_extra TEXT") }
            )
        ]
        let upgraded = try LibraryStore.open(at: dir.libraryURL, options: options)
        let snapshots = try upgraded.snapshots()
        #expect(snapshots.map(\.reason) == [.premigration])
        let columns = try await upgraded.pool.read { db in try db.columns(in: "items").map(\.name) }
        #expect(columns.contains("test_extra"))
        try await upgraded.close()

        // The snapshot is a readable database from before the migration, with the data.
        let queue = try DatabaseQueue(path: snapshots[0].url.path, configuration: .searchWords)
        let (count, old) = try await queue.read { db in
            (
                try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM items"),
                try db.columns(in: "items").map(\.name)
            )
        }
        #expect(count == 1)
        #expect(!old.contains("test_extra"))
        try queue.close()
    }

    @Test func dailySnapshotsKeepSevenDailyAndFourWeekly() throws {
        let dir = try TempDir()
        let clock = TestClock(Date(timeIntervalSince1970: 1_790_000_000))
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        let store = try makeStore(dir, clock: clock)
        #expect(try store.snapshotIfDue(calendar: calendar) != nil)
        #expect(try store.snapshotIfDue(calendar: calendar) == nil)  // once a day
        for _ in 0..<59 {
            clock.advance(86_400)
            #expect(try store.snapshotIfDue(calendar: calendar) != nil)
        }
        let daily = try store.snapshots().filter { $0.reason == .daily }
        #expect(daily.count == 11)
        let days = daily.map { calendar.dateComponents([.year, .month, .day], from: $0.date) }
        #expect(Set(days).count == 11)
        let newest = daily.prefix(7).map(\.date)
        for (index, date) in newest.enumerated() {
            #expect(
                calendar.isDate(
                    date, inSameDayAs: clock.now.addingTimeInterval(-86_400 * Double(index))))
        }
        let weeks = daily.dropFirst(7).map {
            calendar.dateComponents([.yearForWeekOfYear, .weekOfYear], from: $0.date)
        }
        #expect(Set(weeks).count == 4)
        // Opening takes none, due or not: that is the core's, once the library is open.
        try store.close()
        clock.advance(86_400)
        var options = clock.options
        options.dailySnapshot = true
        let reopened = try LibraryStore.open(at: dir.libraryURL, options: options)
        #expect(try reopened.snapshots().filter { $0.reason == .daily } == daily)
        #expect(try reopened.dailySnapshotDue())
        try reopened.close()
    }
}
