import CoreGraphics
import Foundation
import GRDB
import ImageIO
import SquurlModels
import SquurlTestKit
import Testing
import UniformTypeIdentifiers

@testable import SquurlIngest
@testable import SquurlStore

/// A picture with a clear ground gets the tile it is seen on for its color, and keeps its own colors in
/// its palette; in a library an earlier version filled, once, in the background.
@Suite struct ClearPicturesTests {
    static let drawn = URL(filePath: #filePath).deletingLastPathComponent()
        .appending(path: "../../../apps/workbench/src/shell/media/clear").standardizedFileURL
    static func file(_ name: String) -> URL { drawn.appending(path: "\(name).png") }

    static func colors(_ store: LibraryStore, _ id: ItemID) async throws -> (UInt32?, [String]) {
        (try await store.items([id]).first?.placeholder, try await store.palette(of: id).map(\.hex))
    }

    /// On the dark tile, and by its palette a picture in one color: white, to the eye.
    static func isWhiteOnDark(_ store: LibraryStore, _ id: ItemID) async throws -> Bool {
        let (tile, palette) = try await colors(store, id)
        guard tile == ClearGround.dark.rgb, palette.count == 1,
            let color = Int(palette[0].dropFirst(), radix: 16)
        else { return false }
        return [color >> 16, color >> 8 & 255, color & 255].allSatisfy { $0 >= 0xF8 }
    }

    /// A camera of lines a third of a pixel wide in the small copy its colors are read from.
    static func hairlines(to url: URL) throws -> URL {
        let context = try #require(
            CGContext(
                data: nil, width: 480, height: 480, bitsPerComponent: 8, bytesPerRow: 0,
                space: Rendering.srgb, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        context.setStrokeColor(CGColor(srgbRed: 1, green: 1, blue: 1, alpha: 1))
        context.setLineWidth(3)
        context.stroke(CGRect(x: 60, y: 120, width: 360, height: 240))
        context.strokeEllipse(in: CGRect(x: 180, y: 180, width: 120, height: 120))
        return try Fixtures.write(#require(context.makeImage()), to: url, type: .png)
    }

    @Test func aLogoGetsItsTileAndKeepsItsColors() async throws {
        let h = try Harness()
        let white = try await h.worker.add(file: Self.file("logo-white")).itemID
        let black = try await h.worker.add(file: Self.file("logo-black")).itemID
        let both = try await h.worker.add(file: Self.file("logo-navy-white")).itemID
        let photo = try await h.worker.add(file: Self.file("photo-round-corners")).itemID
        let icon = try await h.worker.add(
            file: Self.hairlines(to: h.scratch.file("icon.png"))
        ).itemID
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        #expect(try await Self.isWhiteOnDark(h.store, white))
        #expect(try await Self.colors(h.store, black) == (ClearGround.light.rgb, ["#0B0B0C"]))
        #expect(try await Self.colors(h.store, both).0 == ClearGround.gray.rgb)
        #expect(try await Self.colors(h.store, both).1.count == 2)
        #expect(try await Self.isWhiteOnDark(h.store, icon))
        let average = try #require(try await Self.colors(h.store, photo).0)
        #expect(!ClearGround.allCases.map(\.rgb).contains(average))
        await h.finish()
    }

    /// Of every kind of file the window takes that can be clear, each as another app would write it.
    @Test func aLogoInAnyKindOfFileGetsItsTile() async throws {
        let h = try Harness()
        let psd = try #require(UTType("com.adobe.photoshop-image"))
        for (name, tile) in [("icon-line-white", ClearGround.dark), ("icon-line-black", .light)] {
            let source = try #require(CGImageSourceCreateWithURL(Self.file(name) as CFURL, nil))
            let picture = try #require(CGImageSourceCreateImageAtIndex(source, 0, nil))
            for type in [UTType.tiff, .icns, .heic, psd] {
                let ending = try #require(type.preferredFilenameExtension)
                let file = try Fixtures.write(
                    picture, to: h.scratch.file("\(name).\(ending)"), type: type)
                #expect(GivenFile.look(at: file) == .shown, "\(ending)")
                let id = try await h.worker.add(file: file).itemID
                try await h.worker.start()
                #expect(await h.worker.waitUntilIdle())
                #expect(try await Self.colors(h.store, id).0 == tile.rgb, "\(name), \(ending)")
            }
        }
        await h.finish()
    }

    /// As an earlier version left it: averages, no palette for the hairlines, and no word of tiles.
    @Test func anOlderLibraryGetsItsTilesOnce() async throws {
        let h = try Harness()
        let white = try await h.worker.add(file: Self.file("logo-white")).itemID
        let photo = try await h.worker.add(file: Self.file("photo-hair-edge")).itemID
        let icon = try await h.worker.add(
            file: Self.hairlines(to: h.scratch.file("icon.png"))
        ).itemID
        let gone = try await h.worker.add(file: Self.file("logo-blue")).itemID
        let black = try await h.worker.add(file: Self.file("logo-black")).itemID
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        await h.worker.stop()
        DerivedLayout(package: h.store.package).remove(gone)
        try await h.store.pool.write { db in
            try db.execute(
                sql: """
                    UPDATE items SET placeholder = CASE id WHEN ? THEN 0x9E826D ELSE 0xFFFFFF END;
                    DELETE FROM item_colors WHERE item_id = ?;
                    DELETE FROM settings WHERE key = 'pictures.tiles'
                    """, arguments: [photo.rawValue, icon.rawValue])
        }
        for id in [white, black] {
            try await h.store.recordAnalysis(
                id, AnalysisResult(text: "nolu", textMethod: "test", languages: []))
        }
        let feed = try await h.store.pool.read(LibraryStore.latestSeq)

        func open() async throws -> (IngestWorker, EventLog) {
            var configuration = IngestConfiguration(pauseReason: { nil })
            configuration.tilesStart = .zero
            let worker = IngestWorker(store: h.store, configuration: configuration)
            let log = EventLog(worker.events())
            try await worker.start()
            let end = ContinuousClock.now + .untilStuck
            while try await h.store.tilesRule() == 0, ContinuousClock.now < end {
                try await Task.sleep(for: .milliseconds(10))
            }
            #expect(try await h.store.tilesRule() == IngestWorker.tilesRule)
            return (worker, log)
        }
        let (first, log) = try await open()
        #expect(try await Self.isWhiteOnDark(h.store, white))
        #expect(try await Self.isWhiteOnDark(h.store, icon))
        #expect(try await Self.colors(h.store, black) == (ClearGround.light.rgb, ["#0B0B0C"]))
        // Clear was black to what read them: only the black one is read again, its words kept till then.
        #expect(try await h.store.analysisMethods(of: white) == ["text": "test"])
        #expect(try await h.store.analysisMethods(of: black).isEmpty)
        #expect(try await h.store.queryLayout(ItemFilter(text: "nolu")).rows.count == 2)
        #expect(try await Self.colors(h.store, photo).0 == 0x9E826D)
        #expect(try await Self.colors(h.store, gone).0 == 0xFFFFFF, "nothing to look at")
        #expect(
            await log.waitFor { $0.contains(.appearance(white)) && $0.contains(.appearance(icon)) })
        #expect(!log.events.contains(.appearance(photo)))
        // Nobody's edit: nothing to undo and nothing to sync.
        #expect(try await h.store.pool.read(LibraryStore.latestSeq) == feed)
        await first.stop()

        // Done for good: the next start looks at none.
        try await h.store.pool.write { db in
            try db.execute(
                sql: "UPDATE items SET placeholder = 0xFFFFFF WHERE id = ?",
                arguments: [white.rawValue])
        }
        let (second, _) = try await open()
        try await Task.sleep(for: .milliseconds(200))
        #expect(try await Self.colors(h.store, white).0 == 0xFFFFFF)
        await second.stop()
        try? await h.store.close()
    }

    @Test func aPreviewThatICloudTookIsNotBroughtBack() async throws {
        let h = try Harness()
        let away = try await h.worker.add(file: Self.file("logo-white")).itemID
        let here = try await h.worker.add(file: Self.file("logo-black")).itemID
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        await h.worker.stop()
        try await h.store.pool.write { db in
            try db.execute(
                sql: """
                    UPDATE items SET placeholder = 0x808080;
                    DELETE FROM settings WHERE key = 'pictures.tiles'
                    """)
        }
        h.store.givenAway.withLock { $0 = { $0.contains("\(away.rawValue)/") } }
        var configuration = IngestConfiguration(pauseReason: { nil })
        configuration.tilesStart = .zero
        let worker = IngestWorker(store: h.store, configuration: configuration)
        try await worker.start()
        let end = ContinuousClock.now + .untilStuck
        while try await h.store.tilesRule() == 0, ContinuousClock.now < end {
            try await Task.sleep(for: .milliseconds(10))
        }
        await worker.stop()
        #expect(try await h.store.tilesRule() == IngestWorker.tilesRule)
        #expect(try await Self.colors(h.store, away).0 == 0x808080, "it stays off this Mac")
        #expect(try await Self.colors(h.store, here).0 == ClearGround.light.rgb)
        try? await h.store.close()
    }

    @Test func aColorGivenMeanwhileStays() async throws {
        let h = try Harness()
        let id = try await h.worker.add(file: Self.file("logo-black")).itemID
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        let now = try #require(try await Self.colors(h.store, id).0)
        #expect(try await h.store.recolor(id, from: 0x0B0B0C, to: 1, [], readAgain: true) == false)
        #expect(try await h.store.recolor(id, from: now, to: now, [], readAgain: true) == false)
        #expect(try await Self.colors(h.store, id) == (now, ["#0B0B0C"]))
        await h.finish()
    }

    @Test func onlyWhatCanBeClearIsLookedAt() async throws {
        let h = try Harness()
        let jpeg = try await h.worker.add(
            file: Fixtures.write(
                Fixtures.image(width: 60, height: 40), to: h.scratch.file("a.jpg"), type: .jpeg)
        ).itemID
        let logos = [
            try await h.worker.add(file: Self.file("logo-black")).itemID,
            try await h.worker.add(file: Self.file("logo-blue")).itemID,
            try await h.worker.add(file: Self.file("logo-white")).itemID,
        ]
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        let first = try await h.store.maybeClear(before: nil, limit: 2).map(\.id)
        let rest = try await h.store.maybeClear(before: first.last, limit: 2).map(\.id)
        #expect(first + rest == logos.sorted { $0.rawValue > $1.rawValue })
        #expect(!(first + rest).contains(jpeg))
        await h.finish()
    }
}
