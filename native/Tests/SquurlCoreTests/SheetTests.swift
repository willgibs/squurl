import CoreGraphics
import Foundation
import ImageIO
import SquurlIngest
import SquurlModels
import Synchronization
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// `items.sheet` in the core: which items stand on a sheet, what the list says of them, who gets the
/// picture, and that nobody has more than one drawn at a time. How one is drawn is `SheetTests` in
/// SquurlIngest.
@Suite struct ContactSheetTests {
    static func picture(_ width: Int, _ height: Int, _ type: String = "public.png", seed: Int = 0)
        throws -> String
    {
        let context = try #require(
            CGContext(
                data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                space: CGColorSpace(name: CGColorSpace.sRGB)!,
                bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue))
        context.setFillColor(red: CGFloat(seed % 10) / 10, green: 0.4, blue: 0.6, alpha: 1)
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        let data = NSMutableData()
        let destination = try #require(
            CGImageDestinationCreateWithData(data, type as CFString, 1, nil))
        CGImageDestinationAddImage(destination, try #require(context.makeImage()), nil)
        #expect(CGImageDestinationFinalize(destination))
        return (data as Data).base64EncodedString()
    }

    /// Adds one input at a time, so that `oldest` is the order they are given in.
    static func add(_ session: Session, _ inputs: [[String: Any]]) async throws -> [String] {
        var ids: [String] = []
        for input in inputs {
            let added = try await session.send("items.add", ["inputs": [input]])
            let outcome = (added.result["outcomes"] as? [[String: Any]])?.first
            ids.append(try #require(outcome?["id"] as? String, "\(added.json)"))
            try await Task.sleep(for: .milliseconds(2))
        }
        return ids
    }

    static func entries(_ reply: Reply) -> [[String: Any]] {
        reply.result["entries"] as? [[String: Any]] ?? []
    }
    static func ids(_ reply: Reply) -> [String] {
        entries(reply).compactMap { $0["id"] as? String }
    }

    private func files(_ core: Core) -> [String] {
        (try? FileManager.default.contentsOfDirectory(atPath: core.pictures.folder.path)) ?? []
    }

    @Test func eachItemHasItsPlaceAndIsNamed() async throws {
        let h = try Harness()
        try await h.core.start()
        let app = try await h.session()
        let ids = try await Self.add(
            app,
            [
                [
                    "kind": "data", "mime": "image/png", "title": "Harbor",
                    "base64": try Self.picture(640, 480),
                ],
                [
                    "kind": "data", "mime": "image/gif", "fileName": "spin.gif",
                    "base64": try Self.picture(64, 48, "com.compuserve.gif", seed: 3),
                ],
                ["kind": "note", "text": "Quiet light on brass\nand more of it"],
                ["kind": "url", "url": "https://www.example.com/rings?from=mail"],
                [
                    "kind": "data", "mime": "text/plain", "fileName": "brief.txt",
                    "base64": Data("a brief".utf8).base64EncodedString(),
                ],
                [
                    "kind": "data", "mime": "image/png", "fileName": "broken.png",
                    "base64": Data(
                        Data(base64Encoded: try Self.picture(300, 200, seed: 5))!.prefix(60)
                    ).base64EncodedString(),
                ],
                [
                    "kind": "note", "text": String(repeating: "word ", count: 3000),
                    "title": String(repeating: "t", count: 500),
                ],
            ])
        #expect(await h.core.waitUntilIngestIdle())
        let reply = try await app.send("items.sheet", ["sort": "oldest"])
        #expect(reply.ok, "\(reply.json)")
        let entries = Self.entries(reply)
        #expect(entries.compactMap { $0["id"] as? String } == ids)
        #expect(entries.compactMap { $0["number"] as? Int } == Array(1...ids.count))
        #expect(
            entries.compactMap { $0["shows"] as? String } == [
                "picture", "picture", "words", "words", "words", "unavailable", "words",
            ], "\(entries)")
        #expect(
            entries.dropLast().map { $0["name"] as? String } == [
                "Harbor", "spin.gif", "Quiet light on brass", "example.com/rings", "brief.txt",
                "broken.png",
            ])
        #expect((entries.last?["name"] as? String)?.count == API.Limits.sheetNameMax)
        #expect(entries[0]["plays"] as? Bool == false && entries[2]["plays"] as? Bool == false)
        await h.core.stop()
    }

    @Test func aPictureStillBeingMadeSaysSo() async throws {
        // The core is not started, so nothing makes previews.
        let h = try Harness()
        let app = try await h.session()
        let ids = try await Self.add(
            app, [["kind": "data", "mime": "image/png", "base64": try Self.picture(64, 48)]])
        let reply = try await app.send("items.sheet")
        #expect(Self.ids(reply) == ids)
        #expect(Self.entries(reply).first?["shows"] as? String == "pending")
        #expect(reply.result["picture"] is [String: Any], "it has its place on a sheet")
    }

    /// What a filter finds is `items.query`'s answer, page by page, whatever the order and place.
    @Test func aSheetShowsWhatTheQueryFinds() async throws {
        let h = try Harness()
        let app = try await h.session()
        let ids = try await app.notes((1...23).map { "note \($0) \($0 % 2 == 0 ? "even" : "odd")" })
        try await app.send("items.hide", ["ids": [ids[3], ids[4]]])
        try await app.send("items.trash", ["ids": [ids[5], ids[6], ids[7]]])
        let made = try await app.send("collections.create", ["name": "Rings"])
        let collection = try #require(
            (made.result["collection"] as? [String: Any])?["id"] as? String)
        // One of them hidden, one trashed: a collection's sheet leaves both out.
        try await app.send(
            "collections.addItems",
            ["id": collection, "itemIds": [ids[0], ids[3], ids[5], ids[9], ids[10]]])
        let agent = try await h.session(.agent, scopes: [.read])
        let asked: [[String: Any]] = [
            [:], ["sort": "oldest"], ["filter": ["text": "even"], "sort": "newest"],
            ["filter": ["scope": "hidden"]], ["filter": ["scope": "trash"]],
            ["filter": ["scope": "all"]], ["filter": ["collectionIds": [collection]]],
            ["filter": ["text": "nothing like it"]],
        ]
        for params in asked {
            let query = try await agent.send("items.query", params)
            let found = (query.result["rows"] as? [[Any]] ?? []).compactMap { $0.first as? String }
            var (seen, numbers): ([String], [Int]) = ([], [])
            var next: [String: Any] = params
            var sheets = 0
            while sheets < 20 {
                next["limit"] = 4
                let sheet = try await agent.send("items.sheet", next)
                #expect(sheet.ok, "\(sheet.json)")
                #expect(sheet.result["total"] as? Int == found.count, "\(params)")
                seen += Self.ids(sheet)
                numbers += Self.entries(sheet).compactMap { $0["number"] as? Int }
                sheets += 1
                guard let cursor = sheet.result["cursor"] as? String else { break }
                next = ["cursor": cursor]
            }
            #expect(seen == found, "\(params)")
            #expect(numbers == Array(1..<(found.count + 1)), "\(params)")
            #expect(sheets == max(1, (found.count + 3) / 4), "\(params)")
        }
        let library = try await agent.send("items.sheet")
        #expect(Set(Self.ids(library)).isDisjoint(with: ids[3...7]))
        #expect(Self.ids(library).count == 18)
    }

    /// Between two sheets one item seen goes, one not yet seen goes, and a new one comes.
    @Test func numbersGoOnWhileTheLibraryChanges() async throws {
        let h = try Harness()
        let app = try await h.session()
        let ids = Array(try await app.notes((1...12).map { "note \($0)" }).reversed())
        let agent = try await h.session(.agent, scopes: [.read])
        var (seen, numbers): ([String], [Int]) = ([], [])
        var params: [String: Any] = ["sort": "newest", "limit": 4]
        for sheet in 1...4 {
            let reply = try await agent.send("items.sheet", params)
            #expect(reply.ok, "\(reply.json)")
            seen += Self.ids(reply)
            numbers += Self.entries(reply).compactMap { $0["number"] as? Int }
            if sheet == 1 {
                try await app.send("items.trash", ["ids": [ids[1], ids[6]]])
                try await app.send("items.hide", ["ids": [ids[7]]])
                _ = try await app.notes(["a late one"])
            }
            guard let cursor = reply.result["cursor"] as? String else { break }
            params = ["cursor": cursor, "limit": 4]
        }
        #expect(seen == ids.filter { $0 != ids[6] && $0 != ids[7] })
        #expect(numbers == Array(1...10))
    }

    @Test func byIDAsItemsMediaHasThem() async throws {
        let h = try Harness()
        let app = try await h.session()
        let ids = try await app.notes(["one", "two", "three"])
        try await app.send("items.hide", ["ids": [ids[0]]])
        try await app.send("items.trash", ["ids": [ids[1]]])
        let agent = try await h.session(.agent, scopes: [.read])
        let gone = "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E"
        let reply = try await agent.send(
            "items.sheet", ["ids": [ids[2], ids[1], gone, ids[2], ids[0]]])
        #expect(Self.ids(reply) == [ids[2], ids[1], ids[0]])
        #expect(reply.result["missing"] as? [String] == [gone])
        #expect(reply.result["total"] as? Int == 3 && reply.result["cursor"] is NSNull)
        let nobody = try await agent.send("items.sheet", ["ids": [gone]])
        #expect(nobody.result["picture"] is NSNull && Self.entries(nobody).isEmpty)
        for (key, value) in [
            ("filter", [:] as [String: Any]), ("sort", "newest"), ("limit", 3), ("cursor", "s1.x"),
        ] as [(String, Any)] {
            let refused = try await agent.send("items.sheet", ["ids": [ids[2]], key: value])
            #expect(refused.code == "INVALID")
            #expect(refused.issues.first?["path"] as? String == "$.params.\(key)")
        }
    }

    @Test func cursorsThatNameNoSheet() async throws {
        let h = try Harness()
        let app = try await h.session()
        _ = try await app.notes((1...3).map(String.init))
        let query = try await app.send("items.query", ["limit": 1])
        let theirs = try #require(query.result["cursor"] as? String)
        for cursor in [
            theirs, "s", "s1", "s1.", "s-1.\(theirs)", "s+1.\(theirs)", "s1234567890.\(theirs)",
            "sx.\(theirs)", "1.\(theirs)", "s1.s1.\(theirs)", "s٣.\(theirs)",
        ] {
            let reply = try await app.send("items.sheet", ["cursor": cursor])
            #expect(reply.code == "CURSOR_EXPIRED", "\(cursor): \(reply.json)")
        }
        let known = try await app.send("items.sheet", ["cursor": "s1.\(theirs)", "limit": 1])
        #expect(Self.entries(known).first?["number"] as? Int == 2)
    }

    @Test func onlyAProgramOnThisMacLearnsWhereTheFileIs() async throws {
        let h = try Harness()
        let app = try await h.session()
        _ = try await app.notes(["one", "two"])
        let mine = try await app.send("items.sheet", ["numbers": false, "maxSide": 300])
        let small = try #require(mine.result["picture"] as? [String: Any])
        #expect(small["path"] == nil && small["mime"] as? String == "image/jpeg")
        #expect(small["width"] as? Int ?? 999 <= 300 && small["height"] as? Int ?? 999 <= 300)
        #expect(files(h.core).isEmpty)

        for kind in [API.ClientKind.agent, .cli] {
            let reader = try await h.session(kind, scopes: [.read])
            let reply = try await reader.send("items.sheet")
            let picture = try #require(reply.result["picture"] as? [String: Any])
            let path = try #require(picture["path"] as? String)
            let data = try Data(contentsOf: URL(filePath: path))
            #expect(data.count == picture["byteSize"] as? Int && data.starts(with: [0xFF, 0xD8]))
            let source = try #require(CGImageSourceCreateWithData(data as CFData, nil))
            let image = try #require(CGImageSourceCreateImageAtIndex(source, 0, nil))
            #expect(image.width == picture["width"] as? Int)
            #expect(image.height == picture["height"] as? Int)
        }
        #expect(files(h.core).count == 2)
        let history = try await app.send("history.list", ["limit": 1])
        let newest = (history.result["activities"] as? [[String: Any]])?.first
        #expect(newest?["summary"] as? String == "Looked at 2 items on a contact sheet")
        // Nothing is drawn, and no file is left, for one whose read cannot be recorded.
        let batch = try #require(newest?["batchId"] as? String)
        let other = try await h.session(.agent, scopes: [.read])
        let refused = try await other.send("items.sheet", batch: BatchID(batch))
        #expect(refused.reason == "not_own_batch", "\(refused.json)")
        #expect(files(h.core).count == 2)
        await h.core.stop()
        #expect(files(h.core).isEmpty)
    }

    @Test func whoIsStoppedMeanwhileGetsNothing() async throws {
        let h = try Harness()
        let app = try await h.session()
        _ = try await app.notes(["one"])
        let agent = try await h.session(.agent, scopes: [.read])
        let stopped: @Sendable () -> Bool = { false }
        let reply = try await Asking.$stillAllowed.withValue(stopped) {
            try await agent.send("items.sheet")
        }
        #expect(!reply.ok, "\(reply.json)")
        #expect(files(h.core).isEmpty)
    }

    // MARK: Turns

    /// Who is being drawn for, and the most there ever were: of one client's at once, and of clients.
    private final class Crowd: Sendable {
        private let state = Mutex<(now: [ClientID: Int], own: Int, clients: Int)>(([:], 0, 0))

        func come(_ client: ClientID) {
            state.withLock { state in
                state.now[client, default: 0] += 1
                state.own = max(state.own, state.now[client] ?? 0)
                state.clients = max(state.clients, state.now.values.count { $0 > 0 })
            }
        }
        func go(_ client: ClientID) { state.withLock { $0.now[client, default: 0] -= 1 } }
        var most: (own: Int, clients: Int) { state.withLock { ($0.own, $0.clients) } }
    }

    @Test func oneAtATimeForEachClient() async throws {
        let turns = SheetTurns()
        let crowd = Crowd()
        try await withThrowingTaskGroup(of: Void.self) { group in
            for client in [ClientID.generate(), ClientID.generate()] {
                for _ in 0..<6 {
                    group.addTask {
                        try await turns.turn(client) {
                            crowd.come(client)
                            try await Task.sleep(for: .milliseconds(20))
                            crowd.go(client)
                        }
                    }
                }
            }
            try await group.waitForAll()
        }
        #expect(crowd.most.own == 1)
        #expect(crowd.most.clients == 2, "one client does not wait for another")
    }

    @Test func aLongLineIsRefusedAndOneThatGivesUpLetsTheNextOn() async throws {
        let turns = SheetTurns()
        let client = ClientID.generate()
        let begun = AsyncStream.makeStream(of: Void.self)
        let go = AsyncStream.makeStream(of: Void.self)
        let first = Task {
            try await turns.turn(client) {
                begun.continuation.yield()
                var letGo = go.stream.makeAsyncIterator()
                _ = await letGo.next()
                return 0
            }
        }
        var started = begun.stream.makeAsyncIterator()
        _ = await started.next()
        let ran = Sent<Int>()
        let waiting = (1...SheetTurns.waitingMax).map { number in
            Task {
                try await turns.turn(client) {
                    ran.add(number)
                    return number
                }
            }
        }
        while turns.waiting(client) < SheetTurns.waitingMax { await Task.yield() }
        let refused = await #expect(throws: CoreError.self) {
            try await turns.turn(client) { 99 }
        }
        #expect(refused?.error.code == .libraryLocked && refused?.error.retryable == true)
        waiting[2].cancel()
        go.continuation.yield()
        #expect(try await first.value == 0)
        for (index, task) in waiting.enumerated() where index != 2 {
            #expect(try await task.value == index + 1)
        }
        await #expect(throws: CancellationError.self) { try await waiting[2].value }
        #expect(ran.take().count == SheetTurns.waitingMax - 1)
        #expect(turns.waiting(client) == 0)
        #expect(try await turns.turn(client) { 7 } == 7)
    }
}
