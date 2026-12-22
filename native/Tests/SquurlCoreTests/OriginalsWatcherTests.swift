import Foundation
import SquurlIngest
import SquurlModels
import SquurlStore
import Synchronization
import Testing

@testable import SquurlCore

/// A library original removed, moved, put back or replaced outside Squurl while the core runs
/// is noticed within seconds and said in `media.ready`; `items.media` then tells the truth.
@Suite struct OriginalsWatcherTests {
    /// Every event a session receives, in order.
    final class Heard: Sendable {
        let events = Mutex<[[String: String]]>([])
        let ready = Mutex<[(ids: [String], variants: [String])]>([])
        func count() -> Int { ready.withLock { $0.count } }
    }

    static func listen(_ session: Session) -> Heard {
        let heard = Heard()
        Task {
            for await data in session.events {
                guard let event = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                    event["event"] as? String == "media.ready"
                else { continue }
                let ids = event["itemIds"] as? [String] ?? []
                let variants = event["variants"] as? [String] ?? []
                heard.ready.withLock { $0.append((ids, variants)) }
            }
        }
        return heard
    }

    /// Waits until the `media.ready` events heard after `from` name every id in `ids` (with
    /// `variant` among their variants when given); false after `seconds`.
    static func named(
        _ ids: Set<String>, in heard: Heard, after from: Int, variant: String? = nil,
        within seconds: Int = 15
    ) async -> Bool {
        let end = ContinuousClock.now + .seconds(seconds)
        while ContinuousClock.now < end {
            let named = heard.ready.withLock { all in
                all.dropFirst(from).filter { variant.map($0.variants.contains) ?? true }
                    .flatMap(\.ids)
            }
            if ids.isSubset(of: Set(named)) { return true }
            try? await Task.sleep(for: .milliseconds(50))
        }
        return false
    }

    /// Adds pictures and waits until their previews are made and announced.
    static func add(_ pictures: [Data], _ h: Harness, _ app: Session) async throws -> [String] {
        let inputs = pictures.map {
            ["kind": "data", "mime": "image/png", "base64": $0.base64EncodedString()]
        }
        let added = try await app.send("items.add", ["inputs": inputs])
        let ids = (added.result["outcomes"] as? [[String: Any]] ?? []).compactMap {
            $0["id"] as? String
        }
        #expect(ids.count == pictures.count)
        #expect(await h.core.waitUntilIngestIdle(timeout: .seconds(60)))
        await h.core.announcer.drain()
        // Past FSEvents' latency, so the add's own writes are behind us.
        try await Task.sleep(for: .seconds(1))
        return ids
    }

    static func missing(_ ids: [String], _ app: Session) async throws -> Set<String> {
        let reply = try await app.send("items.media", ["ids": ids, "variant": "original"])
        return Set(reply.result["missing"] as? [String] ?? [])
    }

