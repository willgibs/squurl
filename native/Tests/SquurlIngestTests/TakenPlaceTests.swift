import AVFoundation
import Foundation
import ImageIO
import Testing
import UniformTypeIdentifiers

@testable import SquurlIngest

/// Where a picture or a video says it was taken: found in every way it is said, and taken out of a copy
/// that is otherwise the same.
@Suite struct TakenPlaceTests {
    let dir: Scratch

    init() throws { dir = try Scratch() }

    // MARK: Pictures

    private func picture(
        _ name: String, _ type: UTType, _ properties: [CFString: Any] = [:],
        _ metadata: CGImageMetadata? = nil
    ) throws -> URL {
        let url = dir.file(name)
        let image = Fixtures.image(width: 40, height: 30)
        let out = try #require(
            CGImageDestinationCreateWithURL(url as CFURL, type.identifier as CFString, 1, nil))
        if let metadata {
            CGImageDestinationAddImageAndMetadata(out, image, metadata, nil)
        } else {
            CGImageDestinationAddImage(out, image, properties as CFDictionary)
        }
        try #require(CGImageDestinationFinalize(out))
        return url
    }

    private static nonisolated(unsafe) let gps: [CFString: Any] = [
        kCGImagePropertyGPSLatitude: 52.5, kCGImagePropertyGPSLatitudeRef: "N",
        kCGImagePropertyGPSLongitude: 13.4, kCGImagePropertyGPSLongitudeRef: "E",
    ]

    @Test func itIsFoundHoweverItIsSaid() async throws {
        let plain = try picture("plain.jpg", .jpeg)
        #expect(await TakenPlace.look(in: plain) == .notSaid)
        // A camera that writes only which version its table has, and a date.
        let version = try picture(
            "version.jpg", .jpeg,
            [kCGImagePropertyGPSDictionary: [kCGImagePropertyGPSDateStamp: "2024:01:01"]])
        #expect(await TakenPlace.look(in: version) == .notSaid)
        // The middle of what is in the picture, in its pixels.
        let subject = try picture(
            "subject.jpg", .jpeg,
            [
                kCGImagePropertyExifDictionary: [
                    kCGImagePropertyExifSubjectLocation: [10, 10]
                ]
            ])
        #expect(await TakenPlace.look(in: subject) == .notSaid)
        for type in [UTType.jpeg, .png, .tiff, .heic] {
            let url = try picture(
                "gps.\(type.preferredFilenameExtension ?? "x")", type,
                [kCGImagePropertyGPSDictionary: Self.gps])
            #expect(await TakenPlace.look(in: url) == .said, "\(type)")
        }
        let press = try picture(
            "press.jpg", .jpeg, [kCGImagePropertyIPTCDictionary: [kCGImagePropertyIPTCCity: "Ulm"]])
        #expect(await TakenPlace.look(in: press) == .said)

        let metadata = CGImageMetadataCreateMutable()
        let space = "http://ns.example.com/drone/1.0/" as CFString
        #expect(
            CGImageMetadataRegisterNamespaceForPrefix(metadata, space, "drone" as CFString, nil))
        let tag = try #require(
            CGImageMetadataTagCreate(
                space, "drone" as CFString, "GpsLatitude" as CFString, .string, "52.5" as CFString))
        #expect(CGImageMetadataSetTagWithPath(metadata, nil, "drone:GpsLatitude" as CFString, tag))
        let drone = try picture("drone.jpg", .jpeg, [:], metadata)
        #expect(await TakenPlace.look(in: drone) == .said)
        let copy = dir.file("drone-copy.jpg")
        #expect(await TakenPlace.remove(from: drone, to: copy))
        #expect(await TakenPlace.look(in: copy) == .notSaid)
    }

    @Test(arguments: [UTType.jpeg, .tiff, .heic]) func itIsTakenOutAndNothingElse(_ type: UTType)
        async throws
    {
        let ext = try #require(type.preferredFilenameExtension)
        let url = try picture(
            "a.\(ext)", type,
            [
                kCGImagePropertyGPSDictionary: Self.gps,
                kCGImagePropertyOrientation: 6,
                kCGImagePropertyExifDictionary: [
                    kCGImagePropertyExifLensModel: "Fifty",
                    kCGImagePropertyExifDateTimeOriginal: "2024:05:01 10:00:00",
                ],
                kCGImagePropertyIPTCDictionary: [
                    kCGImagePropertyIPTCCity: "Ulm", kCGImagePropertyIPTCHeadline: "Chair",
                ],
            ])
        let copy = dir.file("copy.\(ext)")
        #expect(await TakenPlace.remove(from: url, to: copy))
        #expect(await TakenPlace.look(in: copy) == .notSaid)
        let (before, after) = (try Self.pixels(url), try Self.pixels(copy))
        #expect(before == after, "not a pixel is another")
        let source = try #require(CGImageSourceCreateWithURL(copy as CFURL, nil))
        let kept = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any]
        #expect(kept?[kCGImagePropertyOrientation] as? Int == 6)
        let exif = kept?[kCGImagePropertyExifDictionary] as? [CFString: Any]
        #expect(exif?[kCGImagePropertyExifLensModel] as? String == "Fifty")
    }

    private static func pixels(_ url: URL) throws -> Data? {
        let source = try #require(CGImageSourceCreateWithURL(url as CFURL, nil))
        return CGImageSourceCreateImageAtIndex(source, 0, nil)?.dataProvider?.data as Data?
    }

    /// macOS answers that it wrote a PNG without the place, and has kept it.
    @Test func whatKeepsItIsNotSent() async throws {
        let url = try picture("a.png", .png, [kCGImagePropertyGPSDictionary: Self.gps])
        let copy = dir.file("copy.png")
        #expect(await !TakenPlace.remove(from: url, to: copy))
        #expect(!FileManager.default.fileExists(atPath: copy.path))
        #expect(!TakenPlace.canBeRemoved(from: "png"))
    }

    // MARK: Videos

    @Test(arguments: [AVFileType.mov, .mp4]) func aVideoLosesItToo(_ type: AVFileType) async throws
    {
        let ext = type == .mov ? "mov" : "mp4"
        let plain = try await Fixtures.video(to: dir.file("plain.\(ext)"), fileType: type)
        #expect(await TakenPlace.look(in: plain) == .notSaid)
        let url = dir.file("a.\(ext)")
        let session = try #require(
            AVAssetExportSession(
                asset: AVURLAsset(url: plain), presetName: AVAssetExportPresetPassthrough))
        let place = AVMutableMetadataItem()
        place.identifier =
            type == .mov ? .quickTimeMetadataLocationISO6709 : .quickTimeUserDataLocationISO6709
        place.value = "+52.5000+013.4000/" as NSString
        let title = AVMutableMetadataItem()
        title.identifier = .commonIdentifierTitle
        title.value = "Chair" as NSString
        session.metadata = [place, title]
        try await session.export(to: url, as: type)
        try #require(await TakenPlace.look(in: url) == .said, "the sample says none")

        let copy = dir.file("copy.\(ext)")
        #expect(await TakenPlace.remove(from: url, to: copy))
        #expect(await TakenPlace.look(in: copy) == .notSaid)
        #expect(try Data(contentsOf: copy).range(of: Data("+52.5".utf8)) == nil)
    }

    /// What cannot be read is never said to be clean: a kind that is known to write it elsewhere, and a
    /// file that nothing here opens.
    @Test func whatCannotBeReadIsSaidToBeSo() async throws {
        let video = try await Fixtures.video(to: dir.file("a.mov"), fileType: .mov)
        let other = dir.file("a.mts")
        try FileManager.default.copyItem(at: video, to: other)
        #expect(await TakenPlace.look(in: other) == .unread)
        let url = dir.file("a.jpg")
        try Data("words".utf8).write(to: url)
        #expect(await TakenPlace.look(in: url) == .unread)
        #expect(await !TakenPlace.remove(from: url, to: dir.file("b.jpg")))
    }
}
