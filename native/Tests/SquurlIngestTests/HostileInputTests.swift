import AVFoundation
import Foundation
import ImageIO
import SquurlModels
import SquurlTestKit
import Synchronization
import Testing
import UniformTypeIdentifiers

@testable import SquurlIngest
@testable import SquurlStore

/// Files from the web, agents and phones: tiny files declaring enormous sizes, files named as
/// something they are not, decoders that never return.
@Suite struct HostileInputTests {
    let scratch = try! Scratch()

    static func le32(_ value: UInt32) -> [UInt8] {
        withUnsafeBytes(of: value.littleEndian, Array.init)
    }
    static func be32(_ value: UInt32) -> [UInt8] {
        withUnsafeBytes(of: value.bigEndian, Array.init)
    }

    /// A BMP header declaring `width` x `height` with no pixel data. BMP decodes whole, so
    /// trusting it would allocate width x height x 4 bytes.
    static func bmpBomb(width: UInt32, height: UInt32) -> Data {
        var bytes: [UInt8] = Array("BM".utf8) + le32(54) + le32(0) + le32(54)
        bytes += le32(40) + le32(width) + le32(height) + [1, 0, 24, 0] + le32(0) + le32(0)
        bytes += le32(2835) + le32(2835) + le32(0) + le32(0)
        return Data(bytes + [0, 0, 0, 0])
    }

    static func crc32(_ bytes: [UInt8]) -> UInt32 {
        var crc: UInt32 = 0xFFFF_FFFF
        for byte in bytes {
            crc ^= UInt32(byte)
            for _ in 0..<8 { crc = crc & 1 == 1 ? (crc >> 1) ^ 0xEDB8_8320 : crc >> 1 }
        }
        return ~crc
    }

    /// A PNG signature and header declaring `width` x `height`, and nothing else.
    static func pngBomb(width: UInt32, height: UInt32, interlaced: Bool = false) -> Data {
        let body =
            Array("IHDR".utf8) + be32(width) + be32(height) + [8, 6, 0, 0, interlaced ? 1 : 0]
        let chunk = be32(13) + body + be32(crc32(body))
        return Data([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A] + chunk)
    }

