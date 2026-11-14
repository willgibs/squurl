import Foundation
import SquurlModels
import SquurlStore
import Testing

@testable import SquurlShell

/// `depth` arrays (or objects) around a 0.
private func nested(_ depth: Int, objects: Bool) -> String {
    String(repeating: objects ? #"{"a":"# : "[", count: depth) + "0"
        + String(repeating: objects ? "}" : "]", count: depth)
}

/// What the page sends is counted before it is parsed, like any other bytes from outside.
@Suite struct JSONLimitTests {
    @Test(arguments: [100, 500, 5_000, 100_000], [false, true])
    func anOpenFailureAnswersADeepRequestWithItsID(depth: Int, objects: Bool) throws {
        let request =
            #"{"v":1,"command":"library.info","params":{"deep":\#(nested(depth, objects: objects))},"id":"probe-1"}"#
        let reply = CoreConnection.openFailure(StoreError.libraryLocked, request: request)
        let json = try #require(try JSONSerialization.jsonObject(with: reply) as? [String: Any])
        #expect(json["id"] as? String == "probe-1")
        #expect((json["error"] as? [String: Any])?["code"] as? String == "LIBRARY_LOCKED")
    }

    @MainActor
    @Test(arguments: [100, 500, 5_000, 100_000], [false, true])
    func pagePayloadsNestedTooDeepAreBadRequests(depth: Int, objects: Bool) {
        let payload = #"{"drag":[],"noDrag":[],"x":\#(nested(depth, objects: objects))}"#
        #expect(throws: BridgeError.self) { try DragRegions.decode(payload) }
        #expect(throws: BridgeError.self) {
            try ShellPayload.decode([String: API.JSONValue].self, payload)
        }
    }

    @MainActor
    @Test func pagePayloadsAtTheLimitStillDecode() throws {
        let payload = #"{"drag":[],"noDrag":[],"x":\#(nested(63, objects: false))}"#
        _ = try DragRegions.decode(payload)
        #expect(try ShellPayload.decode([String: API.JSONValue].self, payload)["x"] != nil)
    }
}
