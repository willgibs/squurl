import Foundation
import SquurlCore
import SquurlModels
import Testing

@testable import SquurlMCP

/// An agent adds a link together with the page it was found on and reads both addresses back.
@Suite struct LinkURLToolTests {
    @Test func aLinkAddedWithItsPageKeepsBothAddresses() async throws {
        let fixture = try CoreFixture()
        let (h, _) = try await fixture.harness()

        let added = await h.call(
            "add_items",
            [
                "inputs": [
                    [
                        "kind": "url", "url": "https://example.com/shot",
                        "sourceUrl": "https://example.com/gallery", "sourceTitle": "Gallery",
                    ]
                ]
            ])
        #expect(!added.isError, "\(added.json.serialized())")
        let id = try #require(added.structured["outcomes"]?.array?.first?["id"])

        let got = await h.call("get_items", ["ids": [id]])
        #expect(!got.isError, "\(got.json.serialized())")
        let item = got.structured["items"]?.array?.first
        #expect(item?["url"] == "https://example.com/shot")
        #expect(item?["sourceUrl"] == "https://example.com/gallery")
        #expect(item?["sourceTitle"] == "Gallery")

        let found = await h.call("search_items", [:])
        #expect(!found.isError, "\(found.json.serialized())")
        let summary = found.structured["items"]?.array?.first
        #expect(summary?["url"] == "https://example.com/shot")
        #expect(summary?["sourceUrl"] == "https://example.com/gallery")
    }
}
