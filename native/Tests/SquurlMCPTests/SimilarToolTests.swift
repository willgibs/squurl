import Foundation
import Testing

@testable import SquurlMCP

/// `find_similar`: what it asks the core for, and the items it answers with, in the core's
/// order, each with its distance.
@Suite struct SimilarToolTests {
    static let start = "itm_01JD3V00000000000000000001"
    static let near = "itm_01JD3V00000000000000000002"
    static let far = "itm_01JD3V00000000000000000003"
    static let gone = "itm_01JD3V00000000000000000004"
    static let poster = "tag_01JD3T00000000000000000001"

    static func record(_ id: String, _ title: String) -> JSON {
        [
            "id": .string(id), "kind": "image", "title": .string(title), "width": 40,
            "height": 30, "addedAt": "2026-12-01T10:00:00.000Z",
            "tags": [["id": .string(poster), "name": "Poster"]], "collectionIds": [],
            "note": "not in a summary",
        ]
    }

    /// A core that knows one tag and answers `items.similar` with `rows`, `distances`, `state`.
    static func link(_ rows: [String], _ distances: [JSON], state: String) -> FakeLink {
        FakeLink { command, params in
            switch command {
            case "tags.list": return ["tags": [["id": .string(poster), "name": "Poster"]]]
            case "items.similar":
                return [
                    "rows": .array(rows.map { [.string($0), 40, 30, .null] }),
                    "distances": .array(distances), "state": .string(state),
                ]
            case "items.get":
                // Another order than asked, and one item gone since the core answered.
                let asked = params["ids"]?.array?.compactMap(\.string) ?? []
                return [
                    "items": .array(asked.reversed().filter { $0 != gone }.map { record($0, "T") }),
                    "missing": .array(asked.filter { $0 == gone }.map { .string($0) }),
                ]
            default: return ["$error": ["code": "UNKNOWN_COMMAND", "message": "No."]]
            }
        }
    }

    @Test func itemsComeNearestFirstWithTheirDistances() async throws {
        let link = Self.link([Self.near, Self.gone, Self.far], [0.0076, 0.3, 0.5], state: "ready")
        let h = Harness(link: { _ in link })
        let result = await h.call(
            "find_similar",
            ["id": .string(Self.start), "tag": "poster", "kinds": ["image"], "scope": "all"])
        #expect(!result.isError, "\(result.json.serialized())")
        #expect(result.schemaIssues.isEmpty, "\(result.schemaIssues)")
        #expect(result.parsedDataBlock == result.structured)
        let sent = try #require(link.sent.withLock { $0 }.first { $0.command == "items.similar" })
        #expect(
            sent.params == [
                "id": .string(Self.start), "limit": 24,
                "filter": ["kinds": ["image"], "scope": "all", "tagIds": [.string(Self.poster)]],
            ])
        let items = result.structured["items"]?.array ?? []
        #expect(items.compactMap { $0["id"]?.string } == [Self.near, Self.far])
        #expect(items.compactMap { $0["distance"] } == [0.0076, 0.5])
        #expect(items.first?["tags"] == ["Poster"])
        #expect(items.first?["note"] == nil)
        #expect(result.structured["state"] == "ready")
        #expect(result.summary == "Returning 2 items.")
    }

    /// A state other than `ready` is in the answer and, after the count, in one sentence.
    @Test(arguments: ["pending", "none"])
    func otherStatesAnswerWhatThereIs(_ state: String) async {
        let rows = state == "none" ? [] : [Self.near]
        let link = Self.link(rows, state == "none" ? [] : [0.25], state: state)
        let h = Harness(link: { _ in link })
        let result = await h.call("find_similar", ["id": .string(Self.start), "limit": 100])
        #expect(!result.isError, "\(result.json.serialized())")
        #expect(result.schemaIssues.isEmpty, "\(result.schemaIssues)")
        let sent = link.sent.withLock { $0 }.first { $0.command == "items.similar" }
        #expect(sent?.params == ["id": .string(Self.start), "limit": 100])
        #expect(result.structured["items"]?.array?.count == rows.count)
        #expect(result.structured["state"] == .string(state))
        let sentence =
            state == "none"
            ? "Returning 0 items. This item has no picture to compare."
            : "Returning 1 item. Some pictures are not read yet; ask again later for more."
        #expect(result.summary == sentence)
    }

    /// Without the read scope, and while access is paused, `find_similar` is refused exactly as
    /// `search_items` is: the same error, in the same words, and nothing asked of the core
    /// without the scope.
    @Test func refusedExactlyAsSearchItemsIs() async {
        let unscoped = FakeLink(state: .connected(FakeLink.session(scopes: [.add, .organize])))
        let paused = FakeLink { _, _ in
            [
                "$error": [
                    "code": "ACCESS_DENIED", "message": "paused", "retryable": true,
                    "details": ["reason": "paused"],
                ]
            ]
        }
        for link in [unscoped, paused] {
            let h = Harness(link: { _ in link })
            let search = await h.call("search_items", ["text": "poster"])
            let similar = await h.call("find_similar", ["id": .string(Self.start)])
            #expect(search.isError && similar.isError)
            #expect(similar.errorCode == search.errorCode)
            #expect(similar.summary == search.summary)
            #expect(similar.structured == search.structured)
        }
        #expect(unscoped.commands.isEmpty)
        #expect(
            await Harness(link: { _ in unscoped }).call("find_similar", ["id": .string(Self.start)])
                .errorCode == "SCOPE_DENIED")
        #expect(
            await Harness(link: { _ in paused }).call("find_similar", ["id": .string(Self.start)])
                .summary == ToolError.Sentence.paused)
    }

    @Test func anUnknownTagFindsNothingWithoutAskingForPictures() async {
        let link = Self.link([Self.near], [0.1], state: "ready")
        let h = Harness(link: { _ in link })
        let result = await h.call("find_similar", ["id": .string(Self.start), "tag": "nope"])
        // Nothing was compared, so there is no `state` to give.
        #expect(result.structured == ["items": []])
        #expect(result.schemaIssues.isEmpty, "\(result.schemaIssues)")
        #expect(result.summary == "No tag has that name; found 0 items.")
        #expect(link.commands == ["tags.list"])
    }

    @Test(arguments: [
        ["id": .string(SimilarToolTests.start), "limit": 101] as JSON,
        ["id": .string(SimilarToolTests.start), "limit": 0],
        ["id": .string(SimilarToolTests.start), "cursor": "q1"], [:],
        // Values of the wrong kind, refused before the core is asked.
        ["id": 5], ["id": .null], ["id": [.string(SimilarToolTests.start)]],
        ["id": .string(SimilarToolTests.start), "limit": 1.5],
        ["id": .string(SimilarToolTests.start), "limit": "24"],
        ["id": .string(SimilarToolTests.start), "limit": -1],
        ["id": .string(SimilarToolTests.start), "limit": .null],
        ["id": .string(SimilarToolTests.start), "tag": 5],
    ])
    func argumentsOutsideTheToolAreInvalid(_ arguments: JSON) async {
        let link = Self.link([], [], state: "ready")
        let h = Harness(link: { _ in link })
        let result = await h.call("find_similar", arguments)
        #expect(result.isError)
        #expect(result.errorCode == "INVALID", "\(result.json.serialized())")
        #expect(link.commands.isEmpty)
    }
}
