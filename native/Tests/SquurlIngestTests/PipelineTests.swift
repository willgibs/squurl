import Foundation
import ImageIO
import SquurlModels
import SquurlStore
import Synchronization
import Testing
import UniformTypeIdentifiers

@testable import SquurlIngest

@Suite struct PipelineTests {
    /// Adds files through the worker, runs it dry and returns the ids.
    func ingest(_ h: Harness, _ files: [URL]) async throws -> [ItemID] {
        var ids: [ItemID] = []
        for file in files { ids.append(try await h.worker.add(file: file).itemID) }
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle(timeout: .seconds(60)))
        return ids
    }

    @Test func everyFormatGetsThumbnailsPosterColoursAndFacts() async throws {
        let h = try Harness(heic: .patient)
        defer { Task { await h.finish() } }
        let picture = Fixtures.image(width: 2000, height: 1000)
        var files = [
            try Fixtures.write(picture, to: h.scratch.file("a.jpg"), type: .jpeg),
            try Fixtures.write(picture, to: h.scratch.file("a.png"), type: .png),
            try Fixtures.write(picture, to: h.scratch.file("a.heic"), type: .heic),
            try Fixtures.animatedGIF(to: h.scratch.file("a.gif"), width: 400, height: 300),
            try Fixtures.webp(to: h.scratch.file("a.webp")),
            try Fixtures.pdf(to: h.scratch.file("a.pdf")),
            try await Fixtures.video(to: h.scratch.file("a.mp4")),
            try await Fixtures.video(to: h.scratch.file("a.mov"), fileType: .mov),
        ]
        if (CGImageDestinationCopyTypeIdentifiers() as? [String] ?? []).contains("public.avif") {
            files.append(
                try Fixtures.write(
                    Fixtures.image(width: 300, height: 200), to: h.scratch.file("a.avif"),
                    type: UTType("public.avif")!))
        }
        let ids = try await ingest(h, files)
        let locator = MediaLocator(store: h.store)
        for (file, id) in zip(files, ids) {
            let name = file.lastPathComponent
            let item = try #require(try await h.store.items([id]).first)
            #expect(item.width > 0 && item.height > 0, "\(name)")
            #expect(try await h.store.ingestTarget(id)?.state == .ready, "\(name)")
            #expect(try await h.store.palette(of: id).isEmpty == false, "\(name)")
            let thumb256 = try #require(await locator.locate(id, .thumb256), "\(name)")
            let thumb768 = try #require(await locator.locate(id, .thumb768), "\(name)")
            let thumb1536 = try #require(await locator.locate(id, .thumb1536), "\(name)")
            // On a real Mac always; a virtual one writes no HEIC (`DerivedEncoder.heicAvailable`).
            #expect(thumb256.pathExtension == "heic" || DerivedEncoder.isVirtualMac, "\(name)")
            // Long edges: capped at the variant size, never above the original.
            let long = max(item.width, item.height)
            for (url, edge) in [(thumb256, 256), (thumb768, 768), (thumb1536, 1536)] {
                let info = try #require(Fixtures.info(of: url), "\(name)")
                let got = max(info.width, info.height)
                if name.hasSuffix(".pdf") {
                    #expect(got == edge, "\(name) \(edge)")
                } else {
                    #expect(got == min(edge, long), "\(name) \(edge): \(got) vs \(long)")
                }
            }
            if name.hasSuffix(".mp4") || name.hasSuffix(".mov") || name.hasSuffix(".gif") {
                #expect(await locator.locate(id, .poster) != nil, "\(name)")
            } else {
                #expect(await locator.locate(id, .poster) == nil, "\(name)")
            }
            #expect(await locator.locate(id, .original) != nil, "\(name)")
        }
        let video = try #require(try await h.store.items([ids[6]]).first)
        #expect(video.kind == .video)
        #expect(abs((video.duration ?? 0) - 2) < 0.3)
        #expect(video.mimeType == "video/mp4")
        let gif = try #require(try await h.store.items([ids[3]]).first)
        #expect(gif.kind == .gif)
        // The WebP decodes to its real pixels, transparency included.
        let webp = try #require(await locator.locate(ids[4], .thumb256))
        let (r, g, b) = try Fixtures.pixel(of: webp, x: 10, y: 10)
        #expect(r > 180 && g < 80 && b < 80, "red left half: \(r) \(g) \(b)")
        #expect(try ColourTests.alpha(of: webp, x: 10, y: 10) == 255)
    }

    @Test func theWebPFixtureIsARealPicture() throws {
        let scratch = try Scratch()
        let url = try Fixtures.webp(to: scratch.file("w.webp"))
        #expect(Fixtures.info(of: url)?.type == "org.webmproject.webp")
        let left = try Fixtures.pixel(of: url, x: 5, y: 30)
        let right = try Fixtures.pixel(of: url, x: 90, y: 30)
        #expect(left.0 > 200 && left.2 < 50, "\(left)")
        #expect(right.2 > 200 && right.0 < 50, "\(right)")
    }

    @Test func videoPosterShowsThePicture() async throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        let ids = try await ingest(h, [try await Fixtures.video(to: h.scratch.file("v.mp4"))])
        let poster = try #require(await MediaLocator(store: h.store).locate(ids[0], .poster))
        let (r, g, b) = try Fixtures.pixel(of: poster, x: 20, y: 20)
        #expect(r > 150 && g < 100 && b < 100, "poster is the red frame: \(r) \(g) \(b)")
        #expect(Fixtures.info(of: poster)?.width == 160)
    }

    @Test func orientationIsAppliedToPixelsAndSize() async throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        // 40x20 stored, red left and blue right; orientation 6 shows it rotated 90 degrees
        // clockwise, so it is 20x40 with red on top.
        let url = try Fixtures.write(
            Fixtures.image(width: 40, height: 20), to: h.scratch.file("o.jpg"), type: .jpeg,
            orientation: 6)
        let ids = try await ingest(h, [url])
        let item = try #require(try await h.store.items(ids).first)
        #expect(item.width == 20 && item.height == 40)
        let thumb = try #require(await MediaLocator(store: h.store).locate(ids[0], .thumb256))
        let info = try #require(Fixtures.info(of: thumb))
        #expect(info.width == 20 && info.height == 40)
        let top = try Fixtures.pixel(of: thumb, x: 10, y: 5)
        let bottom = try Fixtures.pixel(of: thumb, x: 10, y: 35)
        #expect(top.0 > top.2, "top is red")
        #expect(bottom.2 > bottom.0, "bottom is blue")
    }

    /// Measures process memory, which depends on what else the process runs, so it is not in
    /// the gate: `SQURL_INGEST_MEMORY=1 swift test --filter aHundredMegapixel`. The bound the
    /// gate does enforce is the pixel budget (HostileInputTests).
    @Test(.enabled(if: ProcessInfo.processInfo.environment["SQURL_INGEST_MEMORY"] != nil))
    func aHundredMegapixelImageIsNeverLoadedWhole() async throws {
        let h = try Harness(concurrency: 1)
        defer { Task { await h.finish() } }
        let url = try Fixtures.hugeJPEG(
            to: h.scratch.file("huge.jpg"), width: 12_000, height: 12_000)

        // Adding hashes and clones the file; do that before measuring the ingest itself.
        let id = try await h.worker.add(file: url).itemID
        let baseline = Fixtures.footprint()
        let peak = Mutex<Int>(0)
        let sampler = Task.detached {
            while !Task.isCancelled {
                let now = Fixtures.footprint()
                peak.withLock { $0 = max($0, now) }
                try? await Task.sleep(for: .milliseconds(5))
            }
        }
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle(timeout: .seconds(120)))
        sampler.cancel()

        let growth = peak.withLock { $0 } - baseline
        // Decoded whole this 144-megapixel image is 576 MB (the bound is loose because other tests share the process); ImageIO downsamples as it reads.
        #expect(growth < 300_000_000, "memory grew by \(growth / 1_000_000) MB")
        let locator = MediaLocator(store: h.store)
        let thumb = try #require(await locator.locate(id, .thumb1536))
        #expect(Fixtures.info(of: thumb).map { max($0.width, $0.height) } == 1536)
        let item = try #require(try await h.store.items([id]).first)
        #expect(item.width == 12_000 && item.height == 12_000)
    }

    @Test func corruptFilesAreStoredAndMarkedFailed() async throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        let garbage = h.scratch.file("garbage.jpg")
        try Data((0..<3000).map { UInt8(truncatingIfNeeded: $0 &* 131) }).write(to: garbage)
        // A real PNG cut off after its header: the size reads, the pixels do not.
        let whole = try Fixtures.write(
            Fixtures.image(width: 300, height: 300), to: h.scratch.file("whole.png"), type: .png)
        let data = try Data(contentsOf: whole)
        let cut = h.scratch.file("cut.png")
        try data.prefix(40).write(to: cut)  // signature and IHDR only
        let broken = h.scratch.file("broken.mp4")
        try Data(repeating: 9, count: 800).write(to: broken)
        let good = try Fixtures.write(
            Fixtures.image(width: 50, height: 50), to: h.scratch.file("good.png"), type: .png)

        let log = EventLog(h.worker.events())
        let ids = try await ingest(h, [garbage, cut, broken, good])
        #expect(
            await log.waitFor { events in
                events.filter { if case .failed = $0 { true } else { false } }.count >= 3
            })

        for id in ids.prefix(3) {
            #expect(try await h.store.ingestTarget(id)?.state == .failed)
            #expect(await MediaLocator(store: h.store).locate(id, .original) != nil)
            #expect(await MediaLocator(store: h.store).locate(id, .thumb256) == nil)
        }
        #expect(try await h.store.ingestTarget(ids[3])?.state == .ready)
        #expect(log.events.filter { if case .failed = $0 { true } else { false } }.count == 3)
        // A permanent failure is not retried.
        let failures = try await h.store.failedJobErrors(prefix: "ingest.")
        #expect(failures.count == 3)
        #expect(try await h.store.jobCounts(prefix: "ingest.").failed == 3)
    }

    @Test func unknownFilesHaveNoPreview() async throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        let url = h.scratch.file("readme.txt")
        try Data("plain text".utf8).write(to: url)
        let ids = try await ingest(h, [url])
        #expect(try await h.store.ingestTarget(ids[0])?.state == .noPreview)
        let item = try #require(try await h.store.items(ids).first)
        #expect(item.mimeType == "text/plain")
        #expect(try await h.store.palette(of: ids[0]).isEmpty)
        #expect(await MediaLocator(store: h.store).locate(ids[0], .thumb256) == nil)
    }

    /// A container macOS has no movie type for is a video by its extension, with the MIME
    /// type the extension names, even when nothing here can read its few bytes; no size is
    /// invented. An extension nobody names stays a file.
    @Test(arguments: [
        ("mkv", "video/x-matroska"), ("webm", "video/webm"), ("flv", "video/x-flv"),
        ("wmv", "video/x-ms-wmv"), ("ogv", "video/ogg"), ("m2ts", "video/mp2t"),
    ])
    func videoContainersAreVideosByExtension(ext: String, mime: String) async throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        let url = h.scratch.file("reel.\(ext)")
        try Data([0x1A, 0x45, 0xDF, 0xA3, 1, 2, 3, 4]).write(to: url)
        let ids = try await ingest(h, [url])
        let item = try #require(try await h.store.items(ids).first)
        #expect(item.kind == .video)
        #expect(item.mimeType == mime)
        #expect(item.width == 0 && item.height == 0)
        #expect(item.duration == nil)
    }

    @Test func anUnknownExtensionStaysAFile() async throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        let url = h.scratch.file("reel.zzqq")
        try Data([0x1A, 0x45, 0xDF, 0xA3, 1, 2, 3, 4]).write(to: url)
        let ids = try await ingest(h, [url])
        let item = try #require(try await h.store.items(ids).first)
        #expect(item.kind == .file)
        #expect(item.mimeType == "application/octet-stream")
    }

    @Test func transientFailuresRetryThenGiveUp() async throws {
        let h = try Harness(maxAttempts: 2)
        defer { Task { await h.finish() } }
        let url = try Fixtures.write(
            Fixtures.image(width: 80, height: 60), to: h.scratch.file("r.png"), type: .png)
        let id = try await h.worker.add(file: url).itemID
        // Nothing can be written under derived/, so encoding fails every time.
        let derived = h.store.package.derivedURL
        try FileManager.default.setAttributes(
            [.posixPermissions: 0o500], ofItemAtPath: derived.path)
        defer {
            try? FileManager.default.setAttributes(
                [.posixPermissions: 0o700], ofItemAtPath: derived.path)
        }
        let log = EventLog(h.worker.events())
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle(timeout: .seconds(30)))
        #expect(
            await log.waitFor { events in
                events.contains { if case .failed = $0 { true } else { false } }
            })
        let retries = log.events.filter { if case .retrying = $0 { true } else { false } }.count
        #expect(retries == 1)
        #expect(try await h.store.jobCounts(prefix: "ingest.").failed == 1)
        #expect(try await h.store.ingestTarget(id)?.state == .failed)
    }

    @Test func regenerationRestoresDeletedDerivedFiles() async throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        let url = try Fixtures.write(
            Fixtures.image(width: 900, height: 600), to: h.scratch.file("g.jpg"), type: .jpeg)
        let ids = try await ingest(h, [url])
        let before = try await h.store.palette(of: ids[0])
        try FileManager.default.removeItem(at: h.store.package.derivedURL)
        try FileManager.default.createDirectory(
            at: h.store.package.derivedURL, withIntermediateDirectories: true)
        let locator = MediaLocator(store: h.store)
        #expect(await locator.locate(ids[0], .thumb768) == nil)
        try await h.worker.regenerateAll()
        #expect(await h.worker.waitUntilIdle(timeout: .seconds(30)))
        #expect(await locator.locate(ids[0], .thumb768) != nil)
        #expect(await locator.locate(ids[0], .thumb256) != nil)
        #expect(try await h.store.palette(of: ids[0]) == before)
    }
}
