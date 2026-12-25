import Foundation
import SquurlModels
import SquurlStore
import Testing

@testable import SquurlCore

/// A library whose folder is moved in Finder while it is open.
@Suite struct MovedLibraryTests {
    /// Squurl knows its files by their path. What it wrote after the folder was moved went to a new
    /// folder at the old place: the picture lay there and the library that names it elsewhere, and
    /// at the next start a folder without a library was where the library should have been.
    @Test func nothingIsWrittenAtItsOldPlace() async throws {
        let h = try Harness()
        try await h.core.start()
        let app = try await h.session()
        let picture = h.dir.url.appending(path: "one.png")
        try Pictures.png(bands: [(0x336699, 1)]).write(to: picture)
        let before = try await app.send(
            "items.add", ["inputs": [["kind": "file", "path": picture.path]]])
        #expect(before.ok, "\(before.json)")
        #expect(await h.core.waitUntilIngestIdle(timeout: .seconds(120)))

        let place = h.core.store.package.root
        let elsewhere = h.dir.url.appending(path: "Elsewhere.squurllibrary")
        try FileManager.default.moveItem(at: place, to: elsewhere)
        let other = h.dir.url.appending(path: "two.png")
        try Pictures.png(bands: [(0x993366, 1)]).write(to: other)
        let after = try await app.send(
            "items.add", ["inputs": [["kind": "file", "path": other.path]]])
        let outcome = (after.result["outcomes"] as? [[String: Any]])?.first?["status"] as? String
        #expect(!after.ok || outcome == "failed", "saved where nobody finds it: \(after.json)")
        _ = try? h.core.store.snapshot()
        _ = await h.core.waitUntilIngestIdle(timeout: .seconds(2))
        #expect(!FileManager.default.fileExists(atPath: place.path))
        await h.core.stop()
    }
}
