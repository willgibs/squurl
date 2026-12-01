import Foundation
import Testing

@testable import SquurlMCP

/// `get_items` with `withImageText` adds the text read in each picture, as library text.
@Suite struct ImageTextToolTests {
    static func link() -> FakeLink {
        FakeLink { command, params in
            switch command {
            case "items.get":
                let ids = params["ids"]?.array ?? []
                return ["items": .array(ids.map { ["id": $0, "kind": "image"] }), "missing": []]
            case "items.imageText":
                let ids = params["ids"]?.array?.compactMap(\.string) ?? []
                let texts: [JSON] = ids.filter { $0.hasSuffix("1") }.map {
                    [
                        "id": .string($0), "text": "OPEN STUDIO\nDoors at ten", "truncated": false,
                        "languages": ["en"],
                    ]
                }
                return ["texts": .array(texts), "pending": [], "none": [], "missing": []]
            default: return [:]
            }
        }
    }

    @Test func withImageTextAddsTheTextInBatchesOfTwenty() async throws {
        let link = Self.link()
        let h = Harness(link: { _ in link })
        let ids: [JSON] = (0..<25).map { .string("itm_\($0)") }
        let result = await h.call("get_items", ["ids": .array(ids), "withImageText": true])
        #expect(!result.isError, "\(result.json.serialized())")
        #expect(result.schemaIssues.isEmpty)
        let items = result.structured["items"]?.array ?? []
        #expect(items.count == 25)
        let withText = items.filter { $0["imageText"] != nil }.compactMap { $0["id"]?.string }
        #expect(withText == ["itm_1", "itm_11", "itm_21"])
        #expect(items[1]["imageText"] == "OPEN STUDIO\nDoors at ten")
        #expect(items[1]["imageTextTruncated"] == false)
        #expect(items[0]["imageText"] == nil)
        #expect(link.commands == ["items.get", "items.imageText", "items.imageText"])
        #expect(try #require(result.parsedDataBlock) == result.structured)
    }

    @Test func withoutTheOptionNoTextIsAsked() async throws {
        let link = Self.link()
        let h = Harness(link: { _ in link })
        let result = await h.call("get_items", ["ids": ["itm_1"]])
        #expect(result.structured["items"]?.array?.first?["imageText"] == nil)
        #expect(link.commands == ["items.get"])
    }

    @Test func aCoreWithoutTheCommandStillReturnsTheRecords() async throws {
        let link = FakeLink { command, params in
            command == "items.get"
                ? ["items": [["id": "itm_1"]], "missing": []]
                : [
                    "$error": [
                        "code": "UNKNOWN_COMMAND", "message": "unknown command items.imageText",
                    ]
                ]
        }
        let h = Harness(link: { _ in link })
        let result = await h.call("get_items", ["ids": ["itm_1"], "withImageText": true])
        #expect(!result.isError)
        #expect(result.structured["items"]?.array?.count == 1)
        #expect(result.summary.contains("not available"))
    }
}
