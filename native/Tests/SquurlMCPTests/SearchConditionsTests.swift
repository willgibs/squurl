import Foundation
import Testing

@testable import SquurlMCP

/// The conditions `search_items` (and `find_similar`, which takes the same) send: `tag` and
/// `tags` as `tagIds` from one `tags.list`, `collectionId` joined to `collectionIds`, each id once.
@Suite struct SearchConditionsTests {
    static let poster = "tag_01JD3T00000000000000000001"
    static let swiss = "tag_01JD3T00000000000000000002"
    static let warm = "col_01JD3C00000000000000000001"
    static let cool = "col_01JD3C00000000000000000002"

    static func link() -> FakeLink {
        FakeLink { command, _ in
            switch command {
            case "tags.list":
                return [
                    "tags": [
                        ["id": .string(poster), "name": "Poster"],
                        ["id": .string(swiss), "name": "Swiss"],
                    ]
                ]
            case "items.query": return ["total": 0, "rows": [], "cursor": .null]
            default: return ["$error": ["code": "UNKNOWN_COMMAND", "message": "No."]]
            }
        }
    }

    @Test func everyTagAndCollectionIsSent() async throws {
        let link = Self.link()
        let h = Harness(link: { _ in link })
        let result = await h.call(
            "search_items",
            [
                "tag": "poster", "tags": ["SWISS", "Poster"], "collectionId": .string(Self.warm),
                "collectionIds": [.string(Self.cool)], "text": "grid",
            ])
        #expect(!result.isError, "\(result.json.serialized())")
        #expect(result.schemaIssues.isEmpty, "\(result.schemaIssues)")
        let sent = link.sent.withLock { $0 }
        #expect(sent.filter { $0.command == "tags.list" }.count == 1)
        let query = try #require(sent.first { $0.command == "items.query" })
        #expect(
            query.params["filter"]
                == [
                    "tagIds": [.string(Self.poster), .string(Self.swiss)],
                    "collectionIds": [.string(Self.warm), .string(Self.cool)], "text": "grid",
                ])
    }

    /// An agent reads the first page, so words start in the order of how well an item fits them. The
    /// core is asked for it by name: what it answers without a sort is the newest first.
    @Test(
        arguments: [
            (["text": "grid"], "best_match"),
            (["text": "grid", "tag": "Swiss"], "best_match"),
            (["text": "!!!"], "best_match"),
            (["text": "grid", "sort": "newest"], "newest"),
            // A color brings its own order, and white space is no search with words.
            (["text": "grid", "color": 255], nil),
            (["text": " \n"], nil),
            ([:], nil),
        ] as [([String: JSON], String?)])
    func wordsStartInBestMatch(_ args: [String: JSON], _ sort: String?) async throws {
        let link = Self.link()
        let h = Harness(link: { _ in link })
        let result = await h.call("search_items", .object(args))
        #expect(!result.isError, "\(result.json.serialized())")
        let query = try #require(
            link.sent.withLock { $0 }.first { $0.command == "items.query" })
        #expect(query.params["sort"]?.string == sort)
    }

    /// Items that only come closest are never told as found: the count is 0 and the sentence says it.
    @Test(
        arguments: [
            (
                ["words": 2, "most": 1, "missing": ["login"], "colors": []], 0,
                "No item has all of these words. Nothing mentions “login”. These are not matches, only the 3 items that come closest, the closest first; returning 1. Pass the cursor for more."
            ),
            (
                ["words": 2, "most": 1, "missing": [], "colors": ["red"]], 0,
                "No item has all of these words. These are not matches, only the 3 items that come closest, the closest first; returning 1. Pass the cursor for more."
            ),
            (
                ["words": 2, "most": 2, "missing": [], "colors": ["red"]], 3,
                "Found 3 items, reading “red” as color; returning 1. Pass the cursor for more."
            ),
            (
                ["words": 1, "most": 1, "missing": [], "colors": []], 3,
                "Found 3 items, though none has exactly these words; returning 1. Pass the cursor for more."
            ),
            (.null, 3, "Found 3 items; returning 1. Pass the cursor for more."),
        ] as [(JSON, Int, String)])
    func whatComesClosestIsToldApart(_ closest: JSON, _ total: Int, _ says: String) async throws {
        let id: JSON = "itm_01JD3V00000000000000000001"
        let link = FakeLink { command, _ in
            command == "items.query"
                ? [
                    "total": 3, "rows": [[id, 10, 10, .null]], "cursor": "next",
                    "closest": closest,
                ]
                : ["items": [["id": id, "kind": "image", "title": "Lamp"]], "missing": []]
        }
        let h = Harness(link: { _ in link })
        let result = await h.call("search_items", ["text": "red lamp"])
        #expect(!result.isError && result.schemaIssues.isEmpty, "\(result.schemaIssues)")
        #expect(result.summary == says)
        #expect(result.structured["total"] == .int(total))
        #expect(result.structured["closest"] ?? .null == closest)
        let query = try #require(link.sent.withLock { $0 }.first { $0.command == "items.query" })
        #expect(query.params["closest"] == true)
    }

    @Test func oneThatComesClosestIsSaidAsOne() {
        let told = ReadTools.found(
            1, closest: ["words": 2, "most": 1, "missing": [], "colors": []], returning: "1")
        #expect(told.total == 0)
        #expect(
            told.sentence
                == "No item has all of these words. This is not a match, only the item that comes closest; returning 1."
        )
    }

    @Test func onlyWordsAreAskedForWhatComesClosest() async throws {
        for args: JSON in [[:], ["text": " "], ["color": 255]] {
            let link = Self.link()
            let h = Harness(link: { _ in link })
            _ = await h.call("search_items", args)
            let query = try #require(
                link.sent.withLock { $0 }.first { $0.command == "items.query" })
            #expect(query.params["closest"] == nil)
        }
    }

    @Test func aNameThatNamesNoTagFindsNothing() async {
        let link = Self.link()
        let h = Harness(link: { _ in link })
        let result = await h.call("search_items", ["tags": ["Swiss", "Bauhaus"]])
        #expect(!result.isError)
        #expect(result.summary == ReadTools.noSuchTag)
        #expect(result.structured["total"] == 0)
        #expect(!link.sent.withLock { $0 }.contains { $0.command == "items.query" })
    }

    /// A color that is not an integer 0 to 0xFFFFFF is refused before anything is sent.
    @Test func aColorThatIsNotOneIsRefused() async {
        let bad: [JSON] = [
            "1f6feb", "#1f6feb", "", .int(-1), .int(16_777_216), .double(1.5), .bool(true),
            .null, ["r": 1],
        ]
        for tool in ["search_items", "find_similar"] {
            for value in bad {
                let link = FakeLink()
                let h = Harness(link: { _ in link })
                let base: [String: JSON] =
                    tool == "search_items" ? [:] : ["id": "itm_01JD3V00000000000000000001"]
                let result = await h.call(
                    tool, .object(base.merging(["color": value]) { a, _ in a }))
                #expect(result.errorCode == "INVALID", "\(tool) \(value)")
                #expect(link.commands.isEmpty, "\(tool) \(value)")
            }
        }
    }

    @Test func aColorIsSentAsTheFiltersColor() async throws {
        for tool in ["search_items", "find_similar"] {
            let link = FakeLink { command, _ in
                command == "items.query"
                    ? ["total": 0, "rows": [], "cursor": .null]
                    : ["rows": [], "distances": [], "state": "ready"]
            }
            let h = Harness(link: { _ in link })
            let id: JSON = "itm_01JD3V00000000000000000001"
            let command = tool == "search_items" ? "items.query" : "items.similar"
            let base: [String: JSON] = tool == "search_items" ? ["text": "grid"] : ["id": id]
            _ = await h.call(tool, .object(base.merging(["color": 2_060_267]) { a, _ in a }))
            _ = await h.call(tool, .object(base))
            let sent = link.sent.withLock { $0 }.filter { $0.command == command }
            #expect(sent.count == 2, "\(tool)")
            #expect(sent.first?.params["filter"]?["color"] == 2_060_267, "\(tool)")
            #expect(sent.last?.params["filter"]?["color"] == nil, "\(tool)")
        }
    }

    @Test(
        arguments: [
            ["tags": []], ["tags": .array(Array(repeating: "Poster", count: 21))],
            ["collectionIds": []],
        ] as [[String: JSON]])
    func listsHoldOneToTwenty(_ args: [String: JSON]) async {
        let h = Harness(link: { _ in Self.link() })
        #expect(await h.call("search_items", .object(args)).isError)
        var similar = args
        similar["id"] = "itm_01JD3V00000000000000000001"
        #expect(await h.call("find_similar", .object(similar)).isError)
    }
}
