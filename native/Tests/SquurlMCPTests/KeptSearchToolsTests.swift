import Foundation
import SquurlModels
import Testing

@testable import SquurlCore
@testable import SquurlMCP
@testable import SquurlStore

/// What an agent reads of the searches the user keeps: `list_collections` names them, and
/// `searchId` in `search_items`, `view_sheet` and `library_colors` stands for what one asks for.
@Suite struct KeptSearchToolsTests {
    static let id = "sch_01JD3S00000000000000000001"
    static let like = "sch_01JD3S00000000000000000002"
    static let chair = "itm_01JD3T00000000000000000009"
    static let poster = "tag_01JD3T00000000000000000001"

    static func link(knowing: Bool = true) -> FakeLink {
        FakeLink { command, _ in
            switch command {
            case "searches.list" where knowing:
                return [
                    "searches": [
                        [
                            "id": .string(id), "name": "Teal posters", "words": "grid",
                            "conditions": [
                                ["type": "tag", "id": .string(poster), "name": "poster"],
                                ["type": "color", "color": 1_215_620, "word": "teal"],
                            ], "position": 0, "rev": 3,
                            "createdAt": "2026-03-09T10:00:00.000Z",
                            "updatedAt": "2026-03-09T10:00:00.000Z",
                            "filter": [
                                "text": "grid", "tagIds": [.string(poster)], "color": 1_215_620,
                            ],
                        ],
                        [
                            "id": .string(like), "name": "Like Shell chair",
                            "conditions": [["type": "like", "id": .string(chair)]],
                            "position": 1, "rev": 4, "likeId": .string(chair), "filter": [:],
                            "createdAt": "2026-03-09T10:00:00.000Z",
                            "updatedAt": "2026-03-09T10:00:00.000Z",
                        ],
                    ]
                ]
            case "collections.list": return ["collections": []]
            case "items.query": return ["total": 0, "rows": [], "cursor": .null]
            case "items.sheet": return ["total": 0, "entries": [], "missing": [], "cursor": .null]
            case "library.colors": return ["colors": []]
            default: return ["$error": ["code": "UNKNOWN_COMMAND", "message": "No."]]
            }
        }
    }

    static func query(_ link: FakeLink, _ command: String) throws -> JSON {
        try #require(link.sent.withLock { $0 }.first { $0.command == command }).params
    }

    @Test func theyAreListedWithTheCollections() async throws {
        let link = Self.link()
        let result = await Harness(link: { _ in link }).call("list_collections")
        #expect(result.schemaIssues.isEmpty, "\(result.schemaIssues)")
        #expect(result.summary == "Squurl has 0 collections and 2 kept searches.")
        let first = result.structured["searches"]?.array?.first
        #expect(first?["name"] == "Teal posters" && first?["words"] == "grid")
        #expect(first?["conditions"]?.array?.count == 2)
        // What the conditions say already, and dates an agent has no use for.
        #expect(first?["filter"] == nil && first?["createdAt"] == nil)
    }

    @Test func aSquurlThatKnowsNoneListsTheCollectionsAlone() async throws {
        let link = Self.link(knowing: false)
        let result = await Harness(link: { _ in link }).call("list_collections")
        #expect(!result.isError && result.structured["searches"] == nil)
        #expect(result.summary == "Squurl has 0 collections.")
    }

    @Test func aSearchIsAskedForAsTheUserKeptIt() async throws {
        let filter: JSON = ["text": "grid", "tagIds": [.string(Self.poster)], "color": 1_215_620]
        let link = Self.link()
        let h = Harness(link: { _ in link })
        for (tool, command) in [
            ("search_items", "items.query"), ("view_sheet", "items.sheet"),
            ("library_colors", "library.colors"),
        ] {
            let result = await h.call(tool, ["searchId": .string(Self.id)])
            #expect(!result.isError, "\(result.json.serialized())")
            #expect(try Self.query(link, command)["filter"] == filter, "\(tool)")
        }
        // As the window shows it: the closest color first, and its words may be read as colors.
        let sent = try Self.query(link, "items.query")
        #expect(sent["closest"] == true && sent["sort"] == nil)
    }

    @Test func beforeACursorNothingIsLookedUp() async throws {
        let link = Self.link()
        let result = await Harness(link: { _ in link }).call(
            "search_items", ["searchId": .string(Self.id), "cursor": "abc"])
        #expect(!result.isError)
        #expect(!link.commands.contains("searches.list"))
    }

    @Test(
        arguments: [
            (["searchId": .string(id), "text": "blue"], "INVALID"),
            (["searchId": .string(id), "tag": "poster"], "INVALID"),
            (["searchId": .string(like)], "INVALID"),
            (["searchId": "sch_01JD3S00000000000000000009"], "NOT_FOUND"),
            (["searchId": "Teal posters"], "NOT_FOUND"),
        ] as [([String: JSON], String)])
    func whatItRefuses(_ args: [String: JSON], _ code: String) async throws {
        let link = Self.link()
        let result = await Harness(link: { _ in link }).call("search_items", .object(args))
        #expect(result.errorCode == code, "\(result.json.serialized())")
        #expect(!link.commands.contains("items.query"))
    }

    /// Against the real core: what the user keeps an agent can read and ask for, never change.
    @Test func onARealLibrary() async throws {
        let fixture = try CoreFixture()
        let (agent, _) = try await fixture.harness()
        _ = await agent.call(
            "add_items",
            [
                "inputs": [
                    ["kind": "note", "text": "Night garden"], ["kind": "note", "text": "Morning"],
                ]
            ])
        let kept = try await fixture.core.store.keepSearch(
            named: "Night", words: "night", conditions: [])
        let listed = await agent.call("list_collections")
        #expect(listed.structured["searches"]?.array?.first?["name"] == "Night")
        let found = await agent.call(
            "search_items", ["searchId": .string(kept.search.id.rawValue)])
        #expect(found.structured["total"] == 1, "\(found.json.serialized())")
    }
}
