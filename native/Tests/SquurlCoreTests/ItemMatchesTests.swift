import Foundation
import GRDB
import SquurlModels
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// `items.matches` in the Swift core: its scratch table agrees with the search on every pair of
/// `text-pairs.json`, its snippet cuts as the mock's do (conformance scenario 59 shows the same
/// cuts on both cores), and `items.imageText` says when the recognizer stopped early.
@Suite struct ItemMatchesTests {
    /// Scenario 59's text: three lines, 296 code points.
    static let longText = [
        "Harbor notes from the morning tide, with gulls circling over the old pier and its lanterns",
        "The middle of the page names a quokka sitting quietly beside a stack of folded maps and charts",
        "Near the end a word as long as pneumonoultramicroscopicsilicovolcanoconiosis comes, then one last word: zenith",
    ].joined(separator: "\n")

    func fields(_ app: Session, _ text: String, _ id: String) async throws -> [String: Any] {
        let reply = try await app.send("items.matches", ["text": text, "ids": [id]])
        return try #require((reply.result["matches"] as? [[String: Any]])?.first, "\(reply.json)")
    }

    /// `fields` lists the texts where at least one phrase matched, so the search is asked phrase
    /// by phrase: a field is listed exactly when the search finds the item by one of them alone.
    @Test func textPairsAgreeWithTheSearchWordByWord() async throws {
        var wrong: [String] = []
        var agreedFound = 0
        for (n, c) in try TextSearchTests.table().enumerated() {
            let harness = try Harness()
            let app = try await harness.session()
            let item = try #require(c["item"] as? [String: Any])
            let added = try await app.send("items.add", ["inputs": [TextSearchTests.input(item)]])
            let id = try #require(
                (added.result["outcomes"] as? [[String: Any]])?.first?["id"] as? String)
            var tagIDs: [String: String] = [:]
            for name in c["tags"] as? [String] ?? [] {
                let reply = try await app.send("tags.add", ["name": name, "itemIds": [id]])
                tagIDs[name] = (reply.result["tag"] as? [String: Any])?["id"] as? String
            }
            let then = c["then"] as? [String: Any] ?? [:]
            if let rename = then["rename"] as? [String], let tag = tagIDs[rename[0]] {
                _ = try await app.send("tags.rename", ["id": tag, "name": rename[1]])
            }
            if let name = then["remove"] as? String, let tag = tagIDs[name] {
                _ = try await app.send("tags.remove", ["id": tag, "itemIds": [id]])
            }
            if let name = then["delete"] as? String, let tag = tagIDs[name] {
                _ = try await app.send("tags.delete", ["id": tag])
            }
            for pair in c["queries"] as? [[Any]] ?? [] {
                let query = try #require(pair[0] as? String)
                var found = false
                for phrase in SearchWords.phrases(query) {
                    // The words of a phrase typed together again, as one run.
                    let word = phrase.replacingOccurrences(of: " ", with: "")
                    let reply = try await app.send("items.query", ["filter": ["text": word]])
                    if reply.result["total"] as? Int == 1 { found = true }
                }
                let listed = try await fields(app, query, id)["fields"] as? [String] ?? []
                if listed.isEmpty == found {
                    wrong.append("case \(n + 1): \(query.debugDescription)")
                }
                if found { agreedFound += 1 }
            }
        }
        #expect(wrong == [])
        #expect(agreedFound > 100)
    }

    @Test func snippetCutsAsTheMockDoes() async throws {
        let h = try Harness()
        let app = try await h.session()
        let added = try await app.send(
            "items.add", ["inputs": [["kind": "note", "text": "Read from a picture"]]])
        let id = try #require(
            (added.result["outcomes"] as? [[String: Any]])?.first?["id"] as? String)
        _ = try await h.core.store.recordAnalysis(
            ItemID(unchecked: id), AnalysisResult(text: Self.longText, textMethod: "test"))
        for (query, snippet) in [
            ("harbor", "Harbor notes from the morning tide, with gulls"),
            (
                "quok",
                "lanterns The middle of the page names a quokka sitting quietly beside a stack of"
            ),
            ("zenith", "comes, then one last word: zenith"),
            (
                "pneumono",
                "Near the end a word as long as pneumonoultramicroscopicsilicovolcanoconiosis comes, then one last word: zenith"
            ),
        ] {
            let match = try await fields(app, query, id)
            #expect(match["fields"] as? [String] == ["imageText"], "\(query)")
            #expect(match["imageTextSnippet"] as? String == snippet, "\(query)")
        }
        let none = try await fields(app, "velvet", id)
        #expect(none["fields"] as? [String] == [] && none["imageTextSnippet"] == nil)
    }

    @Test func snippetEdges() {
        func cut(_ text: String, _ word: Range<Int>) -> String {
            LibraryStore.snippet(Array(text.unicodeScalars), word: word)
        }
        // A side that begins inside a run of the matched word's own stops at the word.
        let address = String(repeating: "x", count: 50) + "/quokka"
        #expect(cut(address, 51..<57) == "quokka")
        // Line breaks, \r\n as one, become spaces.
        #expect(cut("one\r\ntwo\rthree\u{2028}four", 5..<8) == "one two three four")
        // A word of 120 or more is cut to its first 120.
        let long = String(repeating: "a", count: 130)
        #expect(cut("x " + long, 2..<132) == String(repeating: "a", count: 120))
        #expect(LibraryStore.snippet(marked: "a \u{1}b\u{2} c", text: "a b c") == "a b c")
    }

    /// Cuts next to an emoji, a mark, a surrogate pair, a direction control or a control
    /// character keep whole code points, as the mock's do (packages/api's `text-search.test.ts`, same table).
    @Test func snippetsNextToSpecialCharacters() async throws {
        let h = try Harness()
        let app = try await h.session()
        let (y, z) = (String(repeating: "y", count: 50), String(repeating: "z", count: 50))
        for (text, snippet) in [
            (y + " 😀quokka😀" + z, "😀quokka"),
            (y + " quokka\u{20DD}" + z, "quokka"),
            (y + " quokka\u{301} " + z, "quokka\u{301}"),
            (y + " \u{202E}quokka\u{202C}" + z, "\u{202E}quokka"),
            (y + " 👩\u{200D}👩\u{200D}👧quokka " + z, "👩\u{200D}👩\u{200D}👧quokka"),
            (y + " ab\u{1}quokka\u{2} " + z, "ab\u{1}quokka\u{2}"),
        ] {
            let added = try await app.send(
                "items.add", ["inputs": [["kind": "note", "text": "Read from a picture"]]])
            let id = try #require(
                (added.result["outcomes"] as? [[String: Any]])?.first?["id"] as? String)
            _ = try await h.core.store.recordAnalysis(
                ItemID(unchecked: id), AnalysisResult(text: text, textMethod: "test"))
            let got = try await fields(app, "quokka", id)["imageTextSnippet"] as? String
            #expect(
                got.map { Array($0.unicodeScalars) } == Array(snippet.unicodeScalars),
                "\(text.debugDescription)")
        }
    }

    /// A word written in parts is highlighted whole: the marks FTS5 places through the `squurl`
    /// tokenizer, asked as `textMatches` asks it, cover every code point of the word in the
    /// stored text (packages/api's `text-search.test.ts`, same table).
    @Test func partsAreHighlightedWhole() throws {
        let queue = try DatabaseQueue(configuration: .searchWords)
        try queue.write { db in
            try db.execute(sql: "CREATE VIRTUAL TABLE m USING fts5(text, tokenize = 'squurl')")
            for (text, query, marked) in [
                ("x \u{304B}\u{3099} y", "が", "x \u{1}\u{304B}\u{3099}\u{2} y"),
                ("\u{30AB}\u{3099}\u{30A4}", "ガ", "\u{1}\u{30AB}\u{3099}\u{2}\u{30A4}"),
                ("\u{1112}\u{1161}\u{11AB} z", "한", "\u{1}\u{1112}\u{1161}\u{11AB}\u{2} z"),
                ("e\u{301}t\u{E9}", "ete", "\u{1}e\u{301}t\u{E9}\u{2}"),
            ] {
                try db.execute(sql: "DELETE FROM m")
                try db.execute(sql: "INSERT INTO m (text) VALUES (?)", arguments: [text])
                let match = try #require(LibraryStore.ftsPhrases(query)?.joined(separator: " OR "))
                let got = try String.fetchOne(
                    db, sql: "SELECT highlight(m, 0, char(1), char(2)) FROM m WHERE m MATCH ?",
                    arguments: [match])
                #expect(
                    got.map { Array($0.unicodeScalars) } == Array(marked.unicodeScalars),
                    "\(text.debugDescription)")
            }
        }
    }

    @Test func eachCallStartsFromAnEmptyTable() async throws {
        let h = try Harness()
        let app = try await h.session()
        let added = try await app.send(
            "items.add",
            [
                "inputs": [
                    ["kind": "note", "text": "Velvet curtain"], ["kind": "note", "text": "Plain"],
                ]
            ])
        let ids = (added.result["outcomes"] as? [[String: Any]] ?? []).compactMap {
            $0["id"] as? String
        }
        try #require(ids.count == 2)
        for _ in 0..<3 {
            #expect(try await fields(app, "velvet", ids[0])["fields"] as? [String] == ["note"])
            #expect(try await fields(app, "velvet", ids[1])["fields"] as? [String] == [])
        }
    }

    @Test func imageTextSaysWhenTheRecognizerStoppedEarly() async throws {
        let h = try Harness()
        let app = try await h.session()
        let added = try await app.send(
            "items.add",
            ["inputs": [["kind": "note", "text": "First"], ["kind": "note", "text": "Second"]]])
        let ids = (added.result["outcomes"] as? [[String: Any]] ?? []).compactMap {
            $0["id"] as? String
        }
        try #require(ids.count == 2)
        _ = try await h.core.store.recordAnalysis(
            ItemID(unchecked: ids[0]),
            AnalysisResult(text: "OPEN STUDIO", textMethod: "test", textTruncated: true))
        _ = try await h.core.store.recordAnalysis(
            ItemID(unchecked: ids[1]), AnalysisResult(text: "OPEN STUDIO", textMethod: "test"))
        let reply = try await app.send("items.imageText", ["ids": ids])
        let texts = reply.result["texts"] as? [[String: Any]] ?? []
        #expect(texts.map { $0["truncated"] as? Bool } == [true, false], "\(reply.json)")
        #expect(texts.map { $0["text"] as? String } == ["OPEN STUDIO", "OPEN STUDIO"])
    }
}
