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

    /// The real Swift core answers `items.imageText` with UNKNOWN_COMMAND until lane BE2.
    @Test func theRealCoreStillReturnsTheRecordsAndSaysSo() async throws {
        let fixture = try CoreFixture()
        let (h, _) = try await fixture.harness()
        let added = await h.call(
            "add_items",
            [
                "inputs": [
                    [
                        "kind": "image", "mime": "image/png",
                        "base64": .string(makeImage().base64EncodedString()),
                    ]
                ]
            ])
        #expect(!added.isError, "\(added.json.serialized())")
        let id = try #require(added.structured["outcomes"]?.array?.first?["id"])
        let result = await h.call("get_items", ["ids": [id], "withImageText": true])
        #expect(!result.isError, "\(result.json.serialized())")
        #expect(result.schemaIssues.isEmpty, "\(result.schemaIssues)")
        #expect(try #require(result.parsedDataBlock) == result.structured)
        let items = result.structured["items"]?.array ?? []
        #expect(items.count == 1)
        #expect(items.first?["imageText"] == nil)
        #expect(result.summary.contains("not available"))
    }
}
