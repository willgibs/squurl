import CoreGraphics
import Foundation
import ImageIO
import Testing
import UniformTypeIdentifiers

/// Boards by an agent, through the BUILT `squurl mcp` and the real service and core on a temporary
/// library: "make me a board of everything green in Posters, biggest first, and leave a note why".
@Suite(.serialized, .enabled(if: BuiltTool.honoursSocketOverride, BuiltTool.releaseReason))
struct AgentBoardsBinaryTests {
    static let organize = ["read", "add", "organize", "canvas"]
    static let green = 0x2E8B57
    static let boardsRefused =
        "Squurl has not allowed this agent to change boards. The user can change this in Squurl Settings › Agents."

    @Test func aBoardOfEverythingGreenBiggestFirstWithANoteWhy() async throws {
        let rig = try await ServiceRig()
        defer { rig.stop() }
        try await rig.turnAgentsOn()
        let posters = try await Self.collection(rig, "Posters")
        let greens = try await Self.pictures(
            rig, [(400, 300), (1600, 1200), (900, 1200), (640, 640)], Self.green, in: posters)
        _ = try await Self.pictures(rig, [(1000, 800), (500, 700)], 0xB22222, in: posters)
        let elsewhere = try await Self.pictures(rig, [(2000, 1500)], Self.green, in: nil)

        let agent = try CollectionAgent(rig, "claude-desktop")
        defer { agent.stop() }
        let (listed, _) = try await rig.pair(
            label: "claude-desktop", kind: "agent", scopes: Self.organize
        ) {
            try await agent.call("list_collections")
        }
        let collection = try #require(
            (listed.structured["collections"] as? [[String: Any]])?.first {
                $0["name"] as? String == "Posters"
            }?["id"] as? String)

        // What an agent does: find, sort by size, make the board, say why.
        var found: [[String: Any]] = []
        for _ in 0..<200 {
            let page = try await agent.call(
                "search_items",
                ["collectionId": collection, "color": Self.green, "limit": 100])
            found = page.structured["items"] as? [[String: Any]] ?? []
            if found.count == greens.count { break }
            try await Task.sleep(for: .milliseconds(100))
        }
        try #require(found.count == greens.count, "\(found)")
        let area = { (item: [String: Any]) in
            (item["width"] as? Int ?? 0) * (item["height"] as? Int ?? 0)
        }
        let biggestFirst = found.sorted { area($0) > area($1) }.compactMap { $0["id"] as? String }
        #expect(biggestFirst == [greens[1], greens[2], greens[3], greens[0]])
        let made = try await agent.call(
            "edit_board",
            ["action": "create", "name": "Green in Posters", "itemIds": biggestFirst])
        #expect(!made.isError, "\(made.structured)")
        let board = try #require((made.structured["board"] as? [String: Any])?["id"] as? String)
        let why = "Everything green in Posters, biggest first."
        let wrote = try await agent.call(
            "edit_board",
            ["action": "write", "id": board, "words": [["text": why, "side": "above"]]])
        #expect(!wrote.isError, "\(wrote.structured)")

