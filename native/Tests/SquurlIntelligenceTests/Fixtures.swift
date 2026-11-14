import CoreGraphics
import CoreText
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// Images made in code, so no image file with a licence question enters the repository.
enum Fixtures {
    static let sRGB = CGColorSpace(name: CGColorSpace.sRGB)!

    static func canvas(_ width: Int, _ height: Int, _ draw: (CGContext) -> Void) -> CGImage {
        let context = CGContext(
            data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
            space: sRGB, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        draw(context)
        return context.makeImage()!
    }

    /// Lines of text drawn top to bottom, black on white. Each entry is (text, font name).
    static func text(
        _ lines: [(String, String)], width: Int = 1200, size: CGFloat = 56, x: CGFloat = 60
    ) -> CGImage {
        let lineHeight = size * 1.8
        let height = Int(lineHeight * CGFloat(lines.count) + size * 2)
        return canvas(width, height) { context in
            context.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
            context.fill(CGRect(x: 0, y: 0, width: width, height: height))
            for (index, (string, font)) in lines.enumerated() {
                draw(
                    string, font: font, size: size, in: context,
                    at: CGPoint(x: x, y: CGFloat(height) - size * 1.6 - lineHeight * CGFloat(index))
                )
            }
        }
    }

    static func draw(
        _ string: String, font: String, size: CGFloat, in context: CGContext, at point: CGPoint
    ) {
        let ctFont = CTFontCreateWithName(font as CFString, size, nil)
        let attributes: [NSAttributedString.Key: Any] = [
            NSAttributedString.Key(kCTFontAttributeName as String): ctFont,
            NSAttributedString.Key(kCTForegroundColorAttributeName as String): CGColor(
                red: 0, green: 0, blue: 0, alpha: 1),
        ]
        let line = CTLineCreateWithAttributedString(
            NSAttributedString(string: string, attributes: attributes))
        context.textPosition = point
        CTLineDraw(line, context)
    }

    static func gradient(
        _ from: (CGFloat, CGFloat, CGFloat), _ to: (CGFloat, CGFloat, CGFloat), size: Int = 640
    ) -> CGImage {
        canvas(size, size) { context in
            let gradient = CGGradient(
                colorsSpace: sRGB,
                colors: [
                    CGColor(red: from.0, green: from.1, blue: from.2, alpha: 1),
                    CGColor(red: to.0, green: to.1, blue: to.2, alpha: 1),
                ] as CFArray, locations: [0, 1])!
            context.drawLinearGradient(
                gradient, start: .zero, end: CGPoint(x: size, y: size), options: [])
        }
    }

    /// A grid of dots on a coloured ground.
    static func dots(size: Int = 640, spacing: CGFloat = 40) -> CGImage {
        canvas(size, size) { context in
            context.setFillColor(CGColor(red: 0.95, green: 0.85, blue: 0.2, alpha: 1))
            context.fill(CGRect(x: 0, y: 0, width: size, height: size))
            context.setFillColor(CGColor(red: 0.1, green: 0.1, blue: 0.4, alpha: 1))
            var y: CGFloat = spacing / 2
            while y < CGFloat(size) {
                var x: CGFloat = spacing / 2
                while x < CGFloat(size) {
                    context.fillEllipse(in: CGRect(x: x - 10, y: y - 10, width: 20, height: 20))
                    x += spacing
                }
                y += spacing
            }
        }
    }

    /// Concentric rings, a checkerboard and a diagonal band: something busy and particular.
    static func shapes(size: Int = 640) -> CGImage {
        canvas(size, size) { context in
            let cell = size / 8
            for row in 0..<8 {
                for column in 0..<8 {
                    let dark = (row + column) % 2 == 0
                    context.setFillColor(
                        dark
                            ? CGColor(red: 0.1, green: 0.5, blue: 0.3, alpha: 1)
                            : CGColor(red: 0.9, green: 0.9, blue: 0.85, alpha: 1))
                    context.fill(CGRect(x: column * cell, y: row * cell, width: cell, height: cell))
                }
            }
            context.setStrokeColor(CGColor(red: 0.8, green: 0.1, blue: 0.1, alpha: 1))
            context.setLineWidth(14)
            for radius in stride(from: 40, to: size / 2, by: 50) {
                context.strokeEllipse(
                    in: CGRect(
                        x: size / 2 - radius, y: size / 2 - radius, width: radius * 2,
                        height: radius * 2))
            }
        }
    }

    /// Scales an image and round-trips it through JPEG at the given quality.
    static func resizedAndRecompressed(_ image: CGImage, scale: Double, quality: Double) -> CGImage
    {
        let width = Int(Double(image.width) * scale)
        let height = Int(Double(image.height) * scale)
        let scaled = canvas(width, height) { context in
            context.interpolationQuality = .high
            context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        }
        let data = NSMutableData()
        let destination = CGImageDestinationCreateWithData(
            data, UTType.jpeg.identifier as CFString, 1, nil)!
        CGImageDestinationAddImage(
            destination, scaled,
            [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
        precondition(CGImageDestinationFinalize(destination))
        let source = CGImageSourceCreateWithData(data, nil)!
        return CGImageSourceCreateImageAtIndex(source, 0, nil)!
    }

    static func writePNG(_ image: CGImage, to url: URL) {
        let destination = CGImageDestinationCreateWithURL(
            url as CFURL, UTType.png.identifier as CFString, 1, nil)!
        CGImageDestinationAddImage(destination, image, nil)
        precondition(CGImageDestinationFinalize(destination))
    }
}

/// A seeded generator so random tests repeat exactly.
struct SplitMix64: RandomNumberGenerator {
    var state: UInt64
    init(seed: UInt64) { state = seed }
    mutating func next() -> UInt64 {
        state &+= 0x9E37_79B9_7F4A_7C15
        var z = state
        z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
        z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
        return z ^ (z >> 31)
    }
}
