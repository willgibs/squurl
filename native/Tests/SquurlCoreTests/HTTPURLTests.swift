import GRDB
import SquurlModels
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// The core parses every `HttpUrl` after the schema's pattern, as the mock does with the WHATWG
/// parser; the two agree on these.
@Suite struct HTTPURLTests {
    private func accepts(_ text: String) -> Bool {
        var issues: [API.ValidationIssue] = []
        HTTPURL.check(text, at: "$.url", into: &issues)
        return issues.isEmpty
    }

    @Test(arguments: [
        "https://a.test/x", "http://a.test:65535/", "https://[::1]/", "https://a:b@c.test/",
        "http://1.2.3.4/", "http://0x7f.1/", "http://1.2.3/", "http://1.2.3./",
        "http://0300.0250.1.1/", "http://1.2.3.4.example.com/", "http://256.example.com/",
        "http://example.1a/", "http://0x1g/", "http://xn--nxasmq6b.com/",
        "http://xn--bcher-kva.example/", "http://[::1]:80/", "http://[::ffff:1.2.3.4]/",
        "http://ab--c.com/", "http://a_b.com/", "https://B\u{FC}cher.example/",
        "https://a.test/%zz", "https://a.test/x{y}", "https://a.test/😀",
    ])
    func acceptsWhatTheMockAccepts(text: String) {
        #expect(accepts(text))
    }

    @Test(arguments: [
        "https://a.test:99999/", "https://a.test:65536/", "https://%00.test/",
        "https://a%20b.test/",
        "https://a%3Cb.test/",
        "http://1.2.3.256/", "http://256.1.1.1/", "http://1.2.3.4.5/", "http://1.2.3.09/",
        "http://0xfffffffff/", "http://4294967296/", "http://1..3/", "http://09/",
        "http://example.1/", "http://xn--/", "http://xn--a/", "http://xn--zz/",
        "http://xn--a-ecp.ru/", "http://xn--0/", "http://[::1x]/", "http://[1:2:3]/",
        "http://[1.2.3.4]/", "http://a%5Bb/", "http://a[b.test/",
        "https://a:b@/", "https://:80/", "ftp://a.test/",
    ])
    func refusesWhatTheMockRefuses(text: String) {
        #expect(!accepts(text))
    }
}

/// Only new input is held to the stricter rule: an address an older build stored is read and
/// returned as it is, and the item can still be edited in other ways.
@Suite struct StoredAddressTests {
    @Test func aStoredAddressTheRuleRefusesIsStillRead() async throws {
        let h = try Harness()
        let app = try await h.session()
        let id = try await app.notes(["kept"])[0]
        try await h.core.store.pool.write { db in
            try db.execute(
                sql: "UPDATE items SET source_url = 'http://1.2.3.256/' WHERE id = ?",
                arguments: [id])
        }
        let get = try await app.send("items.get", ["ids": [id]])
        #expect(get.ok)
        let items = get.result["items"] as? [[String: Any]] ?? []
        #expect(items.first?["sourceUrl"] as? String == "http://1.2.3.256/")
        let query = try await app.send("items.query", ["filter": ["text": "256"]])
        #expect(query.ok)
        #expect(query.result["total"] as? Int == 1)
        let list = try await app.send("items.query", [:])
        #expect(list.result["total"] as? Int == 1)
        let edit = try await app.send("items.update", ["id": id, "title": "still editable"])
        #expect(edit.ok)
        let changes = try await app.send("sync.changes", [:])
        #expect(changes.ok)
        // The feed names the item; a client then reads it with items.get, address as stored.
        #expect(String(describing: changes.result).contains(id))
        let after = try await app.send("items.get", ["ids": [id]])
        let edited = after.result["items"] as? [[String: Any]] ?? []
        #expect(edited.first?["sourceUrl"] as? String == "http://1.2.3.256/")
        #expect(edited.first?["title"] as? String == "still editable")
        let again = try await app.send(
            "items.update", ["id": id, "sourceUrl": "http://1.2.3.256/"])
        #expect(again.code == "INVALID")
    }
}
