import Foundation
import SquurlModels
import SquurlStore
import Testing

@testable import SquurlCore

/// A folder inside the library that is a link to somewhere else: nothing is written there.
@Suite struct LinkInsideTests {
    static func add(_ session: Session, _ more: UInt8) async throws -> [String: Any]? {
        let bytes = FakeFetchTransport.png + [more]
        let input = ["kind": "data", "mime": "image/png", "base64": bytes.base64EncodedString()]
        let reply = try await session.send("items.add", ["inputs": [input]])
        return (reply.result["outcomes"] as? [[String: Any]])?.first
    }

    /// The library with its folder of this year (or of this month) outside, and a link in its place.
    @Test(arguments: [1, 2])
    func nothingIsBroughtOrPutBackThroughIt(_ above: Int) async throws {
        let h = try Harness()
        let app = try await h.session()
        let id = try #require(try await Self.add(app, 1)?["id"] as? String)
        let first = try #require(try await h.core.store.originalFileURL(for: ItemID(id)!))
        await h.core.stop()
        try await h.core.store.close()

        var folder = first
        for _ in 0..<above { folder.deleteLastPathComponent() }
        let outside = h.dir.url.appending(path: "outside", directoryHint: .isDirectory)
        try FileManager.default.moveItem(at: folder, to: outside)
        try FileManager.default.createSymbolicLink(at: folder, withDestinationURL: outside)
        try FileManager.default.removeItem(at: first)
        let before = try FileManager.default.subpathsOfDirectory(atPath: outside.path).sorted()

        let again = try Harness(reopening: h.dir)
        let person = try await again.session()
        #expect(try await Self.add(person, 2)?["status"] as? String != "added")
        // The same bytes as those that went missing would be put back in their place.
        _ = try await Self.add(person, 1)
        #expect(
            try FileManager.default.subpathsOfDirectory(atPath: outside.path).sorted() == before)
        await again.core.stop()
        try await again.core.store.close()
    }

    /// A link that leads to another folder of the library is a person's own doing.
    @Test func aLinkThatStaysInsideIsFollowed() async throws {
        let h = try Harness()
        let app = try await h.session()
        let id = try #require(try await Self.add(app, 1)?["id"] as? String)
        let first = try #require(try await h.core.store.originalFileURL(for: ItemID(id)!))
        await h.core.stop()
        try await h.core.store.close()
        let month = first.deletingLastPathComponent()
        let other = month.deletingLastPathComponent().appending(path: "other")
        try FileManager.default.moveItem(at: month, to: other)
        try FileManager.default.createSymbolicLink(at: month, withDestinationURL: other)
        let again = try Harness(reopening: h.dir)
        let person = try await again.session()
        #expect(try await Self.add(person, 2)?["status"] as? String == "added")
        #expect(try FileManager.default.contentsOfDirectory(atPath: other.path).count == 2)
        await again.core.stop()
        try await again.core.store.close()
    }
}
