import Foundation
import ImageIO
import Testing
import UniformTypeIdentifiers

@testable import SquurlIngest

/// A page from a scanner and a panorama are large, and are read a row at a time: the ceiling for what
/// has to be held at once is not for them.
@Suite struct LargeScanTests {
    let scratch = try! Scratch()

    private static func le16(_ value: Int) -> [UInt8] {
        withUnsafeBytes(of: UInt16(value).littleEndian, Array.init)
    }
    private static func le32(_ value: Int) -> [UInt8] {
        withUnsafeBytes(of: UInt32(value).littleEndian, Array.init)
    }

    /// One entry of a TIFF directory: a 16-bit value (3) or a 32-bit one (4).
    private static func entry(_ tag: Int, _ type: Int, _ value: Int) -> [UInt8] {
        le16(tag) + le16(type) + le32(1) + (type == 3 ? le16(value) + [0, 0] : le32(value))
    }

    /// A white page in gray, packed, all of its rows in one strip, as many scanners write it.
    private static func page(width: Int, height: Int) -> Data {
        var row: [UInt8] = []
        var left = width
        while left > 1 {
            let run = min(left, 128)
            row += [UInt8(truncatingIfNeeded: 257 - run), 0xFF]
            left -= run
        }
        if left == 1 { row += [0, 0xFF] }
        let strip = Data(Array(repeating: row, count: height).joined())
        let entries = [
            entry(256, 4, width), entry(257, 4, height), entry(258, 3, 8), entry(259, 3, 32773),
            entry(262, 3, 1), entry(273, 4, 8), entry(277, 3, 1), entry(278, 4, height),
            entry(279, 4, strip.count),
        ]
        let padding = [UInt8](repeating: 0, count: strip.count % 2)
        return Data(Array("II*\0".utf8) + le32(8 + strip.count + padding.count)) + strip
            + Data(padding + le16(entries.count) + entries.joined() + le32(0))
    }

    /// A4 at 1200 dots an inch.
    @Test func aScannedPageInOneStripIsRead() async throws {
        let url = scratch.file("page.tiff")
        try Self.page(width: 9921, height: 14_031).write(to: url)
        let source = try #require(CGImageSourceCreateWithURL(url as CFURL, nil))
        let properties = try #require(
            CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any])
        #expect(properties[kCGImagePropertyPixelHeight] as? Int == 14_031)
        #expect(throws: Never.self, "\(properties)") {
            try MediaProbe.checkPixelBudget(
                type: "public.tiff", width: 9921, height: 14_031, properties: properties)
        }
    }

    /// What a program wrote into the notes of a JPEG about the file it was made from says nothing of
    /// the JPEG.
    @Test func aJPEGMadeFromATileOfAnotherFileIsRead() throws {
        let small = scratch.file("small.jpg")
        let context = try #require(
            CGContext(
                data: nil, width: 16, height: 16, bitsPerComponent: 8, bytesPerRow: 0,
                space: CGColorSpaceCreateDeviceRGB(),
                bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue))
        let image = try #require(context.makeImage())
        let made = try #require(
            CGImageDestinationCreateWithURL(
                small as CFURL, UTType.jpeg.identifier as CFString, 1, nil))
        CGImageDestinationAddImage(made, image, nil)
        #expect(CGImageDestinationFinalize(made))

        let entries = [Self.entry(322, 4, 12_000), Self.entry(323, 4, 9000)]
        let notes =
            Array("Exif\0\0II*\0".utf8) + Self.le32(8) + Self.le16(entries.count)
            + entries.joined() + Self.le32(0)
        let length = notes.count + 2
        let bytes = try Data(contentsOf: small)
        let noted =
            bytes.prefix(2) + Data([0xFF, 0xE1, UInt8(length >> 8), UInt8(length & 0xFF)] + notes)
            + bytes.dropFirst(2)
        let source = try #require(CGImageSourceCreateWithData(noted as CFData, nil))
        let properties = try #require(
            CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any])
        let tiles = properties[kCGImagePropertyTIFFDictionary] as? [CFString: Any]
        #expect(tiles?[kCGImagePropertyTIFFTileWidth] as? Int == 12_000)
        // A PNG keeps the same notes. What it says of its rows is said by its own header alone.
        var ofPNG = properties
        ofPNG[kCGImagePropertyPNGDictionary] = [kCGImagePropertyPNGInterlaceType: 0]
        for (type, properties) in [("public.jpeg", properties), ("public.png", ofPNG)] {
            #expect(throws: Never.self, "\(properties)") {
                try MediaProbe.checkPixelBudget(
                    type: type, width: 12_000, height: 9000, properties: properties)
            }
        }
    }
}
