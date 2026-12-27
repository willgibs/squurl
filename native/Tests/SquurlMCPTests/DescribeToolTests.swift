import Foundation
import SquurlModels
import Testing

@testable import SquurlMCP

/// `describe_pictures`, and how an agent learns which pictures want a description.
@Suite struct DescribeToolTests {
    private func harness(_ answers: [String: JSON]) -> (Harness, FakeLink) {
        let link = FakeLink { command, _ in
            answers[command] ?? ["$error": ["code": "UNKNOWN_COMMAND", "message": "No."]]
        }
        return (Harness(link: { _ in link }), link)
    }

    private let one: JSON = "itm_01JD3V00000000000000000001"
    private let two: JSON = "itm_01JD3V00000000000000000002"

    @Test func whatWasNotWrittenIsSaidWithItsReason() async {
        let (h, link) = harness([
            "descriptions.write": [
                "outcomes": [
                    ["id": one, "status": "written"],
                    ["id": two, "status": "kept", "reason": "by_person"],
                    ["id": "itm_01JD3V00000000000000000003", "status": "removed"],
                    [
                        "id": "itm_01JD3V00000000000000000004", "status": "refused",
                        "reason": "address",
                    ],
                    ["id": "itm_01JD3V00000000000000000005", "status": "unchanged"],
                ], "activityId": "act_01JD3V00000000000000000001",
            ]
        ])
        let given: JSON = [
            "descriptions": [["id": one, "words": "A lamp"], ["id": two, "words": .null]],
            "language": "en",
        ]
        let result = await h.call("describe_pictures", given)
        #expect(!result.isError && result.schemaIssues.isEmpty, "\(result.schemaIssues)")
        #expect(link.sent.withLock { $0.last?.params } == given)
        #expect(
            result.summary
                == "Described 1 picture; removed 1 description; 1 said the same already; 1 kept as a person wrote it; 1 with a web or mail address."
        )
        #expect(result.structured["written"] == 1 && result.structured["removed"] == 1)
        #expect(result.structured["others"]?.array?.count == 3)
    }

    /// What an id looks like is the core's to say (`SchemaValidator`).
    @Test func aCallThatIsWrongIsRefusedBeforeAnythingIsAsked() async {
        let (h, link) = harness([:])
        let good: JSON = ["id": one, "words": "A lamp"]
        for args in [
            [:], ["descriptions": []], ["descriptions": [["id": one]]],
            ["descriptions": [["id": one, "words": "A lamp", "title": "Lamp"]]],
            ["descriptions": .array(Array(repeating: good, count: 51))],
        ] as [JSON] {
            #expect(await h.call("describe_pictures", args).errorCode == "INVALID", "\(args)")
        }
        #expect(link.commands.isEmpty)
    }

    /// A few hundred pictures are work the user agrees to first, said once and by the first answer.
    @Test func aLargeLibraryIsAgreedOnFirst() async {
        func page(_ total: Int) -> JSON { ["total": .int(total), "rows": [], "cursor": .null] }
        let (h, link) = harness(["items.query": page(8204)])
        let first = await h.call("search_items", ["description": "wanted"])
        #expect(
            first.summary.hasPrefix(
                "8204 pictures want a description. All of them are 165 sheets, about 2 hours, "))
        #expect(
            link.sent.withLock { $0.last?.params["filter"] } == ["description": "wanted"])
        for args in [
            ["description": "wanted", "cursor": "n1.x"], ["description": "written"], [:],
        ] as [JSON] {
            #expect(await h.call("search_items", args).summary.hasPrefix("Found 8204"), "\(args)")
        }
        let (few, _) = harness(["items.query": page(200)])
        #expect(
            await few.call("search_items", ["description": "wanted"]).summary.hasPrefix("Found"))
        let (some, _) = harness(["items.query": page(1000)])
        #expect(
            await some.call("search_items", ["description": "wanted"]).summary
                .contains("20 sheets, about 15 minutes,"))
    }

    @Test func aSummaryHoldsTheWordsAndNoMore() {
        let item: JSON = [
            "id": one, "kind": "image", "tags": [],
            "description": ["words": "A round lamp", "origin": "agent"],
        ]
        #expect(ItemRecords.summary(item)["description"] == "A round lamp")
    }

    /// The marks go from the picture an agent was shown to the words it writes of it, and it sees none
    /// of them. What it looked at last counts.
    @Test func whatWasLookedAtGoesWithTheWords() async throws {
        let dir = try TempDir()
        let root = dir.url.appending(path: "Lib.squurllibrary", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        let file = root.appending(path: "a.png")
        try makeImage().write(to: file)
        let (one, two) = (one, two)
        let link = FakeLink(state: .connected(FakeLink.session(root: root.path))) {
            command, params in
            switch command {
            case "items.sheet":
                return [
                    "total": 2, "missing": [], "cursor": .null, "picture": .null,
                    "entries": [
                        [
                            "number": 1, "id": one, "kind": "image", "plays": false,
                            "shows": "picture", "pictureVersion": "aaaa1111",
                        ],
                        [
                            "number": 2, "id": two, "kind": "image", "plays": false,
                            "shows": "pending",
                        ],
                    ],
                ]
            case "items.media":
                return [
                    "media": [
                        [
                            "id": one, "variant": "large", "mime": "image/png", "width": 64,
                            "height": 48, "byteSize": 100, "path": .string(file.path),
                            "pictureVersion": "bbbb2222",
                        ]
                    ], "missing": [], "pending": [],
                ]
            case "descriptions.write":
                return [
                    "outcomes": [
                        ["id": one, "status": "written", "reason": "earlier_picture"],
                        ["id": two, "status": "written"],
                    ], "activityId": .null,
                ]
            default: return ["items": [], "missing": []]
            }
        }
        let h = Harness(link: { _ in link })
        func marks() -> [JSON?] {
            link.sent.withLock { $0.last?.params["descriptions"]?.array ?? [] }
                .map { $0["pictureVersion"] }
        }
        let words: JSON = [
            "descriptions": [["id": one, "words": "A lamp"], ["id": two, "words": "A chair"]]
        ]
        _ = await h.call("describe_pictures", words)
        #expect(marks() == [nil, nil], "it has looked at neither")
        let sheet = await h.call("view_sheet", ["ids": [one, two]])
        #expect(!sheet.isError)
        #expect(sheet.structured["entries"]?.array?.first?["pictureVersion"] == nil)
        let told = await h.call("describe_pictures", words)
        #expect(marks() == ["aaaa1111", nil])
        #expect(
            told.summary
                == "Described 2 pictures; 1 of a picture that was replaced after you looked: look again and describe the new one."
        )
        #expect(told.structured["written"] == 2)
        #expect(told.structured["others"]?.array?.map { $0["id"] } == [one])
        let image = await h.call("view_image", ["ids": [one]], modern: true)
        #expect(image.images.count == 1)
        #expect(image.structured["images"]?.array?.first?["pictureVersion"] == nil)
        _ = await h.call("describe_pictures", words)
        #expect(marks() == ["bbbb2222", nil])
        // A shim that was started anew between the look and the words knows of no look: they go
        // without a mark, and are written.
        let anew = await Harness(link: { _ in link }).call("describe_pictures", words)
        #expect(!anew.isError && anew.structured["written"] == 2)
        #expect(marks() == [nil, nil])
    }
}
