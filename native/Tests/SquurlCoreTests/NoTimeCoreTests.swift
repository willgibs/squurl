import Foundation
import SquurlModels
import Synchronization
import Testing

@testable import SquurlCore
@testable import SquurlIngest
@testable import SquurlStore

/// What a client hears of a sound file that the Mac had no time for.
@Suite struct NoTimeCoreTests {
    private final class Hold: Sendable {
        private let isUp = Mutex(true)
        func letGo() { isUp.withLock { $0 = false } }
        func wait() { while isUp.withLock({ $0 }) { usleep(1000) } }
    }

    static func eventually(_ holds: () async throws -> Bool) async throws -> Bool {
        let end = ContinuousClock.now + .seconds(60)
        while ContinuousClock.now < end {
            if try await holds() { return true }
            try await Task.sleep(for: .milliseconds(10))
        }
        return false
    }

    @Test func aPictureThatWaitsForTimeIsToldAsStillToCome() async throws {
        let hold = Hold()
        defer { hold.letGo() }
        let h = try Harness(adjust: {
            $0.decodeBegins = { _ in hold.wait() }
            $0.decodeLimit = .milliseconds(200)
            $0.laterPauses = [.milliseconds(20)]
        })
        try await h.core.start()
        let app = try await h.session()
        let id = try #require(
            try await ContactSheetTests.add(
                app,
                [
                    [
                        "kind": "data", "mime": "image/png",
                        "base64": try ContactSheetTests.picture(640, 480),
                    ]
                ]
            ).first)
        let item = ItemID(unchecked: id)
        #expect(
            try await Self.eventually {
                try await h.core.store.ingestTarget(item)?.isGivenUpOn == true
            })
        #expect(await h.core.waitUntilIngestIdle())

        func analysis() async throws -> String? {
            let reply = try await app.send("items.get", ["ids": [id]])
            return (reply.result["items"] as? [[String: Any]])?.first?["analysis"] as? String
        }
        func shows() async throws -> String? {
            ContactSheetTests.entries(try await app.send("items.sheet")).first?["shows"] as? String
        }
        #expect(try await analysis() == "pending")
        #expect(try await shows() == "pending")
        let media = try await app.send("items.media", ["ids": [id], "variant": "thumbnail"])
        #expect(media.result["pending"] as? [String] == [id])

        hold.letGo()
        #expect(try await Self.eventually { try await shows() == "picture" })
        #expect(try await Self.eventually { try await analysis() == "done" })
        await h.core.stop()
    }

    /// Who waits for what is added: the person at the app or in the browser, and with a share of their
    /// own the programs. What the host brings in from a folder nobody sits and waits for.
    @Test func whoAddsSomethingSaysHowSoonItIsMade() async throws {
        let h = try Harness()
        #expect(try await h.session().asker == .person)
        #expect(try await h.session(.extension, scopes: [.add]).asker == .person)
        #expect(try await h.session(.agent).asker == .program)
        #expect(try await h.session(.cli).asker == .program)
        let folder = SessionOptions(fileRoots: [h.dir.url])
        #expect(try await h.session(options: folder).asker == .program)

        // The core is not started, so what is added waits.
        let picture = try ContactSheetTests.picture(64, 48)
        _ = try await ContactSheetTests.add(
            h.session(), [["kind": "data", "mime": "image/png", "base64": picture]])
        let jobs = try await h.core.store.claimJobs(
            prefix: "ingest.", limit: 9, priorities: 100..<Int.max)
        #expect(jobs.count == 1)
    }

    /// A download that is there whole and begins as a picture, which nobody had time to look at. It is
    /// taken as a dropped file is that was not measured in time, and never said to be no picture.
    @Test func aDownloadThatWasNotLookedAtInTimeIsTaken() async throws {
        let hold = Hold()
        defer { hold.letGo() }
        let dir = try TempDir()
        let limits = FetchLimits(probeTimeout: .milliseconds(50))
        let decodes = Decodes(most: .seconds(60), begins: { hold.wait() })
        try await IngestExecutor.$decodes.withValue(decodes) {
            let media = try await fetch(
                serving(FakeFetchTransport.png), "https://cdn.example/a", limits: limits, in: dir
            ).get()
            #expect(media.mime == "image/png" && media.file.pathExtension == "png")
            // What does not begin as one needs no time to be known.
            let page = Data("<!doctype html><p>hi</p>".utf8)
            #expect(
                await fetch(serving(page), "https://cdn.example/b", limits: limits, in: dir)
                    == .failure(.notMedia))
        }
        #expect(leftovers(dir).count == 1)

        let h = try Harness(
            fetcher: MediaFetcher(transport: serving(FakeFetchTransport.png), limits: limits),
            adjust: { $0.headerProbeLimit = .milliseconds(50) })
        try await h.core.start()
        let app = try await h.session()
        let id = try await IngestExecutor.$decodes.withValue(decodes) {
            try await ContactSheetTests.add(
                app, [["kind": "url", "expect": "media", "url": "https://media.squurl.test/a"]])[0]
        }
        #expect(
            try await Self.eventually {
                try await h.core.store.ingestTarget(ItemID(unchecked: id))?.state == .ready
            })
        await h.core.stop()
    }
}
