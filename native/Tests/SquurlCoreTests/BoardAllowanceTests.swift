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

        /// The texts of each board, and the character they were last written with.
        private var texts: [String: [String]] = [:]
        private var letter: UInt32 = 0x4E00

        /// Writes other words over some of a board's texts, which is as full of them as it can be.
        /// 10,000 characters of three bytes are kept once as they were and twice as they are (to do
        /// again, and to tell on an undo whether someone changed them since), so 100 texts keep a
        /// little over nine megabytes.
        func write(_ megabytes: Int, on board: String) async throws -> Reply {
            // Never the same twice: words written over themselves change nothing and cost nothing.
            letter += 1
            let text = String(
                repeating: Character(try #require(UnicodeScalar(letter))), count: 10_000)
            let some = try #require(texts[board]).prefix((megabytes * 100 + 8) / 9)
            let reply = try await session().send(
                "boards.applyOps",
                [
                    "id": board,
                    "ops": some.map {
                        ["op": "set", "id": $0, "set": ["text": ["text": text]]] as [String: Any]
                    },
                ])
            #expect(!reply.ok || reply.result["activityId"] is String, "it wrote nothing")
            return reply
        }

        /// A full board, made by the person: nothing of the agent's is spent on it.
        func board() async throws -> String {
            let person = try await session(.app)
            let made = try await person.send("boards.create", ["name": "Large"])
            let id = try #require((made.result["board"] as? [String: Any])?["id"] as? String)
            let text = String(repeating: "う", count: 10_000)
            let node: [String: Any] = ["x": 0, "y": 0, "w": 10, "h": 10, "text": ["text": text]]
            let filled = try await person.send(
                "boards.applyOps",
                ["id": id, "ops": Array(repeating: ["op": "add", "node": node], count: 100)])
            let nodes = try #require(filled.result["nodes"] as? [[String: Any]])
            texts[id] = nodes.compactMap { $0["id"] as? String }
            return id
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
