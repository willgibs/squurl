import CoreGraphics
import CoreText
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// A white canvas drawn top-down (y grows downwards), written as PNG.
final class Sheet {
    let width: Int, height: Int
    let context: CGContext

    init(width: Int, height: Int) {
        self.width = width
        self.height = height
        context = CGContext(
            data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
            space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        context.interpolationQuality = .high
        fill(CGRect(x: 0, y: 0, width: width, height: height), 0xFFFFFF)
    }

    func flip(_ r: CGRect) -> CGRect { CGRect(x: r.minX, y: CGFloat(height) - r.maxY, width: r.width, height: r.height) }

    static func cg(_ c: Int) -> CGColor {
        CGColor(srgbRed: CGFloat(c >> 16 & 255) / 255, green: CGFloat(c >> 8 & 255) / 255, blue: CGFloat(c & 255) / 255, alpha: 1)
    }

    func fill(_ r: CGRect, _ c: Int) {
        context.setFillColor(Self.cg(c))
        context.fill(flip(r))
    }

    func text(_ s: String, x: CGFloat, y: CGFloat, size: CGFloat = 13, color: Int = 0x222222, bold: Bool = false) {
        let font = CTFontCreateWithName((bold ? "Helvetica-Bold" : "Helvetica") as CFString, size, nil)
        let attributed = NSAttributedString(
            string: s, attributes: [.init(kCTFontAttributeName as String): font, .init(kCTForegroundColorAttributeName as String): Self.cg(color)])
        let line = CTLineCreateWithAttributedString(attributed)
        context.textPosition = CGPoint(x: x, y: CGFloat(height) - y - size)
        CTLineDraw(line, context)
    }

    /// The picture fitted into a square cell on a light ground.
    func picture(_ image: CGImage?, in cell: CGRect) {
        fill(cell, 0xEEEEEE)
        guard let image else { return }
        let scale = min(cell.width / CGFloat(image.width), cell.height / CGFloat(image.height))
        let (w, h) = (CGFloat(image.width) * scale, CGFloat(image.height) * scale)
        context.draw(image, in: flip(CGRect(x: cell.midX - w / 2, y: cell.midY - h / 2, width: w, height: h)))
    }

    func write(_ url: URL) {
        let image = context.makeImage()!
        let dest = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil)!
        CGImageDestinationAddImage(dest, image, nil)
        guard CGImageDestinationFinalize(dest) else { fatalError("cannot write \(url.path)") }
    }
}

/// One block of a contact sheet: the swatch and words at the left, then the first 24
/// results in two lines of 12, each with its matching entry's color and share under it.
struct Block {
    var pick: Int
    var lines: [String]
    var hits: [Hit]

    static let cell: CGFloat = 112, pitch: CGFloat = 116, bar: CGFloat = 14, left: CGFloat = 176
    static let height: CGFloat = 2 * (cell + bar + 6) + 14
    static let width = Int(left + 12 * pitch + 12)

    func draw(on sheet: Sheet, y: CGFloat, images: [CGImage?]) {
        sheet.fill(CGRect(x: 12, y: y, width: 56, height: 56), pick)
        sheet.text(ColorMath.hex(pick), x: 76, y: y + 2, size: 13, bold: true)
        for (i, line) in lines.enumerated() { sheet.text(line, x: 12, y: y + 64 + CGFloat(i) * 17, size: 13) }
        for (i, hit) in hits.prefix(24).enumerated() {
            let x = Self.left + CGFloat(i % 12) * Self.pitch
            let top = y + CGFloat(i / 12) * (Self.cell + Self.bar + 6)
            sheet.picture(images[hit.picture], in: CGRect(x: x, y: top, width: Self.cell, height: Self.cell))
            sheet.fill(CGRect(x: x, y: top + Self.cell + 2, width: 30, height: Self.bar), hit.color)
            sheet.text("\(Int(hit.share.rounded()))  \(String(format: hit.distance < 1 ? "%.3f" : "%.1f", hit.distance))", x: x + 34, y: top + Self.cell + 3, size: 10, color: 0x555555)
        }
    }
}

func writeSheet(_ url: URL, title: String, blocks: [Block], images: [CGImage?]) {
    let sheet = Sheet(width: Block.width, height: Int(40 + CGFloat(blocks.count) * Block.height))
    sheet.text(title, x: 12, y: 12, size: 15, bold: true)
    for (i, block) in blocks.enumerated() {
        let y = 40 + CGFloat(i) * Block.height
        if i > 0 { sheet.fill(CGRect(x: 12, y: y - 8, width: CGFloat(Block.width - 24), height: 1), 0xDDDDDD) }
        block.draw(on: sheet, y: y, images: images)
    }
    sheet.write(url)
}

/// Twelve swatches with their hex and the count of pictures behind each.
func writeSwatches(_ url: URL, title: String, swatches: [(color: Int, pictures: Int)]) {
    let sheet = Sheet(width: 12 * 124 + 24, height: 190)
    sheet.text(title, x: 12, y: 12, size: 15, bold: true)
    for (i, s) in swatches.enumerated() {
        let x = 12 + CGFloat(i) * 124
        sheet.fill(CGRect(x: x, y: 44, width: 112, height: 96), s.color)
        sheet.text(ColorMath.hex(s.color), x: x, y: 146, size: 12, bold: true)
        sheet.text("\(s.pictures) pictures", x: x, y: 164, size: 11, color: 0x555555)
    }
    sheet.write(url)
}
