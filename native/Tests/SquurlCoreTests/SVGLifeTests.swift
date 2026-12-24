import Foundation
import SquurlIngest
import SquurlModels
import SquurlStore
import Testing

@testable import SquurlCore

/// What becomes of an SVG's picture, and of the verdict on one that cannot be drawn, when the file is
/// changed outside Squurl, thrown away, brought back or saved again.
@Suite(.serialized) struct SVGLifeTests {
    private static func svg(_ width: Int, _ body: String) -> Data {
        Data(
            #"<svg xmlns="http://www.w3.org/2000/svg" width="\#(width)" height="40">\#(body)</svg>"#
                .utf8)
    }
    private static let red = svg(80, ##"<rect width="80" height="40" fill="#d02020"/>"##)
    private static let blue = svg(120, ##"<rect width="120" height="40" fill="#2040d0"/>"##)
    private static let broken = Data(red.dropLast(12))

    private struct Seen: Equatable {
        var width: Int?
        var hasColor: Bool
        var analysis: String?
        var previews: Int
    }

    private struct Life {
        let h: Harness
        let app: Session
        let id: String

        init(_ bytes: Data) async throws {
            h = try Harness()
            try await h.core.start()
            app = try await h.session()
            let added = try await Self.add(bytes, app)
            id = try #require(added["id"] as? String)
            #expect(await h.core.waitUntilIngestIdle(timeout: .seconds(60)))
        }

        static func add(_ bytes: Data, _ app: Session) async throws -> [String: Any] {
            let input = [
                "kind": "data", "mime": "image/svg+xml", "fileName": "Logo.svg",
                "base64": bytes.base64EncodedString(),
            ]
            let reply = try await app.send("items.add", ["inputs": [input]])
            return try #require((reply.result["outcomes"] as? [[String: Any]])?.first)
        }

        func seen() async throws -> Seen {
            let reply = try await app.send("items.get", ["ids": [id]])
            let item = try #require((reply.result["items"] as? [[String: Any]])?.first)
            let media = try await app.send("items.media", ["ids": [id], "variant": "thumbnail"])
            return Seen(
                width: item["width"] as? Int, hasColor: item["color"] != nil,
                analysis: item["analysis"] as? String,
                previews: (media.result["media"] as? [Any])?.count ?? 0)
        }

        /// Puts other bytes in the original's place, and waits until what is seen of it is `until`.
        func replace(_ bytes: Data, until: (Seen) -> Bool) async throws -> Seen {
            let file = try await OriginalsWatcherTests.original(id, h)
            let other = h.dir.url.appending(path: "other-\(UUID().uuidString).svg")
            try bytes.write(to: other)
            _ = try FileManager.default.replaceItemAt(file, withItemAt: other)
            return try await wait(until)
        }

        func wait(_ until: (Seen) -> Bool) async throws -> Seen {
            let end = ContinuousClock.now + .seconds(30)
            while true {
                let now = try await seen()
                if until(now) || ContinuousClock.now > end { return now }
                try await Task.sleep(for: .milliseconds(100))
            }
        }
    }

    @Test func oneChangedOutsideSquurlIsDrawnAnew() async throws {
        let life = try await Life(Self.red)
        #expect(try await life.seen().width == 80)
        let blue = try await life.replace(Self.blue) { $0.width == 120 && $0.hasColor }
        #expect(blue.width == 120 && blue.hasColor && blue.previews == 1)
        // What it was is not shown for what it is now.
        let broken = try await life.replace(Self.broken) { $0.previews == 0 && !$0.hasColor }
        #expect(!broken.hasColor && broken.previews == 0)
        #expect(await life.h.core.waitUntilIngestIdle(timeout: .seconds(60)))
        // Nor is the verdict kept for a file that is sound again.
        let red = try await life.replace(Self.red) { $0.width == 80 && $0.hasColor }
        #expect(red.width == 80 && red.hasColor && red.previews == 1)
        await life.h.core.stop()
    }

    @Test(arguments: [true, false])
    func theTrashAndAnUndoChangeNothing(_ isSound: Bool) async throws {
        let life = try await Life(isSound ? Self.red : Self.broken)
        let before = try await life.wait { $0.analysis == "done" }
        #expect(before.hasColor == isSound && before.previews == (isSound ? 1 : 0))
        _ = try await life.app.send("items.trash", ["ids": [life.id]])
        _ = try await life.app.send("items.restore", ["ids": [life.id]])
        #expect(try await life.seen() == before)
        let gone = try await life.app.send("items.trash", ["ids": [life.id]])
        let act = try #require(gone.result["activityId"] as? String)
        _ = try await life.app.send(
            "history.undo", ["target": ["kind": "activity", "id": act]])
        #expect(await life.h.core.waitUntilIngestIdle(timeout: .seconds(60)))
        #expect(try await life.seen() == before)
        // Saved again it is the same save.
        let again = try await Life.add(isSound ? Self.red : Self.broken, life.app)
        #expect(again["status"] as? String == "duplicate" && again["id"] as? String == life.id)
        await life.h.core.stop()
    }
}
