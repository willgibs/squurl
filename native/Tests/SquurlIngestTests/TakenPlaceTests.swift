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

    @Test(arguments: [UTType.jpeg, .heic]) func itIsTakenOutAndNothingElse(_ type: UTType)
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
        // Nor does it lie in the file where no reader is sent any more: the town, and the table's mark.
        let bytes = try Data(contentsOf: copy)
        for left in [Data("Ulm".utf8), Data([0x88, 0x25, 0, 4]), Data([0x25, 0x88, 4, 0])] {
            #expect(bytes.range(of: left) == nil)
        }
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

    // MARK: Where ImageIO does not look

    private static func xmp(_ description: String) -> String {
        """
        <x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF \
        xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" \
        \(description)/></rdf:RDF></x:xmpmeta>
        """
    }
    private static let place = xmp(
        #"xmlns:exif="http://ns.adobe.com/exif/1.0/" exif:GPSLatitude="52,30.0N""#)

    /// `body` as a segment of a JPEG.
    private static func segment(_ mark: UInt8, _ body: Data) -> Data {
        let length = body.count + 2
        return Data([0xFF, mark, UInt8(length >> 8), UInt8(length & 0xFF)]) + body
    }

    /// A JPEG with more segments, at its beginning or behind the picture.
    private func jpeg(_ name: String, _ segments: Data, behind: Data = Data()) throws -> URL {
        let plain = try Data(contentsOf: picture("plain-\(name)", .jpeg))
        let url = dir.file(name)
        try (plain.prefix(2) + segments + plain.dropFirst(2) + behind).write(to: url)
        return url
    }

    /// EXIF as it stands in a file: with a place, and with a table that says only a date.
    private func exif(_ properties: [CFString: Any]) throws -> Data {
        let url = try picture("exif.jpg", .jpeg, [kCGImagePropertyGPSDictionary: properties])
        let data = try Data(contentsOf: url)
        let start = try #require(data.range(of: Data("Exif\0\0".utf8))).lowerBound
        return data[start..<(start - 2 + (Int(data[start - 2]) << 8 | Int(data[start - 1])))]
    }

    /// Some editors leave descriptions behind that ImageIO passes over: a second EXIF, and XMP that no
    /// first one names.
    @Test func whatNobodyReadsIsFoundAndTakenOut() async throws {
        let first = Self.segment(
            0xE1, Data("Exif\0\0MM\0*".utf8) + Data([0, 0, 0, 8, 0, 0, 0, 0, 0, 0]))
        let longer = Data("http://ns.adobe.com/xmp/extension/\0".utf8) + Data(count: 40)
        let hidden = [
            try jpeg("second.jpg", first + Self.segment(0xE1, exif(Self.gps))),
            try jpeg("extended.jpg", Self.segment(0xE1, longer + Data(Self.place.utf8))),
            // Longer than one segment, so that it goes on in the next.
            try jpeg("cut.jpg", Self.segment(0xE1, longer + Data(Self.place.utf8).prefix(202))),
        ]
        for url in hidden {
            #expect(await TakenPlace.look(in: url) == .said, "\(url.lastPathComponent)")
            let copy = dir.file("copy-\(url.lastPathComponent)")
            #expect(await TakenPlace.remove(from: url, to: copy), "\(url.lastPathComponent)")
            #expect(try Data(contentsOf: copy).range(of: Data("GPSLatitude".utf8)) == nil)
        }
        // Behind the picture macOS leaves what is there, so it stays with its owner.
        let behind = try jpeg("behind.jpg", Data(), behind: exif(Self.gps))
        #expect(await TakenPlace.look(in: behind) == .said)
        #expect(await !TakenPlace.remove(from: behind, to: dir.file("copy-behind.jpg")))
    }

    @Test func aGIFSaysItInItsOwnWay() async throws {
        let plain = try picture("plain.gif", .gif)
        #expect(await TakenPlace.look(in: plain) == .notSaid)
        var data = try Data(contentsOf: plain)
        let end = try #require(data.lastIndex(of: 0x3B))
        // XMP lies there as it is, and 258 bytes that end it for whoever passes over it.
        data.insert(
            contentsOf: Data([0x21, 0xFF, 0x0B]) + Data("XMP DataXMP\(Self.place)".utf8) + Data([1])
                + Data((0...255).reversed()) + Data([0]), at: end)
        let url = dir.file("place.gif")
        try data.write(to: url)
        #expect(await TakenPlace.look(in: url) == .said)
    }

    /// Who writes about it has not said where they were.
    @Test func theWordAloneSaysNoPlace() async throws {
        let words = Self.xmp(
            #"xmlns:dc="http://purl.org/dc/elements/1.1/" dc:source="GPSLatitude""#)
        let named = [
            try jpeg("comment.jpg", Self.segment(0xFE, Data("GPSLatitude, GPSLongitude".utf8))),
            try jpeg(
                "source.jpg",
                Self.segment(0xE1, Data("http://ns.adobe.com/xap/1.0/\0\(words)".utf8))),
            // A camera that knows no place writes the table all the same.
            try jpeg(
                "date.jpg",
                Self.segment(0xE1, exif([kCGImagePropertyGPSDateStamp: "2024:01:01"]))),
        ]
        for url in named {
            #expect(await TakenPlace.look(in: url) == .notSaid, "\(url.lastPathComponent)")
        }
    }

    /// What somebody damaged on purpose is looked at without falling over it.
    @Test func damagedDescriptionsAreNoHarm() async throws {
        let table = Data("Exif\0\0".utf8)
        // As a camera of Intel's order begins: its first table is 8 bytes on.
        let first: [UInt8] = [0x49, 0x49, 42, 0, 8, 0, 0, 0]
        let places: [UInt8] = [0x25, 0x88, 4, 0, 1, 0, 0, 0]
        let exif: [[UInt8]] = [
            [], [0x49, 0x49], [0x4D, 0x4D, 0, 42, 0xFF, 0xFF, 0xFF, 0xFF], first + [0xFF, 0xFF],
            // The table of places is this one, or begins past the end.
            first + [1, 0] + places + [8, 0, 0, 0],
            first + [1, 0] + places + [0xFF, 0xFF, 0xFF, 0xFF],
        ]
        let odd =
            exif.map { table + $0 }
            + ["<rdf:RDF", "<rdf:RDF></rdf:RDF>"].map { Data($0.utf8) }
        for (at, bytes) in odd.enumerated() {
            let url = try jpeg("odd-\(at).jpg", Data(), behind: bytes)
            #expect(await TakenPlace.look(in: url) == .notSaid, "\(at)")
        }
        // Nobody looks at that many, and nobody says that they are clean.
        let blocks = (0..<40).reduce(into: Data()) { data, _ in data += table }
        let many = try jpeg("many.jpg", Data(), behind: blocks)
        #expect(await TakenPlace.look(in: many) == .said)
    }

    /// macOS writes a TIFF anew behind what was there, coordinates and all.
    @Test func aTIFFStaysWithItsOwner() async throws {
        let url = try picture("a.tif", .tiff, [kCGImagePropertyGPSDictionary: Self.gps])
        #expect(await TakenPlace.look(in: url) == .said)
        #expect(await !TakenPlace.remove(from: url, to: dir.file("copy.tif")))
        #expect(!TakenPlace.canBeRemoved(from: "tif") && !TakenPlace.canBeRemoved(from: "TIFF"))
        // Whatever it is called.
        let named = dir.file("b.jpg")
        try FileManager.default.copyItem(at: url, to: named)
        #expect(await !TakenPlace.remove(from: named, to: dir.file("copy.jpg")))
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