        // The person's side: the board, whole, and each step as it was made, by name.
        let seen = try await rig.app("boards.get", ["id": board])
        let nodes = seen["nodes"] as? [[String: Any]] ?? []
        #expect(
            nodes.compactMap { ($0["item"] as? [String: Any])?["itemId"] as? String }
                == biggestFirst)
        #expect(nodes.compactMap { ($0["text"] as? [String: Any])?["text"] as? String } == [why])
        #expect(!Self.overlap(nodes), "\(nodes)")
        for activity in [made, wrote].compactMap({ $0.structured["activityId"] as? String }) {
            _ = try await rig.host.line {
                $0.hasPrefix("evt app ") && $0.contains("board.changed") && $0.contains(activity)
            }
        }
        let batch = try #require(wrote.structured["batchId"] as? String)
        #expect(made.structured["batchId"] as? String == batch)
        let history = try await rig.app("history.list", ["batchId": batch, "changes": true])
        let steps = history["activities"] as? [[String: Any]] ?? []
        #expect(
            steps.compactMap { $0["summary"] as? String } == [
                "Edited board Green in Posters", "Created board Green in Posters with 4 items",
            ])
        #expect(steps.allSatisfy { $0["clientName"] as? String == "Scenario" }, "\(steps)")

        // One step takes all of it back, and no picture is gone.
        _ = try await rig.app("history.undo", ["target": ["kind": "batch", "id": batch]])
        let boards = try await agent.call("list_boards")
        #expect((boards.structured["boards"] as? [Any])?.isEmpty == true)
        let left = try await agent.everyID([:]).ids
        #expect(Set(left).isSuperset(of: greens + elsewhere) && left.count == 7)
        let undoAgain = try await agent.call("undo", ["target": batch])
        #expect(undoAgain.isError, "\(undoAgain.structured)")
        #expect(await agent.process.finish() == 0)
    }

    /// Read reads boards and changes none; Organize as it was before boards changes none either,
    /// until the person picks the level again, which a connected agent has at once.
    @Test func onlyThePersonGivesBoards() async throws {
        let rig = try await ServiceRig()
        defer { rig.stop() }
        try await rig.turnAgentsOn()
        let made = try await rig.app("boards.create", ["name": "Mine"])
        let board = try #require((made["board"] as? [String: Any])?["id"] as? String)
        let agent = try CollectionAgent(rig, "before")
        defer { agent.stop() }
        let (listed, client) = try await rig.pair(
            label: "before", kind: "agent", scopes: ["read", "add", "organize"]
        ) {
            try await agent.call("list_boards")
        }
        #expect((listed.structured["boards"] as? [Any])?.count == 1)
        let id = try #require(client["id"] as? String)
        let rename: [String: Any] = ["action": "rename", "id": board, "name": "Not mine"]
        func name() async throws -> String? {
            let now = try await rig.app("boards.get", ["id": board])
            return (now["board"] as? [String: Any])?["name"] as? String
        }

        for scopes in [["read", "add", "organize"], ["read", "add"], ["read"]] {
            _ = try await rig.app("clients.update", ["id": id, "scopes": scopes])
            let refused = try await agent.call("edit_board", rename)
            #expect(refused.error?["code"] as? String == "SCOPE_DENIED", "\(scopes)")
            #expect(refused.sentence == Self.boardsRefused)
            #expect(try await !agent.call("get_board", ["id": board]).isError)
            #expect(try await name() == "Mine")
        }
        _ = try await rig.app("clients.update", ["id": id, "scopes": Self.organize])
        let allowed = try await agent.call("edit_board", rename)
        #expect(!allowed.isError, "\(allowed.structured)")
        #expect(try await name() == "Not mine")

        // Stopped by the person: nothing more gets through.
        _ = try await rig.app("clients.setPaused", ["id": id, "paused": true])
        let paused = try await agent.call("edit_board", rename)
        #expect(paused.sentence == "The user has paused agent access in Squurl.")
    }

    /// Revoked while its call is on the way: that change is there whole or not at all (one the core
    /// had begun still ends, `socket.md`), and nothing sent afterwards gets through.
    @Test func aRevokedAgentLeavesNoHalfOfAChange() async throws {
        let rig = try await ServiceRig()
        defer { rig.stop() }
        try await rig.turnAgentsOn()
        let made = try await rig.app("boards.create", ["name": "Large"])
        let board = try #require((made["board"] as? [String: Any])?["id"] as? String)
        // Many things, so that reading the board and working out the places takes a while.
        _ = try await rig.app(
            "boards.applyOps",
            [
                "id": board,
                "ops": (0..<4000).map { n in
                    [
                        "op": "add",
                        "node": [
                            "x": n % 80 * 20, "y": n / 80 * 20, "w": 10, "h": 10,
                            "color": ["color": "#808080"],
                        ] as [String: Any],
                    ]
                },
            ])
        @Sendable func write(_ agent: CollectionAgent, _ text: String) async throws -> ToolResult {
            try await agent.call(
                "edit_board",
                [
                    "action": "write", "id": board,
                    "words": Array(repeating: ["text": text], count: 3),
                ])
        }
        let rounds = 10
        var answered = Set<Int>()
        for round in 0..<rounds {
            let label = "painter-\(round)"
            // Set up from Settings: at most three apps a minute may ask.
            let created = try await rig.app(
                "clients.create",
                [
                    "kind": "agent", "label": label, "name": label, "scopes": Self.organize,
                    "setup": "manual",
                ])
            let id = try #require((created["client"] as? [String: Any])?["id"] as? String)
            let agent = try CollectionAgent(rig, label)
            defer { agent.stop() }
            #expect(try await !agent.call("list_boards").isError)
            async let call = write(agent, "before \(round)")
            try await Task.sleep(for: .milliseconds(round * 25))
            _ = try await rig.app("clients.revoke", ["id": id])
            let result = try await call
            if result.isError {
                MCPBinaryTests.expectRevoked(result)
            } else {
                answered.insert(round)
            }
            let (next, prompted) = try await rig.declining(label: label) {
                try await write(agent, "after \(round)")
            }
            MCPBinaryTests.expectRevoked(next)
            #expect(!prompted)
        }
        let seen = try await rig.app("boards.get", ["id": board])
        let texts = (seen["nodes"] as? [[String: Any]] ?? []).compactMap {
            ($0["text"] as? [String: Any])?["text"] as? String
        }
        #expect(!texts.contains { $0.hasPrefix("after") }, "\(texts)")
        for round in 0..<rounds {
            let written = texts.count { $0 == "before \(round)" }
            #expect(
                answered.contains(round) ? written == 3 : [0, 3].contains(written),
                "round \(round): \(written) of 3")
        }
        print("REVOKED while writing: \(answered.count) of \(rounds) had answered before")
    }

    // MARK: What the person has

    static func collection(_ rig: ServiceRig, _ name: String) async throws -> String {
        let made = try await rig.app("collections.create", ["name": name])
        return try #require((made["collection"] as? [String: Any])?["id"] as? String)
    }

    /// Pictures of one color, each of its own size; their ids.
    static func pictures(
        _ rig: ServiceRig, _ sizes: [(Int, Int)], _ color: Int, in collection: String?
    ) async throws -> [String] {
        let inputs = try sizes.map { width, height -> [String: Any] in
            let path = "\(rig.base)/\(color)-\(width)x\(height)-\(collection ?? "none").png"
            let context = try #require(
                CGContext(
                    data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                    space: CGColorSpace(name: CGColorSpace.sRGB)!,
                    bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue))
            context.setFillColor(
                CGColor(
                    srgbRed: Double(color >> 16) / 255, green: Double(color >> 8 & 255) / 255,
                    blue: Double(color & 255) / 255, alpha: 1))
            context.fill(CGRect(x: 0, y: 0, width: width, height: height))
            let destination = try #require(
                CGImageDestinationCreateWithURL(
                    URL(fileURLWithPath: path) as CFURL, UTType.png.identifier as CFString, 1, nil))
            CGImageDestinationAddImage(destination, try #require(context.makeImage()), nil)
            try #require(CGImageDestinationFinalize(destination))
            return ["kind": "file", "path": path]
        }
        var params: [String: Any] = ["inputs": inputs]
        if let collection { params["collectionId"] = collection }
        let added = try await rig.app("items.add", params)
        let ids = (added["outcomes"] as? [[String: Any]] ?? []).compactMap { $0["id"] as? String }
        try #require(ids.count == sizes.count, "\(added)")
        return ids
    }

    static func overlap(_ nodes: [[String: Any]]) -> Bool {
        let boxes = nodes.map { node in
            CGRect(
                x: node["x"] as? Double ?? 0, y: node["y"] as? Double ?? 0,
                width: node["w"] as? Double ?? 0, height: node["h"] as? Double ?? 0)
        }
        return boxes.indices.contains { a in
            boxes.indices.contains { b in
                a < b && !boxes[a].insetBy(dx: 0.01, dy: 0.01).intersection(boxes[b]).isNull
            }
        }
    }
}
