import Foundation
import SquurlIngest
import SquurlModels
import SquurlStore
import Synchronization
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
        #expect(
            Set(outcome.keys)
                == ["status", "index", "id", "trashed", "hidden", "collectionIds"])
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

    /// `sync.upsert` puts a lost original back by the same rule as `items.add`: `media.ready`
    /// names it with `original`, its lost thumbnail is made again, and its answer is today's.
    @Test func syncUpsertPutsALostOriginalBackAndSaysSo() async throws {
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

        let upserted = try await app.send(
            "sync.upsert",
            ["system": "raindrop", "records": [["externalId": "r1", "input": input]]])
        let outcome = try #require((upserted.result["outcomes"] as? [[String: Any]])?.first)
        // Today's answer for content already here: the put-back changes nothing in it.
        #expect(outcome["status"] as? String == "unchanged")
        #expect(outcome["id"] as? String == id)
        #expect(FileManager.default.fileExists(atPath: original.path))

        let ready = try await Self.restoredEvent(app.events, id, within: .seconds(60))
        #expect(ready?["variants"] as? [String] == ["original"])
        #expect(ready?["itemIds"] as? [String] == [id])
        #expect(await h.core.waitUntilIngestIdle(timeout: .seconds(60)))
        #expect(await locator.locate(item, .thumb256) != nil)
        await h.core.stop()
    }

    /// A put-back an upsert could not make is logged once, as an add's is.
    @Test func syncUpsertLogsAFailedPutBackOnce() async throws {
        let lines = Mutex<[String]>([])
        let h = try Harness(log: { line in lines.withLock { $0.append(line) } })
        try await h.core.start()
        let app = try await h.session()
        let input: [String: Any] = ["kind": "data", "mime": "image/png", "base64": IngestTests.png]
        let first = try await app.send("items.add", ["inputs": [input]])
        let added = try #require((first.result["outcomes"] as? [[String: Any]])?.first)
        let id = try #require(added["id"] as? String)
        #expect(await h.core.waitUntilIngestIdle(timeout: .seconds(60)))
        let original = try #require(
            await MediaLocator(store: h.core.store).locate(ItemID(unchecked: id), .original))
        let folder = original.deletingLastPathComponent()
        try FileManager.default.removeItem(at: original)
        #expect(chmod(folder.path, 0o555) == 0)
        defer { chmod(folder.path, 0o755) }
        _ = try await app.send(
            "sync.upsert",
            ["system": "raindrop", "records": [["externalId": "r1", "input": input]]])
        let failed = lines.withLock { $0 }.filter { $0.hasPrefix("Putting back the original") }
        #expect(failed.count == 1)
        #expect(failed.first?.contains(id) == true)
        #expect(!FileManager.default.fileExists(atPath: original.path))
        await h.core.stop()
    }

    /// The first `media.ready` naming `id` with `original`, or nil when none comes in time.
    static func restoredEvent(_ events: AsyncStream<Data>, _ id: String, within limit: Duration)
        async throws -> [String: Any]?
    {
        let found = await withTaskGroup(of: Data?.self) { group in
            group.addTask {
                for await data in events {
                    guard
                        let event = try? JSONSerialization.jsonObject(with: data)
                            as? [String: Any],
                        event["event"] as? String == "media.ready",
                        (event["itemIds"] as? [String])?.contains(id) == true,
                        // An earlier add's own announcement may still be on its way.
                        (event["variants"] as? [String])?.contains("original") == true
                    else { continue }
                    return data
                }
                return nil
            }
            group.addTask {
                try? await Task.sleep(for: limit)
                return nil
            }
            let first = await group.next() ?? nil
            group.cancelAll()
            return first
        }
        guard let found else { return nil }
        return try JSONSerialization.jsonObject(with: found) as? [String: Any]
    }

    @Test func restoredIsSentAtOnceWithWhatGathered() {
        let sent = Sent<API.MediaReadyEvent>()
        let announcer = MediaAnnouncer(time: .seconds(3600)) { sent.add($0) }
        let a = ItemID(unchecked: "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E")
        let b = ItemID(unchecked: "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4F")
        announcer.restored([])
        #expect(sent.take().isEmpty)
        announcer.note(.variant(a, .thumb256))
        announcer.restored([b])
        let events = sent.take()
        #expect(events.map(\.itemIds) == [[a, b]])
        #expect(events.map(\.variants) == [[.thumbnail, .original]])
        announcer.flush()
        #expect(sent.take().isEmpty)
    }
}
