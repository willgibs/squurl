import Foundation
import SquurlModels
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// Every collection file a release wrote is opened by every later build (docs/compatibility.md). They
/// lie in `native/Tests/Fixtures/collection-files/`; a release that writes them another way adds its
/// own, and none is ever removed.
@Suite struct KeptCollectionFileTests {
    static let fixtures = URL(filePath: #filePath).deletingLastPathComponent()
        .appending(path: "../../Fixtures/collection-files", directoryHint: .isDirectory)
        .standardized
    static let folders =
        ((try? FileManager.default.contentsOfDirectory(
            at: fixtures, includingPropertiesForKeys: nil)) ?? [])
        .filter(\.hasDirectoryPath).sorted { $0.path < $1.path }

    /// What a person sees of a library's collections, a line for each and for each item in the order of
    /// the grid.
    static func lines(_ h: Harness) async throws -> [String] {
        let all = try await h.core.store.collectionInfos()
        let names = Dictionary(uniqueKeysWithValues: all.map { ($0.id, $0.name) })
        let items = try await h.core.store.items(
            try await h.core.store.queryLayout().rows.map(\.id))
        func title(_ item: ItemRecord) -> String {
            item.title ?? item.originalName ?? item.kind.rawValue
        }
        let titles = Dictionary(uniqueKeysWithValues: items.map { ($0.id, title($0)) })
        // Those at the top first.
        func order(_ one: CollectionInfo) -> String {
            (one.parentID == nil ? "0" : "1") + one.name
        }
        // The first files had none.
        func shows(_ item: ItemRecord) -> String {
            guard let said = item.description else { return "" }
            let app = said.origin == "agent" ? " " + (said.madeBy.clientName ?? "") : ""
            return " | shows \(said.words) by \(said.origin)\(app) in \(said.language ?? "none")"
        }
        var lines = all.sorted { order($0) < order($1) }.map { one in
            [
                "collection", one.name, "in " + (one.parentID.flatMap { names[$0] } ?? "none"),
                "color " + (one.color ?? "none"),
                "cover " + (one.coverItemID.flatMap { titles[$0] } ?? "none"),
            ].joined(separator: " | ")
        }
        for item in items {
            let details = item.details.map { detail in
                let place = detail.place
                return
                    "\(detail.words ?? "") at \(place.x) \(place.y) \(place.width) \(place.height)"
            }
            lines.append(
                [
                    item.kind.rawValue, item.title ?? "none",
                    "file " + (item.originalName ?? "none"),
                    "size \(item.width) \(item.height)", "by " + (item.author ?? "none"),
                    "at " + (item.url ?? "none"), "from " + (item.sourceURL ?? "none"),
                    "page " + (item.sourceTitle ?? "none"), "note " + (item.note ?? "none"),
                    "tags " + item.tags.map(\.name).sorted().joined(separator: ", "),
                    "in "
                        + item.collectionIDs.compactMap { names[$0] }.sorted()
                        .joined(separator: ", "),
                    "details " + details.joined(separator: "; "),
                ].joined(separator: " | ") + shows(item))
        }
        return lines
    }

    @Test func thereIsOne() { #expect(!Self.folders.isEmpty) }

    @Test(arguments: folders) func whatAReleaseWroteIsOpenedAsItWas(_ folder: URL) async throws {
        let files = try FileManager.default.contentsOfDirectory(atPath: folder.path)
        let file = try #require(files.first { $0.hasSuffix(".squurl") })
        let expected = try JSONDecoder().decode(
            [String].self, from: Data(contentsOf: folder.appending(path: "expected.json")))
        let h = try Harness()
        let app = try await h.session()
        // Opened where nothing can be written beside it, as a kept file is.
        let copy = h.dir.url.appending(path: file)
        try FileManager.default.copyItem(at: folder.appending(path: file), to: copy)
        let ended = try await CollectionFileMoveTests.add(h, app, copy.path)
        #expect(ended.end == .done && ended.progress.failed == 0)
        #expect(ended.leftOut.other == 0 && ended.leftOut.unreadable == 0)
        #expect(try await Self.lines(h) == expected)
        #expect(try Data(contentsOf: copy) == Data(contentsOf: folder.appending(path: file)))
    }

    static let out = ProcessInfo.processInfo.environment["SQUURL_KEPT_OUT"]

    /// Not a test: `SQUURL_KEPT_OUT=<folder> swift test --package-path native --filter oneIsWritten`
    /// writes the file this build makes, with what the library of a reader has of it then.
    @Test(.enabled(if: out != nil)) func oneIsWritten() async throws {
        let folder = URL(filePath: try #require(Self.out), directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let h = try Harness()
        let app = try await h.session()
        func file(_ name: String, _ width: Int, _ height: Int) throws -> String {
            let url = h.dir.url.appending(path: name)
            try Pictures.png(width: width, height: height).write(to: url)
            return url.path
        }
        func collection(_ params: [String: Any]) async throws -> String {
            let made = try await app.send("collections.create", params)
            return try #require((made.result["collection"] as? [String: Any])?["id"] as? String)
        }
        let ring = try await collection(["name": "Smart ring", "color": "#2f6f6a"])
        let boxes = try await collection(["name": "Boxes", "parentId": ring])
        let added = try await app.send(
            "items.add",
            [
                "collectionId": ring,
                "inputs": [
                    [
                        "kind": "note", "text": "Brass, not gold.\nAsk for a sample.",
                        "title": "Metal",
                    ],
                    [
                        "kind": "file", "path": try file("Movement.png", 60, 40),
                        "title": "Movement", "author": "Orsund", "note": "Too thin?",
                        "sourceUrl": "https://example.com/rings/7", "sourceTitle": "Rings",
                    ],
                    ["kind": "url", "url": "https://example.com/hinges?id=4", "title": "Hinges"],
                    ["kind": "file", "path": try file("Größe 12 \u{2013} Schachtel.png", 40, 70)],
                ],
            ])
        let ids = try #require(added.result["outcomes"] as? [[String: Any]])
            .compactMap { $0["id"] as? String }
        try #require(ids.count == 4, "\(added.json)")
        try await app.send("collections.addItems", ["id": boxes, "itemIds": [ids[3]]])
        try await app.send("tags.add", ["itemIds": [ids[1], ids[2]], "name": "brass"])
        try await app.send("tags.add", ["itemIds": [ids[1]], "name": "Hinge, small"])
        let pointed = try await app.send(
            "details.add",
            [
                "itemId": ids[1], "place": ["x": 0.25, "y": 0.5, "width": 0.5, "height": 0.25],
                "words": "This edge",
            ])
        #expect(pointed.ok, "\(pointed.error)")
        let said = try await app.send(
            "descriptions.write",
            ["descriptions": [["id": ids[1], "words": "A watch movement, its bridge open."]]])
        #expect(said.ok, "\(said.error)")
        let agent = ClientID.generate()
        try await h.core.store.registerClient(
            id: agent, name: "Claude Code", kind: .agent, scopes: ["read", "organize"])
        _ = try await h.core.store.writeDescriptions(
            [(ItemID(unchecked: ids[3]), "A tall gray box on a table.")], language: "en",
            replace: false, asPerson: false, context: MutationContext(client: agent))
        try await app.send("collections.update", ["id": ring, "coverItemId": ids[1]])
        let file = folder.appending(path: "Smart ring.squurl")
        let saved = try await app.send(
            "collections.saveFile",
            [
                "id": ring, "path": file.path, "notes": true, "details": true,
                "descriptions": true, "replace": true,
            ])
        #expect(saved.ok, "\(saved.error)")
        // What a reader has of it, which knows less than the sender.
        let reader = try Harness()
        let ended = try await CollectionFileMoveTests.add(
            reader, try await reader.session(), file.path)
        #expect(ended.end == .done && ended.progress.added == 4)
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .withoutEscapingSlashes]
        try encoder.encode(try await Self.lines(reader))
            .write(to: folder.appending(path: "expected.json"))
    }
}
