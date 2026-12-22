import Foundation
import SquurlCore
import SquurlModels
import SquurlStore

/// How long the core takes with boards as large as they get: a board of 5,000 things opened, moved
/// whole and moved in part, and 200 boards listed with their previews. Each command goes through a
/// session as the app's do, a request envelope in and a response envelope out, on a library this
/// makes in a folder of its own. No app and no window: `squurl-bench boards`.
public enum BenchBoards {
    public struct Line: Sendable {
        public var name: String
        /// Milliseconds, the middle run and the slowest.
        public var middle: Double
        public var slowest: Double
        public var request: Int
        public var response: Int
    }

    struct Failed: Error, CustomStringConvertible { var description: String }

    public static func run(in folder: URL, runs: Int = 9) async throws -> [Line] {
        let store = try LibraryStore.create(
            at: folder.appending(path: "Boards.squurllibrary"), name: "Boards")
        let core = Core(store: store)
        let app = try await core.openSession(
            id: store.appClientID, name: "Bench", kind: .app,
            scopes: [.read, .add, .organize, .canvas, .settings, .destroy])
        var lines: [Line] = []
        do {
            lines = try await measure(app, runs: runs)
        } catch {
            app.close()
            try? await store.close()
            throw error
        }
        app.close()
        try await store.close()
        return lines
    }

