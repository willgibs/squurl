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

    static let notAllowed =
        "The user has not allowed this agent to use boards. They can: Squurl Settings › Agents, Allow Boards in this agent’s menu."

    @Test(.timeLimit(.minutes(5)))
    func aBoardOfEverythingGreenBiggestFirstWithANoteWhy() async throws {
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
        // Colors are read behind everything else: on a busy Mac long after the pictures are there.
        while found.count < greens.count {
            try await Task.sleep(for: .milliseconds(250))
            let page = try await agent.call(
                "search_items",
                ["collectionId": collection, "color": Self.green, "limit": 100])
            try #require(!page.isError, "\(page.structured)")
            found = page.structured["items"] as? [[String: Any]] ?? []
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

        // It looks at what it made, and learns no path.
        let looked = try await agent.call("view_board", ["id": board])
        #expect(!looked.isError, "\(looked.structured)")
        let image = try #require(looked.structured["image"] as? [String: Any])
        #expect((300...1536).contains(image["width"] as? Int ?? 0), "\(image)")
        #expect(!"\(looked.structured)".contains("/" + "tmp"))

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

    /// An app from before the levels named boards sees and changes none, and hears where the person
    /// can allow it. Once the person has agreed, a connected agent has what its level gives, at once:
    /// Read sees boards, Organize changes them.
    @Test func onlyThePersonGivesBoards() async throws {
        let rig = try await ServiceRig(prepare: BeforeBoards.write)
        defer { rig.stop() }
        let made = try await rig.app("boards.create", ["name": "Mine"])
        let board = try #require((made["board"] as? [String: Any])?["id"] as? String)
        let clients = try await rig.app("clients.list")["clients"] as? [[String: Any]] ?? []
        let agent = try CollectionAgent(rig, "organizer")
        defer { agent.stop() }
        let id = try #require(
            clients.first { $0["label"] as? String == "organizer" }?["id"] as? String)
        let rename: [String: Any] = ["action": "rename", "id": board, "name": "Not mine"]
        func name() async throws -> String? {
            let now = try await rig.app("boards.get", ["id": board])
            return (now["board"] as? [String: Any])?["name"] as? String
        }

        #expect(try await !agent.call("list_collections").isError)
        for (tool, arguments) in [
            ("list_boards", [:]), ("get_board", ["id": board]), ("view_board", ["id": board]),
        ] as [(String, [String: Any])] {
            let refused = try await agent.call(tool, arguments)
            #expect(refused.error?["code"] as? String == "SCOPE_DENIED", "\(tool)")
            #expect(refused.sentence == Self.notAllowed)
        }
        #expect(try await agent.call("edit_board", rename).isError)
        let activity = try await agent.call("list_activity")
        #expect(!activity.isError && !"\(activity.structured)".contains("Mine"))
        // The command line of the same time, which may undo what others did.
        let making = try #require(made["activityId"] as? String)
        let undo = try await rig.run(["undo", making])
        #expect(undo.code != 0 && undo.err.contains("Settings › Agents"), "\(undo)")
        #expect(try await name() == "Mine")

        // Trusted with less, it is given nothing new to read.
        _ = try await rig.app("clients.update", ["id": id, "scopes": ["read"]])
        #expect(try await agent.call("list_boards").sentence == Self.notAllowed)
        _ = try await rig.app("clients.update", ["id": id, "scopes": Self.organize])
        #expect(try await !agent.call("list_boards").isError)
        for scopes in [["read", "add"], ["read"]] {
            _ = try await rig.app("clients.update", ["id": id, "scopes": scopes])
            let refused = try await agent.call("edit_board", rename)
            #expect(refused.error?["code"] as? String == "SCOPE_DENIED", "\(scopes)")
            #expect(refused.sentence == Self.boardsRefused)
            #expect(try await !agent.call("get_board", ["id": board]).isError)
            // There is nothing on it: refused for that, and not for want of leave.
            let bare = try await agent.call("view_board", ["id": board])
            #expect(bare.error?["code"] as? String == "CONFLICT", "\(bare.structured)")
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
        let unseen = try await agent.call("view_board", ["id": board])
        #expect(unseen.sentence == "The user has paused agent access in Squurl.")
    }

    /// Two agents that send several calls at once, while the person adds things: every call is done,
    /// and nothing lies on anything else.
    @Test func whatIsWrittenAtTheSameTimeFindsItsOwnPlace() async throws {
        let rig = try await ServiceRig()
        defer { rig.stop() }
        try await rig.turnAgentsOn()
        let made = try await rig.app("boards.create", ["name": "Shared"])
        let board = try #require((made["board"] as? [String: Any])?["id"] as? String)
        let added = try await rig.app(
            "items.add", ["inputs": (0..<6).map { ["kind": "note", "text": "note \($0)"] }])
        let items = (added["outcomes"] as? [[String: Any]] ?? []).compactMap { $0["id"] as? String }
        var agents: [CollectionAgent] = []
        defer { for agent in agents { agent.stop() } }
        for label in ["one", "two"] {
            _ = try await rig.app(
                "clients.create",
                [
                    "kind": "agent", "label": label, "name": label, "scopes": Self.organize,
                    "setup": "manual",
                ])
            let agent = try CollectionAgent(rig, label)
            agents.append(agent)
            #expect(try await !agent.call("list_boards").isError)
        }
        let each = 8
        try await withThrowingTaskGroup(of: Void.self) { group in
            for (who, agent) in agents.enumerated() {
                for n in 0..<each {
                    group.addTask {
                        let call: [String: Any] =
                            n % 2 == 0
                            ? ["action": "write", "words": [["text": "\(who) says \(n)"]]]
                            : ["action": "color", "colors": ["#2e8b57", "#b22222"]]
                        let result = try await agent.call(
                            "edit_board", call.merging(["id": board]) { $1 })
                        #expect(!result.isError, "\(result.structured)")
                    }
                }
            }
            for item in items {
                _ = try await rig.app("boards.addItems", ["id": board, "itemIds": [item]])
            }
            try await group.waitForAll()
        }
        let seen = try await rig.app("boards.get", ["id": board])
        let nodes = seen["nodes"] as? [[String: Any]] ?? []
        #expect(nodes.count == agents.count * (each / 2 + each / 2 * 2) + items.count)
        #expect(!Self.overlap(nodes), "\(nodes)")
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
