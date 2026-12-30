import Foundation
import SQLite3
import SquurlIngest
import SquurlModels
import SquurlTestKit
import Synchronization
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// The daily snapshot while the library is open: taken at the start when one is due, then 24 hours
/// after the newest daily one, put off by a burst of writes for at most six hours.
@Suite struct DailySnapshotCoreTests {
    final class Clock: Sendable {
        private let date = Mutex(Date(timeIntervalSince1970: 1_794_000_000))
        var now: Date { date.withLock { $0 } }
        func advance(_ seconds: TimeInterval) { date.withLock { $0 += seconds } }
    }

    struct Open {
        let dir: TempDir
        let clock: Clock
        let store: LibraryStore
        let core: Core

        init() throws {
            dir = try TempDir()
            let clock = Clock()
            self.clock = clock
            store = try LibraryStore.create(
                at: dir.url.appending(path: "Test.squurllibrary"), name: "Test",
                options: .init(dailySnapshot: false, clock: { clock.now }))
            core = Core(store: store, expiryClock: { clock.now })
        }

        /// The same library at its next launch.
        init(again last: Open) throws {
            (dir, clock) = (last.dir, last.clock)
            let clock = clock
            store = try LibraryStore.open(
                at: dir.url.appending(path: "Test.squurllibrary"),
                options: .init(dailySnapshot: false, clock: { clock.now }))
            core = Core(store: store, expiryClock: { clock.now })
        }

        var daily: [Snapshot] { (try? store.snapshots().filter { $0.reason == .daily }) ?? [] }
    }

    @Test func theFirstIsTakenAtTheFirstHourlyCheckThenOnceADay() async throws {
        let o = try Open()
        await o.core.expireIfDue()
        #expect(o.daily.isEmpty)  // not an hour yet
        o.clock.advance(3_600)
        await o.core.expireIfDue()
        #expect(o.daily.count == 1)
        // Hourly checks for the rest of the day take nothing.
        for _ in 0..<23 {
            o.clock.advance(3_599)
            await o.core.expireIfDue()
            o.clock.advance(1)
            await o.core.expireIfDue()
        }
        #expect(o.daily.count == 1)
        o.clock.advance(3_600)
        await o.core.expireIfDue()
        #expect(o.daily.count == 2)
        try await o.store.close()
    }

    @Test func aBurstOfWritesPutsItOffForAtMostSixHours() async throws {
        let o = try Open()
        o.core.copyIfDue(now: o.clock.now)
        #expect(o.daily.count == 1)
        o.clock.advance(86_400)
        // A write 10 seconds ago: put off, hour after hour.
        for _ in 0..<6 {
            _ = try await o.store.createCollection(named: "Busy")
            o.clock.advance(10)
            o.core.copyIfDue(now: o.clock.now)
            #expect(o.daily.count == 1)
            o.clock.advance(3_590)
        }
        // Six hours on, the copy is taken even in a burst, and only once.
        _ = try await o.store.createCollection(named: "Busy")
        o.clock.advance(10)
        o.core.copyIfDue(now: o.clock.now)
        #expect(o.daily.count == 2)
        o.core.copyIfDue(now: o.clock.now)
        #expect(o.daily.count == 2)
        try await o.store.close()
    }

    @Test func aQuietMinuteEndsThePutOff() async throws {
        let o = try Open()
        o.clock.advance(3_600)
        _ = try await o.store.createCollection(named: "Busy")
        o.core.copyIfDue(now: o.clock.now)
        #expect(o.daily.isEmpty)
        o.clock.advance(60)
        o.core.copyIfDue(now: o.clock.now)
        #expect(o.daily.count == 1)
        try await o.store.close()
    }

    /// The last write was made while the clock was ahead: it puts nothing off.
    @Test func aClockSetBackPutsNothingOff() async throws {
        let o = try Open()
        o.clock.advance(400 * 86_400)
        _ = try await o.store.createCollection(named: "Ahead")
        o.clock.advance(-400 * 86_400)
        o.core.copyIfDue(now: o.clock.now)
        #expect(o.daily.count == 1)
        try await o.store.close()
    }

    /// A look for a job that finds none commits a transaction, but writes nothing.
    @Test func aLookForWorkIsNotAWrite() async throws {
        let o = try Open()
        o.clock.advance(3_600)
        #expect(try await o.store.claimJobs(prefix: "ingest.", limit: 1).isEmpty)
        o.core.copyIfDue(now: o.clock.now)
        #expect(o.daily.count == 1)
        try await o.store.close()
    }

    /// Waits for `reached` (a minute at most, for a loaded machine).
    static func wait(_ what: String, until reached: () throws -> Bool) async throws {
        let deadline = ContinuousClock.now + .seconds(60)
        while try !reached() {
            guard ContinuousClock.now < deadline else {
                Issue.record("\(what) did not happen")
                return
            }
            try await Task.sleep(for: .milliseconds(5))
        }
    }

