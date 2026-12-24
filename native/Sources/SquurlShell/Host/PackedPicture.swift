import Compression
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// A picture in one of WebKit's pages, packed as a JPEG in the colors it has. Not one that is small
/// or gains little by it, as a drawing of few colors does: that stays without loss.
struct PackedPicture {
    let jpeg: Data

    /// Bytes under which a picture stays as it is.
    private static let least = 24_000
    private static let quality = 0.8

    init?(_ entries: PDFValue, _ stream: Data, in printed: PrintedPDF) throws {
        guard stream.count >= Self.least, entries["Filter"] == .plain("/FlateDecode"),
            entries["BitsPerComponent"] == .plain("8"), entries["ImageMask"] == nil,
            entries["Decode"] == nil, entries["DecodeParms"] == nil, entries["Mask"] == nil,
            let width = entries["Width"]?.number, let height = entries["Height"]?.number,
            (1...20_000).contains(width), (1...20_000).contains(height),
            let space = entries["ColorSpace"], try Self.isRGB(space, in: printed),
            var pixels = Self.unpacked(stream, count: width * height * 3)
        else { return nil }
        if case .reference(let mask)? = entries["SMask"] {
            let (mask, stream) = try printed.object(mask)
            guard mask["Width"] == entries["Width"], mask["Height"] == entries["Height"],
                mask["Matte"] == nil, mask["BitsPerComponent"] == .plain("8"),
                mask["Filter"] == .plain("/FlateDecode"), let stream,
                let clear = Self.unpacked(stream, count: width * height)
            else { return nil }
            Self.spread(&pixels, where: clear, width: width)
        }
        guard let packed = Self.jpeg(pixels, width: width, height: height),
            packed.count < stream.count * 3 / 4
        else { return nil }
        jpeg = packed
    }

    private static func isRGB(_ space: PDFValue, in printed: PrintedPDF) throws -> Bool {
        var space = space
        if case .reference(let number) = space { space = try printed.object(number).value }
        if space == .plain("/DeviceRGB") { return true }
        guard case .array(let parts) = space, parts.count == 2, parts[0] == .plain("/ICCBased"),
            case .reference(let number) = parts[1]
        else { return false }
        return try printed.object(number).value["N"] == .plain("3")
    }

    /// Exactly `count` bytes, or nil.
    private static func unpacked(_ stream: Data, count: Int) -> [UInt8]? {
        // Past the two bytes that say how it was packed, which macOS does not take.
        let packed = stream.dropFirst(2)
        guard !packed.isEmpty else { return nil }
        var isWhole = false
        let bytes = [UInt8](unsafeUninitializedCapacity: count + 1) { room, filled in
            filled = packed.withUnsafeBytes {
                compression_decode_buffer(
                    room.baseAddress!, count + 1, $0.bindMemory(to: UInt8.self).baseAddress!,
                    $0.count, nil, COMPRESSION_ZLIB)
            }
            isWhole = filled == count
        }
        return isWhole ? bytes : nil
    }

    /// Gives what is wholly clear the color beside it. A JPEG rounds in squares, and the black that
    /// stands there would show as a dark rim around what is not clear.
    private static func spread(_ pixels: inout [UInt8], where clear: [UInt8], width: Int) {
        var above: Int?
        for row in stride(from: 0, to: clear.count, by: width) {
            guard let first = (row..<row + width).first(where: { clear[$0] > 0 }) else {
                guard let above else { continue }
                for i in 0..<width * 3 { pixels[row * 3 + i] = pixels[above * 3 + i] }
                continue
            }
            var last = first
            for at in row..<row + width {
                if clear[at] > 0 {
                    last = at
                } else {
                    for i in 0..<3 { pixels[at * 3 + i] = pixels[last * 3 + i] }
                }
            }
            above = row
        }
    }

    private static func jpeg(_ pixels: [UInt8], width: Int, height: Int) -> Data? {
        let data = NSMutableData()
        // Its numbers are kept: which colors they are is said beside it, by its entry in the file.
        guard let provider = CGDataProvider(data: Data(pixels) as CFData),
            let image = CGImage(
                width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 24,
                bytesPerRow: width * 3, space: CGColorSpaceCreateDeviceRGB(),
                bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.none.rawValue),
                provider: provider, decode: nil, shouldInterpolate: true, intent: .defaultIntent),
            let out = CGImageDestinationCreateWithData(
                data, UTType.jpeg.identifier as CFString, 1, nil)
        else { return nil }
        CGImageDestinationAddImage(
            out, image, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
        return CGImageDestinationFinalize(out) ? data as Data : nil
    }
}
