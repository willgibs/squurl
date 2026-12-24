import Foundation
import GRDB
import SquurlModels
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// Paging through the order `by_color`.
@Suite struct ByColorRunTests {
    private static let (red, blue) = (0xB3202A, 0x2348B0)

    /// A cursor is the client's to send, whatever it wrote in it.
    @Test(arguments: [
        "0~-9223372036854775808", "0~9223372036854775807", "-9223372036854775808~0",
        "9223372036854775807~-9223372036854775808",
    ])
    func aCursorAClientChangedIsAnswered(_ keys: String) async throws {
        let h = try Harness()
        _ = try await ColorTests.seed(h.core.store, [[(Self.red, 1)], [(Self.blue, 1)], nil])
        let agent = try await h.session(.agent, name: "One")
        let first = try await agent.send("items.query", ["sort": "by_color", "limit": 1])
        var parts = try #require(first.result["cursor"] as? String).split(separator: ".")
        parts[3] = keys[...]
        let page = try await agent.send("items.query", ["cursor": parts.joined(separator: ".")])
        #expect(page.ok || page.code == "CURSOR_EXPIRED", "\(page.json)")
    }
}
