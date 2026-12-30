import Foundation
import GRDB
import SquurlModels
import SquurlTestKit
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

    /// The clock was ahead once, and copies from then are dated in days to come. By their date they would
    /// be the newest for as long, and the one just taken the first to go.
    @Test func theCopyJustTakenStaysWhateverTheOthersAreDated() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        let year: TimeInterval = 365 * 86_400
        clock.advance(year)
        for _ in 0..<Snapshots.keptPerSafetyReason {
            clock.advance(1)
            try store.snapshot(reason: .prerestore)
        }
        clock.advance(-year)
        let copy = try store.snapshot()
        try await store.close()
        clock.advance(60)
        try LibraryStore.restore(libraryAt: dir.libraryURL, from: copy, now: clock.now)

        let left = try LibraryStore.snapshots(libraryAt: dir.libraryURL)
            .filter { $0.reason == .prerestore }
        #expect(left.count == Snapshots.keptPerSafetyReason + 1)
        #expect(left.contains { abs($0.date.timeIntervalSince(clock.now)) < 1 })
    }

    /// One copy more under a clock that is wrong, behind or ahead: at most one goes for it, and the newest
    /// one that was made in time stays. Then the clock is right again, and so it is once more.
    @Test func aWrongClockTakesNoMoreThanOneCopy() throws {
        let day: TimeInterval = 86_400
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try #require(TimeZone(identifier: "UTC"))
        /// What is left once those are gone that are past keeping, and how many went.
        func pruned(_ all: [Snapshot], _ reason: Snapshot.Reason, _ now: Date) -> ([Snapshot], Int)
        {
            let gone = Set(
                (reason == .daily
                    ? Snapshots.expiredDaily(all, calendar: calendar) { _ in true }
                    : Snapshots.expiredSafety(all, reason, now: now) { _ in true }).map(\.url))
            return (all.filter { !gone.contains($0.url) }, gone.count)
        }
        func copy(_ reason: Snapshot.Reason, _ date: Date, _ name: String) -> Snapshot {
            Snapshot(url: URL(filePath: "/copies/\(name)"), date: date, reason: reason)
        }
        for reason in [Snapshot.Reason.daily, .premigration, .prerestore] {
            for start in 0..<14 {
                var (all, now) = ([Snapshot](), Date(timeIntervalSince1970: 1_790_000_000))
                now += Double(start) * day
                for n in 0..<60 {
                    now += day
                    (all, _) = pruned(all + [copy(reason, now, "\(n)")], reason, now)
                }
                let newest = copy(reason, now, "59")
                for off in [-25 * 365, -365, -40, -10, -3, -1, 1, 3, 10, 40, 365, 25 * 365] {
                    let said = "\(reason) \(start) \(off)"
                    let wrong = now + Double(off) * day + 60
                    let (left, gone) = pruned(all + [copy(reason, wrong, "wrong")], reason, wrong)
                    #expect(gone <= 1 && left.contains(newest), "\(said)")
                    // Right again. A daily one is not due where there is one within a day.
                    let right = now + day
                    let isDue = !left.contains { abs($0.date.timeIntervalSince(right)) < day }
                    guard reason != .daily || isDue else { continue }
                    let (then, went) = pruned(left + [copy(reason, right, "right")], reason, right)
                    #expect(gone + went <= 2 && then.contains(newest), "\(said), and right again")
                    #expect(then.contains { $0.url.lastPathComponent == "right" }, "\(said)")
                    #expect(then.count <= 11, "\(said)")
                }
            }
        }
    }
}
