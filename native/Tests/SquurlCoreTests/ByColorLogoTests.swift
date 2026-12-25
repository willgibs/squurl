import CoreGraphics
import Foundation
import SquurlModels
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// Logos on nothing in the order `by_color`. The color such an item says is that of the tile it is
/// seen on, light behind a black logo and dark behind a white one; its place is that of its own ink.
/// A PDF among them has a picture and a color too, but no palette: only pictures are read for one.
@Suite struct ByColorLogoTests {
    private static let names = ["logo-white", "logo-black", "logo-blue"]

    /// The logos, looked at by ingest and read, beside a picture of each color a tile or an ink has.
    private static func library(_ h: Harness) async throws -> [String: String] {
        var names: [String: String] = [:]
        let folder = URL(filePath: #filePath).deletingLastPathComponent()
            .appending(path: "../../../apps/workbench/src/shell/media/clear").standardizedFileURL
        for name in Self.names {
            let id = try await h.core.ingest.add(file: folder.appending(path: "\(name).png")).itemID
            names[id.rawValue] = name
        }
        let sheet = h.dir.url.appending(path: "red.pdf")
        var page = CGRect(x: 0, y: 0, width: 300, height: 400)
        let pdf = try #require(CGContext(sheet as CFURL, mediaBox: &page, nil))
        pdf.beginPDFPage(nil)
        pdf.setFillColor(CGColor(srgbRed: 0.7, green: 0.1, blue: 0.1, alpha: 1))
        pdf.fill(page)
        pdf.endPDFPage()
        pdf.closePDF()
        names[try await h.core.ingest.add(file: sheet).itemID.rawValue] = "a red PDF"
        try await h.core.ingest.start()
        #expect(await h.core.ingest.waitUntilIdle(timeout: .seconds(600)))
        await h.core.ingest.stop()
        let pictures = [
            ("red", 0xB3202A), ("blue", 0x2348B0), ("light", 0xE8E8E8), ("gray", 0x8A8A8A),
            ("dark", 0x2C2C2E),
        ]
        let ids = try await ColorTests.seed(h.core.store, pictures.map { [($0.1, 1)] })
        for (id, (name, _)) in zip(ids, pictures) { names[id] = name }
        for (id, name) in names where Self.names.contains(name) { try await read(h, id) }
        return names
    }

    private static func read(_ h: Harness, _ id: String) async throws {
        try await h.core.store.recordAnalysis(
            ItemID(unchecked: id), AnalysisResult(text: "", textMethod: "test"))
    }

    private static let inOrder = [
        "red", "logo-blue", "blue", "logo-white", "light", "gray", "dark", "logo-black",
        "a red PDF",
    ]

    @Test func aLogoStandsWithItsInkAndNotWithItsTile() async throws {
        let h = try Harness()
        let names = try await Self.library(h)
        let app = try await h.session()
        let reply = try await app.send("items.query", ["sort": "by_color"])
        #expect(reply.ok, "\(reply.json)")
        #expect(ColorTests.ids(reply).map { names[$0] } == Self.inOrder)
        let sheet = try await app.send("items.sheet", ["sort": "by_color"])
        #expect(sheet.ok, "\(sheet.json)")
        let entries = sheet.result["entries"] as? [[String: Any]] ?? []
        #expect(entries.map { names[$0["id"] as? String ?? ""] } == Self.inOrder)
    }

    /// In a library of an earlier version the logos get their tiles in the background. Those that
    /// are read again have no palette until they are: they wait at the end, and then come back to
    /// where they were. A run that has begun is not disturbed by it.
    @Test func whileAnOlderLibraryIsPutRight() async throws {
        let h = try Harness()
        let names = try await Self.library(h)
        let store = h.core.store
        let logos = names.filter { Self.names.contains($0.value) }.map(\.key)
        var tiles: [String: UInt32] = [:]
        for id in logos {
            let id = ItemID(unchecked: id)
            tiles[id.rawValue] = try #require(try await store.items([id]).first?.placeholder)
            let palette = try await store.palette(of: id)
            try await store.recordAppearance(id, placeholder: 0x123456, palette: palette)
        }
        let app = try await h.session()
        func order() async throws -> [String?] {
            let reply = try await app.send("items.query", ["sort": "by_color"])
            #expect(reply.ok, "\(reply.json)")
            return ColorTests.ids(reply).map { names[$0] }
        }
        #expect(try await order() == Self.inOrder)

        let first = try await app.send("items.query", ["sort": "by_color", "limit": 3])
        var run = ColorTests.ids(first).map { names[$0] }
        // What the worker does for each (`tileOlderPictures`).
        for id in logos {
            let tile = try #require(tiles[id])
            let changed = try await store.recolor(
                ItemID(unchecked: id), from: 0x123456, to: tile, [],
                readAgain: tile != ClearGround.dark.rgb)
            #expect(changed)
        }
        var cursor = first.result["cursor"] as? String
        while let next = cursor {
            let page = try await app.send("items.query", ["cursor": next, "limit": 3])
            #expect(page.ok, "\(page.json)")
            run += ColorTests.ids(page).map { names[$0] }
            cursor = page.result["cursor"] as? String
        }
        #expect(run == Self.inOrder)
        let meanwhile = try await order()
        #expect(meanwhile.prefix(6) == ["red", "blue", "logo-white", "light", "gray", "dark"])
        #expect(Set(meanwhile.suffix(3)) == ["logo-black", "logo-blue", "a red PDF"])

        for id in logos { try await Self.read(h, id) }
        #expect(try await order() == Self.inOrder)
    }
}
