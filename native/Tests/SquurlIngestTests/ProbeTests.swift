import AVFoundation
import Foundation
import ImageIO
import Testing
import UniformTypeIdentifiers

@testable import SquurlIngest

@Suite struct ProbeTests {
    let scratch = try! Scratch()

    @Test func stillImageFormats() async throws {
        let picture = Fixtures.image(width: 64, height: 40)
        var cases: [(String, UTType, String)] = [
            ("a.jpg", .jpeg, "image/jpeg"), ("a.png", .png, "image/png"),
            ("a.heic", .heic, "image/heic"),
        ]
        if (CGImageDestinationCopyTypeIdentifiers() as? [String] ?? []).contains("public.avif") {
            cases.append(("a.avif", UTType("public.avif")!, "image/avif"))
        }
        for (name, type, mime) in cases {
            let url = try Fixtures.write(picture, to: scratch.file(name), type: type)
            let result = try await MediaProbe.probe(url)
            #expect(result.mediaClass == .image(animated: false), "\(name)")
            #expect(result.mime == mime, "\(name)")
            #expect(result.width == 64 && result.height == 40, "\(name)")
            #expect(result.byteSize > 0)
        }
    }

    @Test func webp() async throws {
        let result = try await MediaProbe.probe(try Fixtures.webp(to: scratch.file("a.webp")))
        #expect(result.mediaClass == .image(animated: false))
        #expect(result.mime == "image/webp")
        #expect(result.width == 96 && result.height == 64)
    }

    @Test func animatedGIF() async throws {
        let result = try await MediaProbe.probe(
            try Fixtures.animatedGIF(to: scratch.file("a.gif"), width: 40, height: 30, frames: 3))
        #expect(result.mediaClass == .image(animated: true))
        #expect(result.frameCount == 3)
        #expect(result.mime == "image/gif")
        #expect(result.width == 40 && result.height == 30)
    }

    @Test(arguments: [1, 3, 6, 8])
    func orientationSwapsSides(orientation: Int) async throws {
        let url = try Fixtures.write(
            Fixtures.image(width: 40, height: 20), to: scratch.file("o\(orientation).jpg"),
            type: .jpeg, orientation: orientation)
        let result = try await MediaProbe.probe(url)
        // 5-8 are the rotated orientations.
        let rotated = orientation >= 5
        #expect(result.width == (rotated ? 20 : 40))
        #expect(result.height == (rotated ? 40 : 20))
    }

    /// What is in a PDF is for `PDFReader` alone to say.
    @Test func aPDFIsNotOpened() async throws {
        let result = try await MediaProbe.probe(
            try Fixtures.pdf(to: scratch.file("a.pdf"), width: 300, height: 400))
        #expect(result.mediaClass == .other)
        #expect(result.width == 0 && result.height == 0)
    }

    @Test(arguments: [("a.mp4", AVFileType.mp4), ("a.mov", AVFileType.mov)])
    func video(name: String, type: AVFileType) async throws {
        let url = try await Fixtures.video(
            to: scratch.file(name), width: 160, height: 96, seconds: 2, fileType: type)
        let result = try await MediaProbe.probe(url)
        #expect(result.mediaClass == .video)
        #expect(result.width == 160 && result.height == 96)
        #expect(abs((result.duration ?? 0) - 2) < 0.3)
        #expect(result.mime == (type == .mp4 ? "video/mp4" : "video/quicktime"))
    }

    @Test func otherFilesAreStoredWithoutPreview() async throws {
        let url = scratch.file("notes.txt")
        try Data("hello".utf8).write(to: url)
        let result = try await MediaProbe.probe(url)
        #expect(result.mediaClass == .other)
        #expect(result.mime == "text/plain")
        let blob = scratch.file("mystery.zzqq")
        try Data([1, 2, 3, 4]).write(to: blob)
        #expect(try await MediaProbe.probe(blob).mediaClass == .other)
    }

    @Test func contentBeatsExtension() async throws {
        let url = try Fixtures.write(
            Fixtures.image(width: 10, height: 10), to: scratch.file("photo.dat"), type: .png)
        let result = try await MediaProbe.probe(url)
        #expect(result.mediaClass == .image(animated: false))
        #expect(result.mime == "image/png")
    }

    @Test func corruptImageThrows() async throws {
        let url = scratch.file("bad.jpg")
        try Data((0..<2000).map { UInt8(truncatingIfNeeded: $0 &* 31) }).write(to: url)
        await #expect(throws: IngestError.self) { try await MediaProbe.probe(url) }
        let video = scratch.file("bad.mp4")
        try Data(repeating: 7, count: 500).write(to: video)
        await #expect(throws: IngestError.self) { try await MediaProbe.probe(video) }
    }
}
