import CoreGraphics
import CoreText
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// Pictures made in the test, never downloaded or copied: vertical bands of flat colour (each
/// a share of the width) and, optionally, black words drawn on the first band.
enum Pictures {
    /// How a collection saved as a file begins, as `CollectionFile` knows one without its ending.
    static let collectionFile =
        Data([0x50, 0x4B, 3, 4]) + Data(count: 22) + Data([11, 0, 0, 0])
        + Data("squurl.json{}".utf8)

    static func png(
        width: Int = 600, height: Int = 400,
        bands: [(rgb: UInt32, share: Double)] = [(0xFFFFFF, 1)], words: [String] = [],
        fontSize: CGFloat = 44
    ) -> Data {
        let space = CGColorSpace(name: CGColorSpace.sRGB)!
        let context = CGContext(
            data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
            space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        func color(_ rgb: UInt32) -> CGColor {
            CGColor(
                colorSpace: space,
                components: [
                    CGFloat((rgb >> 16) & 0xFF) / 255, CGFloat((rgb >> 8) & 0xFF) / 255,
                    CGFloat(rgb & 0xFF) / 255, 1,
                ])!
        }
        var x = 0.0
        for (index, band) in bands.enumerated() {
            let w = index == bands.count - 1 ? Double(width) - x : Double(width) * band.share
            context.setFillColor(color(band.rgb))
            context.fill(CGRect(x: x, y: 0, width: w, height: Double(height)))
            x += w
        }
        let font = CTFontCreateWithName("Helvetica-Bold" as CFString, fontSize, nil)
        for (index, word) in words.enumerated() {
            let text = NSAttributedString(
                string: word,
                attributes: [
                    NSAttributedString.Key(kCTFontAttributeName as String): font,
                    NSAttributedString.Key(kCTForegroundColorAttributeName as String): color(0),
                ])
            let line = CTLineCreateWithAttributedString(text)
            context.textPosition = CGPoint(
                x: 16, y: Double(height) - Double(index + 1) * Double(fontSize) * 1.6)
            CTLineDraw(line, context)
        }
        let image = context.makeImage()!
        let data = NSMutableData()
        let destination = CGImageDestinationCreateWithData(
            data, UTType.png.identifier as CFString, 1, nil)!
        CGImageDestinationAddImage(destination, image, nil)
        CGImageDestinationFinalize(destination)
        return data as Data
    }
}