    @Test func decompressionBombsAreRefusedFromTheHeader() async throws {
        let bmp = scratch.file("bomb.bmp")
        try Self.bmpBomb(width: 30_000, height: 30_000).write(to: bmp)
        let png = scratch.file("bomb.png")
        try Self.pngBomb(width: 100_000, height: 100_000).write(to: png)
        for url in [bmp, png] {
            await #expect(throws: IngestError.self, "\(url.lastPathComponent)") {
                try await MediaProbe.probe(url)
            }
            #expect(throws: IngestError.self) { try Rendering.thumbnail(of: url, maxPixel: 256) }
        }
        // Within budget the same formats are fine.
        #expect(throws: Never.self) {
            try MediaProbe.checkPixelBudget(type: "com.microsoft.bmp", width: 6000, height: 4000)
            try MediaProbe.checkPixelBudget(type: "public.png", width: 30_000, height: 30_000)
        }
        #expect(throws: IngestError.self) {
            try MediaProbe.checkPixelBudget(type: "public.png", width: .max, height: .max)
        }

        let h = try Harness()
        defer { Task { await h.finish() } }
        var ids: [ItemID] = []
        for url in [bmp, png] { ids.append(try await h.worker.add(file: url).itemID) }
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        for id in ids { #expect(try await h.store.ingestTarget(id)?.state == .failed) }
    }

    /// What ImageIO says of a small picture of this kind, from its header.
    private func properties(_ type: UTType, _ side: Int, _ written: [CFString: Any] = [:]) throws
        -> [CFString: Any]
    {
        let url = scratch.file("\(UUID()).picture")
        let picture = try #require(
            CGImageDestinationCreateWithURL(
                url as CFURL, type.identifier as CFString, 1, nil))
        CGImageDestinationAddImage(
            picture, Fixtures.image(width: side, height: side), written as CFDictionary)
        try #require(CGImageDestinationFinalize(picture))
        let source = try #require(MediaProbe.imageSource(url)?.source)
        return try #require(
            CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any])
    }

    /// What a decoder has to hold at once has the lower ceiling, whatever the format: all of a PNG
    /// that comes in passes, and a tile of what is made of tiles. Told from the headers of real files.
    @Test func whatIsHeldAtOnceHasACeilingOfItsOwn() throws {
        func fits(_ type: UTType, _ side: Int, _ properties: [CFString: Any]) -> Bool {
            (try? MediaProbe.checkPixelBudget(
                type: type.identifier, width: side, height: side, properties: properties)) != nil
        }
        let plain = try properties(.png, 40)
        #expect(fits(.png, 30_000, plain))
        let passes = try properties(
            .png, 40, [kCGImagePropertyPNGDictionary: [kCGImagePropertyPNGInterlaceType: 1]])
        #expect(fits(.png, 8000, passes) && !fits(.png, 8001, passes))
        // A JPEG is made small as it is read, also one that comes in passes.
        let progressive = try properties(
            .jpeg, 40, [kCGImagePropertyJFIFDictionary: [kCGImagePropertyJFIFIsProgressive: true]])
        #expect(fits(.jpeg, 30_000, progressive))

        // One larger than a tile is written in tiles, a smaller one is a tile of its own.
        let photo = try properties(.heic, 1200)
        #expect(fits(.heic, 30_000, photo))
        let one = try properties(.heic, 400)
        let tiles = one[kCGImagePropertyTIFFDictionary] as? [CFString: Any]
        #expect(tiles?[kCGImagePropertyTIFFTileWidth] as? Int == 400)
        func whole(_ side: Int) -> [CFString: Any] {
            [
                kCGImagePropertyTIFFDictionary: [
                    kCGImagePropertyTIFFTileWidth: side, kCGImagePropertyTIFFTileLength: side,
                ]
            ]
        }
        #expect(fits(.heic, 8000, whole(8000)) && !fits(.heic, 8001, whole(8001)))
        #expect(!fits(.heic, 30_000, whole(.max)))
    }

    @Test func markupIsStoredWithoutPreviewNotFailed() async throws {
        let svg = scratch.file("logo.svg")
        try Data(
            #"<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>"#
                .utf8
        ).write(to: svg)
        let html = scratch.file("page.html")
        try Data("<html><body><script>alert(1)</script></body></html>".utf8).write(to: html)
        let empty = scratch.file("empty")
        try Data().write(to: empty)
        #expect(MediaProbe.isSVG(svg) && !MediaProbe.isSVG(html))
        for url in [svg, html, empty] {
            #expect(
                try await MediaProbe.probe(url).mediaClass == .other, "\(url.lastPathComponent)")
        }
        let h = try Harness()
        defer { Task { await h.finish() } }
        let id = try await h.worker.add(file: html).itemID
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        #expect(try await h.store.ingestTarget(id)?.state == .noPreview)
    }

    @Test func mislabelledFilesAreJudgedByContent() async throws {
        let picture = try Fixtures.write(
            Fixtures.image(width: 30, height: 20), to: scratch.file("clip.mov"), type: .png)
        #expect(try await MediaProbe.probe(picture).mediaClass == .image(animated: false))
        let empty = scratch.file("zero.jpg")
        try Data().write(to: empty)
        await #expect(throws: IngestError.self) { try await MediaProbe.probe(empty) }
        let text = scratch.file("fake.mp4")
        try Data("<html></html>".utf8).write(to: text)
        await #expect(throws: IngestError.self) { try await MediaProbe.probe(text) }
    }

    /// What a move brings has its shape in the grid from the first on, a video too.
    @Test func aMoveMeasuresItsVideosAhead() async throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        let video = try await Fixtures.video(to: scratch.file("clip.mp4"), width: 200, height: 96)
        let size = try #require(await h.worker.measureAhead(makers: true)(video))
        #expect(size == MediaHeader(width: 200, height: 96))
        let text = scratch.file("fake.mp4")
        try Data("<html></html>".utf8).write(to: text)
        #expect(await h.worker.measureAhead(makers: true)(text) == nil)
    }

    @Test func aStalledDecoderIsAbandonedAtTheDeadline() async throws {
        let release = Mutex(false)
        await #expect(throws: IngestError.timedOut(.milliseconds(50))) {
            try await IngestExecutor.run(limit: .milliseconds(50)) {
                while !release.withLock({ $0 }) { usleep(1000) }
                return 1
            }
        }
        release.withLock { $0 = true }
        await #expect(throws: IngestError.timedOut(.milliseconds(50))) {
            try await IngestExecutor.deadline(limit: .milliseconds(50)) {
                try await Task.sleep(for: .seconds(3600))
                return 1
            }
        }
        #expect(try await IngestExecutor.run(limit: .seconds(600)) { 7 } == 7)
    }

    @Test func stoppingReleasesAStalledDecoderAtOnce() async throws {
        let release = Mutex(false)
        defer { release.withLock { $0 = true } }
        let task = Task {
            try await IngestExecutor.run(limit: .seconds(3600)) {
                while !release.withLock({ $0 }) { usleep(1000) }
                return 1
            }
        }
        task.cancel()
        await #expect(throws: CancellationError.self) { try await task.value }
    }

    @Test func aCancelledVideoProbeIsACancellationNotAFailure() async throws {
        let url = try await Fixtures.video(to: scratch.file("c.mp4"))
        let task = Task {
            withUnsafeCurrentTask { $0?.cancel() }
            return try await MediaProbe.probe(url)
        }
        await #expect(throws: CancellationError.self) { try await task.value }
    }
}
