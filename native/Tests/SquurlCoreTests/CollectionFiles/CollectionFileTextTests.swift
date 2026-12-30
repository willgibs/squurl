import Foundation
import SquurlModels
import SquurlTestKit
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// Who may ask for any of it.
@Suite struct CollectionFileDoorTests {
    @Test(arguments: [API.ClientKind.agent, .extension, .phone])
    func nobodyButThePersonMakesOrOpensOne(_ kind: API.ClientKind) async throws {
        let h = try Harness()
        let app = try await h.session()
        let ring = try await h.core.store.createCollection(named: "Ring", parent: nil, color: nil).0
        _ = try await app.notes(["A"])
        let path = try CollectionFileMoveTests.pictures(h.dir, 3)
        let move = try await CollectionFileMoveTests.open(h, path)
        // All that one of its kind may ever hold.
        let other = try await h.session(
            kind, scopes: kind == .agent ? [.read, .add, .organize, .canvas] : [.read, .add])
        let out = h.dir.url.appending(path: "Theirs.squurl").path
        for (command, params) in [
            ("collections.fileFacts", ["id": ring.rawValue]),
            ("collections.saveFile", ["id": ring.rawValue, "path": out]),
            ("moves.look", ["paths": [path]]), ("moves.list", [:]),
            ("moves.start", ["id": move.id.rawValue]), ("moves.stop", ["id": move.id.rawValue]),
            ("moves.files", ["id": move.id.rawValue, "group": "there"]),
        ] as [(String, [String: Any])] {
            #expect(try await other.send(command, params).code == "SCOPE_DENIED", "\(command)")
        }
        let added = try await other.send(
            "items.add", ["inputs": [["kind": "file", "path": path]]])
        #expect((added.result["outcomes"] as? [[String: Any]])?.first?["id"] == nil)
        #expect(!FileManager.default.fileExists(atPath: out))
        #expect(try await h.core.moves.list().map(\.state) == [.ready])
    }
}

/// What a stranger can put into a file to make its reader wait, or show something else than it says.
@Suite struct CollectionFileTextTests {
    let dir: TempDir
    init() throws { dir = try TempDir() }

    func open(_ json: String) throws -> SavedCollection {
        var zip = MadeZip()
        zip.entries = [MadeZip.Entry("squurl.json", Data(json.utf8))]
        let url = dir.url.appending(path: "\(UUID().uuidString).squurl")
        try zip.made().write(to: url)
        return try CollectionFileReader(url.path).record
    }

    /// Megabytes of one character are read at once, whatever it is.
    @Test(
        .timeLimit(.minutes(3)),
        arguments: ["\u{E0041}", "\u{200D}", "\u{301}", "\\n", "\\r\\n", "\u{202E}", "x", " "])
    func longTextsAreReadAtOnce(_ one: String) throws {
        let long = String(repeating: one, count: 4_000_000 / one.utf8.count)
        let record = try open(
            "{\"reads\":1,\"name\":\"a\(long)\",\"items\":[{\"kind\":\"note\",\"text\":\"a\"}]}")
        #expect(record.collection.name.utf16.count <= 200)
        let note = try open(
            "{\"reads\":1,\"items\":[{\"kind\":\"note\",\"text\":\"a\(long)b\"}]}")
        #expect(note.items.count + note.unreadable == 1)
    }

    /// Every place and every tag is a row: a small file may not make a large library.
    @Test func aFileMakesSoManyRowsAndNoMore() throws {
        let row =
            "{\"kind\":\"note\",\"text\":\"a\",\"in\":\(Array(0...500)),"
            + "\"tags\":\((0..<200).map { "t\($0)" })}"
        let inside = Array(repeating: "{}", count: 500).joined(separator: ",")
        let items = Array(repeating: row, count: 1000).joined(separator: ",")
        let record = try open("{\"reads\":1,\"inside\":[\(inside)],\"items\":[\(items)]}")
        #expect(record.items.count == 1000)
        let places = record.items.reduce(0) { $0 + $1.places.count }
        #expect(places == 1000 + SavedCollection.maxMorePlaces)
        #expect(record.items.reduce(0) { $0 + $1.tags.count } == SavedCollection.maxTagsGiven)
        #expect(record.items[0].places.count == 501 && record.items[0].tags.count == 200)
        #expect(record.items.last?.places == [0])
    }

    /// What nobody can see in an address is seen as a browser writes it, or the address does not come.
    @Test func anAddressIsPlain() throws {
        for address in [
            "https://example.com/\u{202E}gpj.a", "https://example.com/a\\nb",
            " https://example.com/",
            "https://example.com/a b", "https://example.com/\u{200B}",
            "https://exa\u{200B}mple.com/",
            "https://example.com/\\u0007", "https://example.com\\\\@example.org/", "https:///a",
            "https://example.com/\u{2028}a",
        ] {
            let record = try open(
                "{\"reads\":1,\"items\":[{\"kind\":\"link\",\"url\":\"\(address)\"}]}")
            for case .link(let kept, _) in record.items.map(\.content) {
                #expect(
                    InvisibleText.removeInvisible(kept) == kept
                        && !kept.contains(where: \.isWhitespace), "\(address.debugDescription)")
            }
        }
    }
}