    /// The copy a launch takes is held just before its check: the core has started, a session
    /// opens and a write commits meanwhile.
    @Test func nothingWaitsForTheCopyAtTheStart() async throws {
        let dir = try TempDir()
        let store = try LibraryStore.create(
            at: dir.url.appending(path: "Test.squurllibrary"), name: "Test",
            options: .init(dailySnapshot: true))
        let held = DispatchSemaphore(value: 0)
        let reached = Mutex(false)
        store.copies.willCheck.withLock {
            $0 = {
                reached.withLock { $0 = true }
                held.wait()
            }
        }
        let core = Core(store: store)
        try await core.start()
        try await Self.wait("the copy at the start") { reached.withLock { $0 } }
        let session = try await core.openSession(
            id: store.appClientID, name: "Squurl", kind: .app, scopes: API.Scope.allCases)
        _ = try await store.createCollection(named: "Written meanwhile")
        #expect(try store.snapshots().isEmpty)
        held.signal()
        try await Self.wait("the copy") { try !store.snapshots().isEmpty }
        #expect(try store.snapshots().map(\.reason) == [.daily])
        session.close()
        await core.stop()
        try await store.close()
    }

    /// Ingest that cannot start is no reason to go without a copy.
    @Test func aLibraryWhoseIngestDoesNotStartIsCopied() async throws {
        let dir = try TempDir()
        let url = dir.url.appending(path: "Test.squurllibrary")
        try await LibraryStore.create(at: url, name: "Test").close()
        var database: OpaquePointer?
        #expect(sqlite3_open(url.appending(path: "squurl.db").path, &database) == SQLITE_OK)
        // It begins with what the last run left, and that fails. (Without its table the library would be
        // damaged, and of a damaged one no copy is made.)
        let stuck = """
            INSERT INTO jobs (kind, state, created_at, updated_at, rev)
            VALUES ('ingest.probe', 'running', 1, 1, 0);
            CREATE TRIGGER stuck BEFORE UPDATE ON jobs BEGIN SELECT RAISE(ABORT, 'stuck'); END;
            """
        #expect(sqlite3_exec(database, stuck, nil, nil, nil) == SQLITE_OK)
        #expect(sqlite3_close(database) == SQLITE_OK)
        let store = try LibraryStore.open(at: url)
        let core = Core(store: store)
        await #expect(throws: (any Error).self) { try await core.start() }
        try await Self.wait("the copy") { try !store.snapshots().isEmpty }
        await core.stop()
        try await store.close()
    }

    @Test func aCopyThatFailsIsLoggedAndTakenAtTheNextLook() async throws {
        let dir = try TempDir()
        let clock = Clock()
        let lines = Mutex<[String]>([])
        let store = try LibraryStore.create(
            at: dir.url.appending(path: "Test.squurllibrary"), name: "Test",
            options: .init(dailySnapshot: false, clock: { clock.now }))
        let core = Core(
            store: store, log: { line in lines.withLock { $0.append(line) } },
            expiryClock: { clock.now })
        let folder = store.package.snapshotsURL.path
        try FileManager.default.setAttributes([.posixPermissions: 0o500], ofItemAtPath: folder)
        guard access(folder, W_OK) != 0 else { return }  // running as root: nothing fails
        #expect(core.copyIfDue(now: clock.now) == .seconds(3_600))
        try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: folder)
        #expect(try FileManager.default.contentsOfDirectory(atPath: folder).isEmpty)
        let logged = lines.withLock { $0 }
        #expect(logged.count == 1 && logged[0].hasPrefix("daily snapshot failed: "))
        #expect(!logged[0].contains(dir.url.lastPathComponent), "\(logged)")
        clock.advance(3_600)
        core.copyIfDue(now: clock.now)
        #expect(try store.snapshots().map(\.reason) == [.daily])
        #expect(lines.withLock { $0.count } == 1)
        try await store.close()
    }

    /// The next look comes when the copy falls due or the minute could be quiet, an hour at most.
    @Test func aLookSaysWhenToLookAgain() async throws {
        let o = try Open()
        #expect(o.core.copyIfDue(now: o.clock.now) == .seconds(3_600))
        #expect(o.daily.count == 1)
        o.clock.advance(3_600)
        #expect(o.core.copyIfDue(now: o.clock.now) == .seconds(3_600))
        o.clock.advance(82_800 - 1_200)
        #expect(o.core.copyIfDue(now: o.clock.now) == .seconds(1_200))
        o.clock.advance(1_190)
        _ = try await o.store.createCollection(named: "Busy")
        o.clock.advance(10)
        #expect(o.core.copyIfDue(now: o.clock.now) == .seconds(50))
        #expect(o.daily.count == 1)
        o.clock.advance(50)
        o.core.copyIfDue(now: o.clock.now)
        #expect(o.daily.count == 2)
        try await o.store.close()
    }
}
