import Foundation
import SquurlModels
import SquurlStore
import Testing

@testable import SquurlCore

/// `filter.text` as both cores share it (conformance scenario 39): the table in
/// `packages/api/conformance/text-pairs.json`, which the mock's tests read too. Unlike the
/// scenario, this reports every query that disagrees.
@Suite struct TextSearchTests {
    static let png =
        "iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAIAAADwyuo0AAAAEElEQVR4nGM4YaMBRwzIHAB++glhzkZgJwAAAABJRU5ErkJggg=="

    static func table() throws -> [[String: Any]] {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent()
            .appending(path: "packages/api/conformance/text-pairs.json")
        let json = try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any]
        return try #require(json?["cases"] as? [[String: Any]])
    }

    /// The input a case adds, as `text-pairs.ts` builds it.
    static func input(_ item: [String: Any]) -> [String: Any] {
        var input = item
        if item["url"] != nil {
            input["kind"] = "url"
        } else if item["fileName"] != nil {
            input["kind"] = "data"
            input["mime"] = "image/png"
            input["base64"] = png
        } else {
            input["kind"] = "note"
            input["text"] = item["note"]
            input["note"] = nil
        }
        return input
    }

    @Test func textSearchFindsWhatTheSharedTableSays() async throws {
        let cases = try Self.table()
        #expect(cases.count > 10)
        var wrong: [String] = []
        for (n, c) in cases.enumerated() {
            let harness = try Harness()
            let app = try await harness.session()
            let item = try #require(c["item"] as? [String: Any])
            let added = try await app.send("items.add", ["inputs": [Self.input(item)]])
            let outcome = (added.result["outcomes"] as? [[String: Any]])?.first
            let id = try #require(outcome?["id"] as? String, "case \(n + 1): \(added.json)")
            var tagIDs: [String: String] = [:]
            for name in c["tags"] as? [String] ?? [] {
                let reply = try await app.send("tags.add", ["name": name, "itemIds": [id]])
                tagIDs[name] = (reply.result["tag"] as? [String: Any])?["id"] as? String
            }
            let then = c["then"] as? [String: Any] ?? [:]
            if let rename = then["rename"] as? [String], let tag = tagIDs[rename[0]] {
                #expect(try await app.send("tags.rename", ["id": tag, "name": rename[1]]).ok)
            }
            if let name = then["remove"] as? String, let tag = tagIDs[name] {
                #expect(try await app.send("tags.remove", ["id": tag, "itemIds": [id]]).ok)
            }
            if let name = then["delete"] as? String, let tag = tagIDs[name] {
                #expect(try await app.send("tags.delete", ["id": tag]).ok)
            }
            for pair in c["queries"] as? [[Any]] ?? [] {
                let query = try #require(pair[0] as? String)
                let found = try #require(pair[1] as? Bool)
                let reply = try await app.send("items.query", ["filter": ["text": query]])
                if reply.result["total"] as? Int != (found ? 1 : 0) {
                    wrong.append("case \(n + 1): \(query.debugDescription) found: \(!found)")
                }
            }
        }
        #expect(wrong == [])
    }

    /// Saved so that the newest is none of what a person means.
    @Test(arguments: ["title", "tag", "address", "picture"])
    func carGivesCarBeforeCardsBeforeCarved(_ place: String) async throws {
        let harness = try Harness()
        let app = try await harness.session()
        var words: [String: String] = [:]
        for word in ["car", "carved", "cards"] {
            var input: [String: Any] = [
                "kind": "data", "mime": "image/png",
                "base64": Pictures.png(width: 20 + word.count, bands: [(0x336699, 1)])
                    .base64EncodedString(),
                "title": place == "title" ? word : "x",
            ]
            if place == "address" { input["sourceUrl"] = "https://example.com/\(word)/1" }
            let added = try await app.send("items.add", ["inputs": [input]])
            let id = try #require(
                (added.result["outcomes"] as? [[String: Any]])?.first?["id"] as? String)
            words[id] = word
            if place == "tag" {
                #expect(try await app.send("tags.add", ["name": word, "itemIds": [id]]).ok)
            }
            if place == "picture" {
                try await harness.core.store.recordAnalysis(
                    ItemID(unchecked: id), AnalysisResult(text: word, textMethod: "test"))
            }
        }
        let found = { (params: [String: Any]) in
            let reply = try await app.send("items.query", params)
            return (reply.result["rows"] as? [[Any]] ?? []).compactMap {
                ($0.first as? String).flatMap { words[$0] }
            }
        }
        #expect(
            try await found(["filter": ["text": "car"], "sort": "best_match"])
                == ["car", "cards", "carved"])
        // What a released client gets without a sort.
        #expect(try await found(["filter": ["text": "car"]]) == ["cards", "carved", "car"])
    }

    @Test func bestMatchNeedsWords() async throws {
        let harness = try Harness()
        let app = try await harness.session()
        for filter in [[:], ["text": ""], ["text": " \n"]] as [[String: Any]] {
            let reply = try await app.send(
                "items.query", ["filter": filter, "sort": "best_match"])
            #expect(reply.issues.first?["path"] as? String == "$.params.sort", "\(filter)")
            #expect(reply.issues.first?["message"] as? String == "best_match needs filter.text")
        }
        // Words that are none find nothing, and that is no error.
        let none = try await app.send(
            "items.query", ["filter": ["text": "!!!"], "sort": "best_match"])
        #expect(none.result["total"] as? Int == 0)
    }

    /// A cursor of one order is not one of another's: each has its own count of keys.
    @Test func aCursorWithTheWrongKeysExpires() async throws {
        let harness = try Harness()
        let app = try await harness.session()
        for n in 1...3 {
            let input = ["kind": "note", "text": "ink \(n)"]
            #expect(try await app.send("items.add", ["inputs": [input]]).ok)
        }
        let first = try await app.send(
            "items.query", ["filter": ["text": "ink"], "sort": "best_match", "limit": 1])
        let cursor = try #require(first.result["cursor"] as? String)
        #expect(try await app.send("items.query", ["cursor": cursor]).ok)
        var parts = cursor.split(separator: ".").map(String.init)
        #expect(parts[3].split(separator: "~").count == 2)
        parts[3] = String(parts[3].split(separator: "~")[0])
        let cut = try await app.send("items.query", ["cursor": parts.joined(separator: ".")])
        #expect(cut.code == "CURSOR_EXPIRED")
    }
}
