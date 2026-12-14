import Foundation
import SquurlIngest
import SquurlModels
import SquurlStore
import Testing

@testable import SquurlCore

@Suite struct PutBackCoreTests {
    /// Adding the same picture again puts its lost original back: the answer is today's
    /// duplicate, `media.ready` names it with `original`, and its lost thumbnail is made again.
    @Test func itemsAddPutsALostOriginalBackAndSaysSo() async throws {
        let h = try Harness()
        try await h.core.start()
        let app = try await h.session()
        let input: [String: Any] = ["kind": "data", "mime": "image/png", "base64": IngestTests.png]
        let first = try await app.send("items.add", ["inputs": [input]])
        let added = try #require((first.result["outcomes"] as? [[String: Any]])?.first)
        let id = try #require(added["id"] as? String)
        let item = ItemID(unchecked: id)
        #expect(await h.core.waitUntilIngestIdle(timeout: .seconds(60)))
        let locator = MediaLocator(store: h.core.store)
        let original = try #require(await locator.locate(item, .original))
        let thumbnail = try #require(await locator.locate(item, .thumb256))
        try FileManager.default.removeItem(at: original)
        try FileManager.default.removeItem(at: thumbnail)

        var events = app.events.makeAsyncIterator()
        let again = try await app.send("items.add", ["inputs": [input]])
        let outcome = try #require((again.result["outcomes"] as? [[String: Any]])?.first)
        #expect(outcome["status"] as? String == "duplicate")
        #expect(outcome["id"] as? String == id && outcome["index"] as? Int == 0)
        #expect(outcome["trashed"] as? Bool == false && outcome["hidden"] as? Bool == false)
        #expect(Set(outcome.keys) == ["status", "index", "id", "trashed", "hidden"])
        #expect(FileManager.default.fileExists(atPath: original.path))

        var ready: [String: Any]?
        while let data = await events.next() {
            guard let event = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                event["event"] as? String == "media.ready",
                (event["itemIds"] as? [String])?.contains(id) == true,
                // The first add's own announcement may still be on its way.
                (event["variants"] as? [String])?.contains("original") == true
            else { continue }
            ready = event
            break
        }
        #expect(ready?["variants"] as? [String] == ["original"])
        #expect(ready?["itemIds"] as? [String] == [id])
        #expect(await h.core.waitUntilIngestIdle(timeout: .seconds(60)))
        #expect(await locator.locate(item, .thumb256) != nil)
        await h.core.stop()
    }

    @Test func restoredIsSentAtOnceWithWhatGathered() {
        let announcer = MediaAnnouncer()
        let a = ItemID(unchecked: "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E")
        let b = ItemID(unchecked: "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4F")
        #expect(announcer.restored([]) == nil)
        _ = announcer.note(.variant(a, .thumb256))
        let sent = announcer.restored([b])
        #expect(sent?.itemIds == [a, b] && sent?.variants == [.thumbnail, .original])
        #expect(announcer.flush() == nil)
    }
}
