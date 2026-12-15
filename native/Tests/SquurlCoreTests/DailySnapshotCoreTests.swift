import Foundation
import Synchronization
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// The daily snapshot while the library stays open: checked hourly, taken 24 hours after the
/// newest daily one, put off by a burst of writes for at most six hours.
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

        var daily: [Snapshot] { (try? store.snapshots().filter { $0.reason == .daily }) ?? [] }
    }

    @Test func theFirstIsTakenAtTheFirstHourlyCheckThenOnceADay() throws {
        let o = try Open()
        o.core.expireIfDue()
        #expect(o.daily.isEmpty)  // not an hour yet
        o.clock.advance(3_600)
        o.core.expireIfDue()
        #expect(o.daily.count == 1)
        // Hourly checks for the rest of the day take nothing.
        for _ in 0..<23 {
            o.clock.advance(3_599)
            o.core.expireIfDue()
            o.clock.advance(1)
            o.core.expireIfDue()
        }
        #expect(o.daily.count == 1)
        o.clock.advance(3_600)
        o.core.expireIfDue()
        #expect(o.daily.count == 2)
        try o.store.close()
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
}