    private static func measure(_ app: Session, runs: Int) async throws -> [Line] {
        // Notes, some long enough to have a size: what an item costs here is its row.
        var items: [String] = []
        for page in 0..<25 {
            let inputs = (0..<200).map { index -> [String: Any] in
                let text = "note \(page * 200 + index) "
                return [
                    "kind": "note",
                    "text": index % 3 == 0 ? String(repeating: text, count: 20) : text,
                ]
            }
            let added = try await send(app, "items.add", ["inputs": inputs])
            items += (added["outcomes"] as? [[String: Any]] ?? []).compactMap {
                $0["id"] as? String
            }
        }

        // 5,000 things: 4,000 items, 600 colors and 400 texts.
        let large = try await board(app, "Large", Array(items.prefix(1000)))
        for page in 1..<4 {
            _ = try await send(
                app, "boards.addItems",
                ["id": large, "itemIds": Array(items[(page * 1000)..<((page + 1) * 1000)])])
        }
        let words = String(repeating: "Dyed with indigo, by hand. ", count: 3)
        _ = try await send(
            app, "boards.applyOps",
            [
                "id": large,
                "ops": (0..<1000).map { index -> [String: Any] in
                    var node: [String: Any] = ["x": index * 90, "y": -400, "w": 80, "h": 80]
                    if index % 5 < 3 {
                        node["color"] = ["color": "#1b3c6e"]
                    } else {
                        node["text"] = ["text": words, "face": "serif"]
                    }
                    return ["op": "add", "node": node]
                },
            ])
        let opened = try await send(app, "boards.get", ["id": large])
        let nodes = opened["nodes"] as? [[String: Any]] ?? []
        guard nodes.count == 5000 else { throw Failed(description: "\(nodes.count) things") }

        var lines: [Line] = []
        func time(_ name: String, _ command: String, _ params: (Int) -> [String: Any]) async throws
        {
            var times: [Double] = []
            var sizes = (0, 0)
            for run in 0..<runs {
                let request = try envelope(command, params(run))
                let started = ContinuousClock.now
                let reply = await app.handle(request)
                times.append((ContinuousClock.now - started) / .milliseconds(1))
                _ = try result(command, reply)
                sizes = (request.count, reply.count)
            }
            times.sort()
            lines.append(
                Line(
                    name: name, middle: times[times.count / 2], slowest: times[times.count - 1],
                    request: sizes.0, response: sizes.1))
        }

        try await time("open a board of 5,000 things", "boards.get") { _ in ["id": large] }
        try await time("move all 5,000", "boards.applyOps") { run in
            [
                "id": large,
                "ops": nodes.map { node -> [String: Any] in
                    let (x, y) = (node["x"] as? Double ?? 0, node["y"] as? Double ?? 0)
                    let to = Double(run % 2 == 0 ? 10 : 0)
                    return [
                        "op": "set", "id": node["id"] as Any, "set": ["x": x + to, "y": y + to],
                    ]
                },
            ]
        }
        try await time("move one of 5,000", "boards.applyOps") { run in
            [
                "id": large,
                "ops": [["op": "set", "id": nodes[7]["id"] as Any, "set": ["x": run + 20]]],
            ]
        }
        // The last move of all, taken back, made again, and so on.
        let moved = try await send(
            app, "boards.applyOps",
            [
                "id": large,
                "ops": nodes.map { ["op": "set", "id": $0["id"] as Any, "set": ["y": 77_000]] },
            ])
        var last = moved["activityId"] as? String ?? ""
        var undos: [Double] = []
        for _ in 0..<runs {
            let request = try envelope(
                "history.undo", ["target": ["kind": "activity", "id": last]])
            let started = ContinuousClock.now
            let reply = await app.handle(request)
            undos.append((ContinuousClock.now - started) / .milliseconds(1))
            last = (try result("history.undo", reply)["activityIds"] as? [String])?.first ?? ""
        }
        undos.sort()
        lines.append(
            Line(
                name: "undo or redo a move of all 5,000", middle: undos[undos.count / 2],
                slowest: undos[undos.count - 1], request: 0, response: 0))
        try await time("tidy up all 5,000", "boards.arrange") { run in
            ["id": large, "layout": run % 2 == 0 ? "grid" : "rows"]
        }

        // 200 boards of 100 things each, and the large one.
        for index in 0..<200 {
            _ = try await board(
                app, "Board \(index)", (0..<100).map { items[(index * 23 + $0 * 7) % items.count] })
        }
        try await time("list 201 boards with previews", "boards.list") { _ in [:] }
        try await time("a page of the activity log", "history.list") { _ in ["limit": 21] }

        // With all those moves in the log: every journal is looked through for the item.
        var gone = items.count - 1
        var deletions: [Double] = []
        for _ in 0..<3 {
            _ = try await send(app, "items.trash", ["ids": [items[gone]]])
            let request = try envelope("items.deleteForever", ["ids": [items[gone]]])
            let started = ContinuousClock.now
            _ = try result("items.deleteForever", await app.handle(request))
            deletions.append((ContinuousClock.now - started) / .milliseconds(1))
            gone -= 1
        }
        deletions.sort()
        lines.append(
            Line(
                name: "delete an item forever after all that", middle: deletions[1],
                slowest: deletions[2], request: 0, response: 0))

        // Every thing on a board is read to choose what its cover shows.
        for index in 0..<7 {
            let full = try await board(app, "Full \(index)", [items[index]])
            let ops = (1..<5000).map { place -> [String: Any] in
                let node: [String: Any] = [
                    "x": place % 80 * 210, "y": place / 80 * 160, "w": 200,
                    "h": 100 + place * 7 % 50, "item": ["itemId": items[(place + index) % 4000]],
                ]
                return ["op": "add", "node": node]
            }
            _ = try await send(app, "boards.applyOps", ["id": full, "ops": ops])
        }
        try await time("list 208 boards, eight of them full", "boards.list") { _ in [:] }
        return lines
    }

    private static func board(_ app: Session, _ name: String, _ items: [String]) async throws
        -> String
    {
        let made = try await send(app, "boards.create", ["name": name, "itemIds": items])
        guard let id = (made["board"] as? [String: Any])?["id"] as? String else {
            throw Failed(description: "boards.create gave no board")
        }
        return id
    }

    private static func envelope(_ command: String, _ params: [String: Any]) throws -> Data {
        try JSONSerialization.data(
            withJSONObject: ["v": 1, "id": "b", "command": command, "params": params])
    }

    private static func result(_ command: String, _ reply: Data) throws -> [String: Any] {
        let json = try JSONSerialization.jsonObject(with: reply) as? [String: Any]
        guard let result = json?["result"] as? [String: Any] else {
            throw Failed(
                description: "\(command): \(String(decoding: reply.prefix(500), as: UTF8.self))")
        }
        return result
    }

    private static func send(_ app: Session, _ command: String, _ params: [String: Any])
        async throws -> [String: Any]
    {
        try result(command, await app.handle(try envelope(command, params)))
    }
}
