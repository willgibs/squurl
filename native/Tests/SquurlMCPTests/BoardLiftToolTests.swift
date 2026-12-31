import SquurlModels
import Synchronization
import Testing

@testable import SquurlMCP

/// `lift` and `put_back` of `edit_board`, over a stand-in for the core: which operations they come to.
@Suite struct BoardLiftToolTests {
    static let board: JSON = "brd_01JD3S00000000000000000001"
    static let item: JSON = "itm_01JD3S00000000000000000001"
    static func node(_ n: Int) -> JSON { .string("nod_0000000000000000000000000\(n)") }

    /// A picture 400 by 200 at 100, 100 with two things in it, and one cropped to its right half
    /// and with nothing in it.
    static func link(_ things: [JSON]) -> FakeLink {
        FakeLink(state: .connected(FakeLink.session(scopes: [.read, .canvas]))) { command, params in
            switch command {
            case "boards.get":
                let record: JSON = ["id": item, "kind": "image", "width": 800, "height": 400]
                return [
                    "board": ["id": board, "rev": 7], "nodes": .array(things), "items": [record],
                ]
            case "items.subjects":
                guard params["crop"] == nil else { return ["state": "ready", "subjects": []] }
                return [
                    "state": "ready",
                    "subjects": [
                        [
                            "at": ["x": 0.2, "y": 0.5], "outline": "M0 0Z",
                            "crop": ["x": 0.1, "y": 0.25, "w": 0.2, "h": 0.5],
                        ],
                        [
                            "at": ["x": 0.75, "y": 0.5], "outline": "M0 0Z",
                            "crop": ["x": 0.5, "y": 0.5, "w": 0.5, "h": 0.25],
                        ],
                    ],
                ]
            default: return ["board": ["id": board], "activityId": "act_1", "changed": 1]
            }
        }
    }

    static func picture(_ n: Int, _ more: [String: JSON] = [:]) -> JSON {
        [
            "id": node(n), "x": 100, "y": 100, "w": 400, "h": 200,
            "item": .object(["itemId": item].merging(more) { $1 }),
        ]
    }

    private func ops(
        _ things: [JSON], _ arguments: [String: JSON]
    ) async throws -> (ops: [JSON], said: String) {
        let link = Self.link(things)
        let agent = Harness(link: { _ in link })
        var all: [String: JSON] = ["id": Self.board]
        all.merge(arguments) { $1 }
        let result = await agent.call("edit_board", .object(all))
        #expect(!result.isError && result.schemaIssues.isEmpty, "\(result.structured)")
        let sent = link.sent.withLock { $0 }.filter { $0.command == "boards.applyOps" }
        #expect(sent.allSatisfy { $0.params["expectedRev"] == 7 } && sent.count < 2)
        return (sent.first?.params["ops"]?.array ?? [], result.summary)
    }

    @Test func aThingStaysWhereItIsAndItsBoxClosesAroundIt() async throws {
        let half: JSON = ["x": 0.5, "y": 0, "w": 0.5, "h": 1]
        let (lifted, said) = try await ops(
            [Self.picture(1), Self.picture(2, ["crop": half])],
            ["action": "lift", "nodeIds": [Self.node(1), Self.node(2)]])
        try #require(lifted.count == 1)
        #expect(lifted[0]["id"] == Self.node(1))
        let set = try #require(lifted[0]["set"])
        #expect(set["x"]?.double == 140 && set["y"]?.double == 150)
        #expect(set["w"]?.double == 360 && set["h"]?.double == 100)
        #expect(
            set["item"]?["lift"] == ["at": [["x": 0.2, "y": 0.5], ["x": 0.75, "y": 0.5]]])
        #expect(said.hasSuffix("Nothing stands out in 1 picture of them."), "\(said)")

        let (one, _) = try await ops(
            [Self.picture(1)],
            ["action": "lift", "nodeIds": [Self.node(1)], "at": ["x": 0.8, "y": 0.6]])
        #expect(one.first?["set"]?["x"]?.double == 300)
        #expect(one.first?["set"]?["item"]?["lift"] == ["at": [["x": 0.75, "y": 0.5]]])
    }

    /// Its sides are cut off, as they are for the eye.
    @Test func aBoxOfAnotherShapeKeepsThePartItShows() async throws {
        let square: JSON = [
            "id": Self.node(1), "x": 0, "y": 0, "w": 200, "h": 200, "item": ["itemId": Self.item],
        ]
        let link = Self.link([square])
        _ = await Harness(link: { _ in link }).call(
            "edit_board", ["action": "lift", "id": Self.board, "nodeIds": [Self.node(1)]])
        let asked = link.sent.withLock { $0 }.first { $0.command == "items.subjects" }
        let crop = asked?.params["crop"]
        #expect(crop?["x"]?.double == 0.25 && crop?["w"]?.double == 0.5)
        #expect(crop?["y"]?.double == 0 && crop?["h"]?.double == 1)
    }

    @Test func puttingBackGivesThePictureTheCropItHad() async throws {
        let crop: JSON = ["x": 0.5, "y": 0.5, "w": 0.25, "h": 0.25]
        let from: JSON = ["x": 0.5, "y": 0, "w": 0.5, "h": 1]
        let at: JSON = [["x": 0.6, "y": 0.6]]
        for (lift, x, w, back) in [
            (["at": at, "from": from] as JSON, 100.0, 800.0, from), (["at": at], -700, 1600, .null),
        ] {
            let (ops, _) = try await ops(
                [Self.picture(1, ["crop": crop, "lift": lift])],
                ["action": "put_back", "nodeIds": [Self.node(1)]])
            let set = try #require(ops.first?["set"])
            #expect(set["x"]?.double == x && set["w"]?.double == w)
            #expect(set["item"] == ["crop": back, "lift": .null])
        }
    }
}