    static func original(_ id: String, _ h: Harness) async throws -> URL {
        try #require(
            await MediaLocator(store: h.core.store).locate(ItemID(unchecked: id), .original))
    }

    @Test func aFileRemovedWhileTheCoreRunsIsReportedMissingAndLosesTheMarkWhenPutBack()
        async throws
    {
        let h = try Harness()
        try await h.core.start()
        let app = try await h.session()
        let heard = Self.listen(app)
        let ids = try await Self.add([Pictures.png(width: 64, height: 48)], h, app)
        let id = try #require(ids.first)
        let file = try await Self.original(id, h)
        let away = h.dir.url.appending(path: "away.png")

        var from = heard.count()
        try FileManager.default.moveItem(at: file, to: away)
        #expect(await Self.named([id], in: heard, after: from))
        #expect(try await Self.missing([id], app) == [id])

        from = heard.count()
        try FileManager.default.moveItem(at: away, to: file)
        #expect(await Self.named([id], in: heard, after: from, variant: "original"))
        #expect(try await Self.missing([id], app).isEmpty)
        await h.core.stop()
    }

    @Test func aFolderOfOriginalsMovedAwayAndBackNamesEverySaveInIt() async throws {
        let h = try Harness()
        try await h.core.start()
        let app = try await h.session()
        let heard = Self.listen(app)
        let ids = try await Self.add(
            [
                Pictures.png(width: 40, height: 30, bands: [(0xD32F2F, 1)]),
                Pictures.png(width: 30, height: 40, bands: [(0x1976D2, 1)]),
            ], h, app)
        let month = try await Self.original(ids[0], h).deletingLastPathComponent()
        #expect(try await Self.original(ids[1], h).deletingLastPathComponent() == month)
        let away = h.dir.url.appending(path: "away", directoryHint: .isDirectory)

        var from = heard.count()
        try FileManager.default.moveItem(at: month, to: away)
        #expect(await Self.named(Set(ids), in: heard, after: from))
        #expect(try await Self.missing(ids, app) == Set(ids))

        from = heard.count()
        try FileManager.default.moveItem(at: away, to: month)
        #expect(await Self.named(Set(ids), in: heard, after: from, variant: "original"))
        #expect(try await Self.missing(ids, app).isEmpty)
        await h.core.stop()
    }

    /// Other bytes put in an original's place: its previews are made again from them.
    @Test func anOriginalReplacedWhileTheCoreRunsGetsNewPreviews() async throws {
        let h = try Harness()
        try await h.core.start()
        let app = try await h.session()
        let heard = Self.listen(app)
        let ids = try await Self.add([Pictures.png(width: 64, height: 48)], h, app)
        let id = try #require(ids.first)
        let file = try await Self.original(id, h)
        let other = h.dir.url.appending(path: "other.png")
        try Pictures.png(width: 120, height: 30, bands: [(0x388E3C, 1)]).write(to: other)

        let from = heard.count()
        _ = try FileManager.default.replaceItemAt(file, withItemAt: other)
        #expect(await Self.named([id], in: heard, after: from, variant: "thumbnail"))
        #expect(await h.core.waitUntilIngestIdle(timeout: .seconds(60)))
        let reply = try await app.send("items.media", ["ids": [id], "variant": "thumbnail"])
        let media = (reply.result["media"] as? [[String: Any]])?.first
        #expect(media?["width"] as? Int == 120 && media?["height"] as? Int == 30)
        #expect(try await Self.missing([id], app).isEmpty)
        await h.core.stop()
    }

    /// Once replaced, the save answers for the bytes it has now: they are a duplicate of it, and
    /// the picture it was saved with is one the library no longer has.
    @Test func aReplacedOriginalAnswersForItsNewBytesOnly() async throws {
        let h = try Harness()
        try await h.core.start()
        let app = try await h.session()
        let heard = Self.listen(app)
        let first = Pictures.png(width: 64, height: 48)
        let second = Pictures.png(width: 120, height: 30, bands: [(0x388E3C, 1)])
        let ids = try await Self.add([first], h, app)
        let id = try #require(ids.first)
        let file = try await Self.original(id, h)
        let other = h.dir.url.appending(path: "other.png")
        try second.write(to: other)
        let from = heard.count()
        _ = try FileManager.default.replaceItemAt(file, withItemAt: other)
        #expect(await Self.named([id], in: heard, after: from, variant: "thumbnail"))
        #expect(await h.core.waitUntilIngestIdle(timeout: .seconds(60)))

        func outcome(_ picture: Data) async throws -> [String: Any] {
            let input = [
                "kind": "data", "mime": "image/png", "base64": picture.base64EncodedString(),
            ]
            let reply = try await app.send("items.add", ["inputs": [input]])
            return try #require((reply.result["outcomes"] as? [[String: Any]])?.first)
        }
        let same = try await outcome(second)
        #expect(same["status"] as? String == "duplicate" && same["id"] as? String == id)
        let again = try await outcome(first)
        #expect(again["status"] as? String == "added")
        await h.core.stop()
    }

    /// Replaced while Squurl was closed, so nothing was noticed: adding the first picture again
    /// saves it, and the replaced one gets previews of what it holds.
    @Test func anOriginalReplacedUnseenIsNoticedWhenItsPictureIsAddedAgain() async throws {
        let h = try Harness()
        let app = try await h.session()
        let first = Pictures.png(width: 64, height: 48)
        let input = ["kind": "data", "mime": "image/png", "base64": first.base64EncodedString()]
        try await h.core.ingest.start()
        let added = try await app.send("items.add", ["inputs": [input]])
        let id = try #require(
            (added.result["outcomes"] as? [[String: Any]])?.first?["id"] as? String)
        #expect(await h.core.waitUntilIngestIdle(timeout: .seconds(60)))
        // No originals watcher runs here: only the worker was started.
        try Pictures.png(width: 120, height: 30, bands: [(0x388E3C, 1)])
            .write(to: try await Self.original(id, h))
        let again = try await app.send("items.add", ["inputs": [input]])
        let outcome = try #require((again.result["outcomes"] as? [[String: Any]])?.first)
        #expect(outcome["status"] as? String == "added")
        #expect(await h.core.waitUntilIngestIdle(timeout: .seconds(60)))
        let reply = try await app.send("items.media", ["ids": [id], "variant": "thumbnail"])
        let media = (reply.result["media"] as? [[String: Any]])?.first
        #expect(media?["width"] as? Int == 120 && media?["height"] as? Int == 30)
        await h.core.stop()
    }

    /// An original that leaves while previews are gathered goes out on its own, with no
    /// variant: in one event with thumbnails, the interface would ask about none of it.
    @Test func aFileThatLeftIsSentApartFromPreviewsGathered() {
        let sent = Sent<API.MediaReadyEvent>()
        let announcer = MediaAnnouncer(time: .seconds(3600)) { sent.add($0) }
        let a = ItemID(unchecked: "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E")
        let b = ItemID(unchecked: "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4F")
        announcer.left([])
        #expect(sent.take().isEmpty)
        announcer.note(.variant(a, .thumb256))
        announcer.left([b, a, b])
        let events = sent.take()
        #expect(events.map(\.itemIds) == [[a], [b, a]])
        #expect(events.map(\.variants) == [[.thumbnail], []])
        #expect(events.allSatisfy { !$0.truncated })
        announcer.left([b])
        #expect(sent.take().map(\.itemIds) == [[b]])
        announcer.flush()
        #expect(sent.take().isEmpty)
    }

    /// The core's own add, put-back and delete for good say nothing of an original leaving.
    @Test func theCoresOwnWritesAreNotTakenForAFileRemovedOutside() async throws {
        let h = try Harness()
        try await h.core.start()
        let app = try await h.session()
        let heard = Self.listen(app)
        let ids = try await Self.add([Pictures.png(width: 50, height: 50)], h, app)
        let file = try await Self.original(ids[0], h)
        let from = heard.count()
        #expect(try await app.send("items.trash", ["ids": ids]).ok)
        let deleted = try await app.send("items.deleteForever", ["ids": ids])
        #expect(deleted.result["deleted"] as? Int == 1)
        #expect(!FileManager.default.fileExists(atPath: file.path))
        try await Task.sleep(for: .seconds(2))
        #expect(heard.ready.withLock { Array($0.dropFirst(from)) }.isEmpty)
        await h.core.stop()
    }
}
