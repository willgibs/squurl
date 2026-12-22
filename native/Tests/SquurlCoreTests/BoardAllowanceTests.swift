import Foundation
import SquurlModels
import SquurlStore
import Synchronization
import Testing

@testable import SquurlCore

/// How much one agent may change on boards, over what the shared scenario cannot reach: the library
/// opened again, and a clock that was wrong.
@Suite struct BoardAllowanceTests {
    private final class Desk {
        let dir: TempDir
        let agent = ClientID.generate()
        private(set) var core: Core

        init() throws {
            dir = try TempDir()
            let clock = Clock()
            self.clock = clock
            core = Core(
                store: try LibraryStore.create(
                    at: dir.url.appending(path: "Test.squurllibrary"), name: "Test",
                    options: .init(dailySnapshot: false, clock: { clock.now })))
        }

        final class Clock: Sendable {
            private let time = Mutex(Date(timeIntervalSince1970: 1_790_000_000))
            var now: Date { time.withLock { $0 } }
            func advance(_ seconds: Double) { time.withLock { $0 += seconds } }
        }
        let clock: Clock

        /// The library closed and opened again, as when the app starts again.
        func reopen() async throws {
            await core.stop()
            try await core.store.close()
            let clock = self.clock
            core = Core(
                store: try LibraryStore.open(
                    at: dir.url.appending(path: "Test.squurllibrary"),
                    options: .init(dailySnapshot: false, clock: { clock.now })))
        }

        func session(_ kind: API.ClientKind = .agent) async throws -> Session {
            try await core.openSession(
                id: kind == .app ? core.store.appClientID : agent, name: "Painter", kind: kind,
                scopes: kind == .app ? Harness.allScopes : [.read, .organize, .canvas])
        }

        /// Writes texts of 10,000 characters: 100 of them keep a little over a megabyte.
        func write(_ hundreds: Int, on board: String) async throws -> Reply {
            let text = String(repeating: "x", count: 10_000)
            return try await session().send(
                "boards.applyOps",
                [
                    "id": board,
                    "ops": (0..<hundreds * 100).map { _ in
                        [
                            "op": "add",
                            "node": ["x": 0, "y": 0, "w": 10, "h": 10, "text": ["text": text]],
                        ] as [String: Any]
                    },
                ])
        }

        func board() async throws -> String {
            let made = try await session().send("boards.create", ["name": "Large"])
            return try #require((made.result["board"] as? [String: Any])?["id"] as? String)
        }
    }

    private static func wait(_ reply: Reply) -> Double? {
        guard reply.reason == "board_changes" else { return nil }
        return (reply.error["details"] as? [String: Any])?["retryAfterMs"] as? Double
    }

    /// 24 MB: more than there is at once, and the rest is made good in a tenth of a day.
    private static func spend(_ desk: Desk, on board: String) async throws {
        for _ in 0..<4 { #expect(try await desk.write(6, on: board).ok) }
    }

    @Test func openingTheLibraryAgainGivesNothingBack() async throws {
        let desk = try Desk()
        let board = try await desk.board()
        try await Self.spend(desk, on: board)
        let before = try #require(Self.wait(try await desk.write(1, on: board)))
        #expect(before > 8_000_000)
        try await desk.reopen()
        let after = try #require(Self.wait(try await desk.write(1, on: board)))
        #expect(abs(after - before) < 1000, "\(before) and then \(after)")

        // Time makes it good, whether the library is open or not.
        desk.clock.advance(before / 1000 + 1)
        try await desk.reopen()
        #expect(try await desk.write(1, on: board).ok)
        #expect(Self.wait(try await desk.write(1, on: board)) != nil)
        // Another client is not the one that spent it, and the person is never limited.
        let person = try await desk.session(.app)
        #expect(try await person.send("boards.update", ["id": board, "name": "Mine"]).ok)
    }

    @Test func whatWasSpentLongAgoIsMadeGood() async throws {
        let desk = try Desk()
        let board = try await desk.board()
        try await Self.spend(desk, on: board)
        desk.clock.advance(2 * 86_400)
        try await desk.reopen()
        // All of it again, and no more than all.
        try await Self.spend(desk, on: board)
        #expect(Self.wait(try await desk.write(1, on: board)) != nil)
    }

    /// The clock was twenty days ahead while it was spent, and is put right.
    @Test func aClockPutRightDoesNotKeepAnAgentWaiting() async throws {
        for reopens in [false, true] {
            let desk = try Desk()
            let board = try await desk.board()
            desk.clock.advance(20 * 86_400)
            try await Self.spend(desk, on: board)
            desk.clock.advance(-20 * 86_400)
            if reopens { try await desk.reopen() }
            let wait = try #require(Self.wait(try await desk.write(1, on: board)))
            #expect(wait < 12_000_000, "\(wait)")
            desk.clock.advance(wait / 1000 + 1)
            #expect(try await desk.write(1, on: board).ok)
            // That one was made at a time that is true, so opening again changes nothing.
            desk.clock.advance(86_400)
            try await desk.reopen()
            #expect(try await desk.write(1, on: board).ok)
        }
    }

    /// Days of work under a clock that was ahead: once it is right, no more is waited for than the
    /// last of those days took.
    @Test func daysUnderAWrongClockDoNotAddUp() async throws {
        let desk = try Desk()
        desk.clock.advance(30 * 86_400)
        var board = ""
        for _ in 0..<4 {
            desk.clock.advance(86_400)
            board = try await desk.board()
            try await Self.spend(desk, on: board)
        }
        desk.clock.advance(-34 * 86_400)
        try await desk.reopen()
        let wait = try #require(Self.wait(try await desk.write(1, on: board)))
        #expect(wait < 12_000_000, "\(wait)")
    }

    @Test func anUndoCountsAndOneOfSomethingElseDoesNot() async throws {
        let desk = try Desk()
        let board = try await desk.board()
        let agent = try await desk.session()
        let wrote = try await desk.write(6, on: board)
        var last = try #require(wrote.result["activityId"] as? String)
        for _ in 0..<3 {
            let undone = try await agent.send(
                "history.undo", ["target": ["kind": "activity", "id": last]])
            last = try #require((undone.result["activityIds"] as? [String])?.first)
        }
        #expect(Self.wait(try await desk.write(1, on: board)) != nil)
        try await desk.reopen()
        #expect(Self.wait(try await desk.write(1, on: board)) != nil)
        let again = try await desk.session()
        let refused = try await again.send(
            "history.undo", ["target": ["kind": "activity", "id": last]])
        #expect(Self.wait(refused) != nil)
    }
}
