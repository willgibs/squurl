import CoreGraphics
import Foundation
import Testing

@testable import SquurlShell

@Suite struct BridgeFrameTests {
    @Test func decodesRequest() throws {
        let body: [String: Any] = ["v": 1, "cmd": "items.query", "payload": #"{"limit":50}"#]
        let request = try BridgeRequest.decode(body)
        #expect(request == BridgeRequest(command: "items.query", payload: #"{"limit":50}"#))
    }

    @Test func rejectsMalformedBodies() {
        let bodies: [Any] = [
            "items.query",
            ["cmd": "items.query", "payload": "{}"],
            ["v": 2, "cmd": "items.query", "payload": "{}"],
            ["v": 1, "payload": "{}"],
            ["v": 1, "cmd": "items.query"],
            ["v": 1, "cmd": "items.query", "payload": ["limit": 50]],
            ["v": 1, "cmd": "query", "payload": "{}"],
        ]
        for body in bodies {
            #expect(throws: BridgeError.self) { try BridgeRequest.decode(body) }
        }
    }

    @Test func rejectsOversizedPayload() {
        let big = String(repeating: "x", count: BridgeRequest.maxPayloadBytes + 1)
        let body: [String: Any] = ["v": 1, "cmd": "items.add", "payload": big]
        #expect(throws: BridgeError.self) { try BridgeRequest.decode(body) }
    }

    @Test(arguments: [
        ("items.query", true), ("shell.contextMenu", true), ("canvas.applyOps", true),
        ("history.undo", true), ("a.b.c", true), ("items.v2", true),
        ("items", false), ("Items.query", false), (".query", false), ("items.", false),
        ("items..query", false), ("items.2query", false), ("items.qu ery", false),
        ("items.qüery", false), ("items/query", false), ("", false),
    ])
    func validatesNames(name: String, valid: Bool) {
        #expect(BridgeRequest.isValidName(name) == valid)
    }

    @Test func errorsEncodeAsJSON() throws {
        let error = BridgeError.unknownCommand("x.y")
        let decoded = try JSONDecoder().decode(BridgeError.self, from: Data(error.json.utf8))
        #expect(decoded == error)
        #expect(decoded.code == "unknown_command")
        struct Other: Error {}
        #expect(BridgeError.from(Other()).code == "failed")
        #expect(BridgeError.from(BridgeError.busy("x")).code == "busy")
    }

    @Test func eventQueueBatchesInOrder() throws {
        var queue = BridgeEventQueue()
        #expect(queue.drain() == nil)
        queue.append("items.changed", payload: #"{"ids":["a"]}"#)
        queue.append("agent.activity", payload: "null")
        let drained = queue.drain()
        let batch = try #require(drained)
        #expect(queue.isEmpty)
        let parsed = try JSONSerialization.jsonObject(with: Data(batch.utf8)) as? [[String]]
        #expect(parsed == [["items.changed", #"{"ids":["a"]}"#], ["agent.activity", "null"]])
    }

    @Test func eventQueueIsBounded() {
        var queue = BridgeEventQueue()
        for i in 0..<(BridgeEventQueue.maxPending + 5) {
            queue.append("a.b", payload: "\(i)")
        }
        #expect(queue.count == BridgeEventQueue.maxPending)
        #expect(queue.dropped == 5)
    }
}

@Suite struct TitleBarDoubleClickTests {
    @Test func doubleClickFollowsSystemSetting() {
        #expect(TitleBarDoubleClickAction(defaultsValue: nil) == .zoom)
        #expect(TitleBarDoubleClickAction(defaultsValue: "Maximize") == .zoom)
        #expect(TitleBarDoubleClickAction(defaultsValue: "Fill") == .zoom)
        #expect(TitleBarDoubleClickAction(defaultsValue: "Minimize") == .minimize)
        #expect(TitleBarDoubleClickAction(defaultsValue: "None") == .none)
    }
}
