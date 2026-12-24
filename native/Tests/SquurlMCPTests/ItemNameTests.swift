import Foundation
import SquurlModels
import Testing

@testable import SquurlMCP

/// An agent gets the name a person sees on each item's card (lane AG2). The interface's rule and
/// this one run the same cases, and a real core's items reach every tool that returns them named.
@Suite struct ItemNameTests {
    static let casesFile = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        .deletingLastPathComponent().appending(path: "packages/app/src/shell/item-names.json")

    @Test func theInterfacesCasesNameAlike() throws {
        let file = try #require(JSON.parse(Data(contentsOf: Self.casesFile)))
        let cases = try #require(file["cases"]?.array)
        #expect(cases.count > 30)
        for entry in cases {
            let want = entry["name"]?.string ?? ""
            let got = ItemNames.name(entry["item"] ?? .null)
            #expect(
                Array(got.unicodeScalars) == Array(want.unicodeScalars),
                "\(entry["why"]?.string ?? ""): \(got)")
        }
    }

    /// The id of each record and the name it came with ("" for none).
    static func names(_ records: [JSON]?) -> [JSON: String] {
        Dictionary(
            (records ?? []).map { ($0["id"] ?? .null, $0["name"]?.string ?? "") },
            uniquingKeysWith: { first, _ in first })
    }

    @Test func untitledItemsReachAnAgentNamed() async throws {
        let fixture = try CoreFixture()
        try await fixture.core.start()
        let (h, _) = try await fixture.harness()
        func picture(_ width: Int) -> JSON {
            .string(makeImage(width: width, height: 48).base64EncodedString())
        }
        let added = await h.call(
            "add_items",
            [
                "inputs": [
                    // As the extension saves a picture: the page's title, a name nobody chose.
                    [
                        "kind": "image", "mime": "image/png", "base64": picture(64),
                        "sourceTitle": "Swiss Posters Archive",
                        "fileName": "3f2a9c0d1e4b5a6f7a8b9c0d.png",
                    ],
                    [
                        "kind": "image", "mime": "image/png", "base64": picture(65),
                        "fileName": "poster-final.png",
                    ],
                    ["kind": "note", "text": "Kerning notes: tighten the pairs"],
                    ["kind": "url", "url": "https://www.example.com/blog/kerning?x=1"],
                ]
            ])
        let ids = (added.structured["outcomes"]?.array ?? []).compactMap { $0["id"] }
        try #require(ids.count == 4)
        let want = Dictionary(
            uniqueKeysWithValues: zip(
                ids,
                [
                    "Swiss Posters Archive", "poster-final.png", "Kerning notes",
                    "example.com/blog/kerning",
                ]))
        let found = await h.call("search_items", [:])
        #expect(Self.names(found.structured["items"]?.array) == want)
        let got = await h.call("get_items", ["ids": .array(ids)])
        #expect(Self.names(got.structured["items"]?.array) == want)
        #expect(await fixture.core.waitUntilIngestIdle(timeout: .seconds(600)))
        let pictures = Array(ids.prefix(2))
        let seen = await h.call("view_image", ["ids": .array(pictures), "size": "thumbnail"])
        #expect(
            Self.names(seen.structured["images"]?.array)
                == want.filter { pictures.contains($0.key) })
        let similar = await h.call("find_similar", ["id": pictures[0]])
        for (id, name) in Self.names(similar.structured["items"]?.array) {
            #expect(name == want[id])
        }
        #expect(found.schemaIssues.isEmpty && got.schemaIssues.isEmpty && seen.schemaIssues.isEmpty)
        await fixture.core.stop()
    }
}
