import Foundation
import GRDB
import SquurlTestKit
import Testing

@testable import SquurlStore

/// Runs of Squurl one after the other, each of which ends somewhere, with this or that in between.
@Suite struct LookRunsTests {
    /// How a run ends.
    enum End: CaseIterable {
        case killed
        case killedOnceLookedThrough
        case closed
        case closedOnceLookedThrough
        case closedInTheMiddleOfTheLook
    }

    /// What happens before the next one.
    enum Between: CaseIterable {
        case nothing
        case aDay
        case anEarlierSquurl
    }

    /// The same numbers in every run of the tests.
    private struct Dice: RandomNumberGenerator {
        var state: UInt64
        mutating func next() -> UInt64 {
            state = state &* 6_364_136_223_846_793_005 &+ 1_442_695_040_888_963_407
            return state ^ (state >> 29)
        }
    }

    /// Opens and closes the library as a Squurl from before the look could be put off: it looks when it
    /// was not closed or the last look is a day old. Answers whether it did.
    private static func earlierSquurl(_ package: LibraryPackage, _ now: Date) throws -> Bool {
        let wasClosed = FileManager.default.fileExists(atPath: package.cleanCloseURL.path)
        let queue = try DatabaseQueue(
            path: package.databaseURL.path, configuration: .searchWords)
        defer { try? queue.close() }
        let looks = try queue.write { db in
            let last = try LibraryStore.lastLook(db)
            let isDue = last.map { now.millis - $0 >= LibraryStore.integrityCheckInterval } ?? true
            guard !wasClosed || isDue else { return false }
            try LibraryStore.noteLookPassed(db, now: now)
            return true
        }
        FileManager.default.createFile(atPath: package.cleanCloseURL.path, contents: nil)
        return looks
    }

    /// Whatever order they come in: a library that is whole always opens and is never called damaged, a
    /// look that is owed is never forgotten, and a bad end is followed by an opening that looks first.
    @Test(arguments: 1...12)
    func noLookThatIsOwedIsForgotten(_ seed: UInt64) async throws {
        var dice = Dice(state: seed)
        let (dir, clock) = (try TempDir(), TestClock())
        let made = try makeStore(dir, clock: clock)
        _ = try await made.addItem(fromFile: try dir.png("a.png"))
        try await made.close()
        let package = made.package
        var (isOwed, looksFirst) = (false, false)
        var story: [String] = []
        for _ in 0..<12 {
            let store = try LookTests.opened(dir, clock)
            if isOwed { #expect(store.ranIntegrityCheck || !store.isLookedThrough, "\(story)") }
            if looksFirst { #expect(store.ranIntegrityCheck, "\(story)") }
            if store.ranIntegrityCheck { isOwed = false }
            let (end, between) = (
                End.allCases.randomElement(using: &dice)!,
                Between.allCases.randomElement(using: &dice)!
            )
            story.append("\(end), \(between)")
            switch end {
            case .killedOnceLookedThrough, .closedOnceLookedThrough:
                #expect(store.lookThrough() == .passed, "\(story)")
                isOwed = false
            case .closedInTheMiddleOfTheLook:
                store.endLook()
                _ = store.lookThrough()
            case .killed, .closed: break
            }
            #expect(!LookTests.isMarked(store), "\(story)")
            switch end {
            case .killed, .killedOnceLookedThrough:
                // The lock goes with the process, and nothing is closed.
                store.lock.release()
                (isOwed, looksFirst) = (true, true)
            case .closed, .closedOnceLookedThrough, .closedInTheMiddleOfTheLook:
                try await store.close()
                looksFirst = false
            }
            switch between {
            case .nothing: break
            case .aDay:
                clock.advance(25 * 3600)
                isOwed = true
            case .anEarlierSquurl:
                let looked = try Self.earlierSquurl(package, clock.now)
                if isOwed { #expect(looked, "an earlier Squurl: \(story)") }
                if looked { isOwed = false }
                looksFirst = false
            }
        }
        let last = try LookTests.opened(dir, clock)
        #expect(last.lookThrough() == .passed, "\(story)")
        #expect(try await last.counts().library == 1)
        try await last.close()
    }

    /// A value that ends Squurl as soon as it is read, which is as it starts: once, and never again.
    @Test(arguments: Between.allCases)
    func aValueThatEndsSquurlDoesNotDoSoAtEveryStart(_ between: Between) async throws {
        let (dir, clock) = (try TempDir(), TestClock())
        let made = try makeStore(dir, clock: clock)
        _ = try await made.addItem(fromFile: try dir.png("a.png"))
        try await made.close()
        try SearchIndexAgainTests.change(made.package, "UPDATE items SET added_at = 'soon'")
        func kind(_ store: LibraryStore) async throws -> String? {
            try await store.pool.read { db in
                try String.fetchOne(db, sql: "SELECT typeof(added_at) FROM items")
            }
        }
        let ends = try LookTests.opened(dir, clock)
        #expect(try await kind(ends) == "text")
        ends.lock.release()
        if between == .aDay { clock.advance(25 * 3600) }
        let next = try LookTests.opened(dir, clock)
        #expect(try await kind(next) == "integer")
        try await next.close()
    }
}
