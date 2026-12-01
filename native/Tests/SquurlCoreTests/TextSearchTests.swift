import Foundation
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
}
