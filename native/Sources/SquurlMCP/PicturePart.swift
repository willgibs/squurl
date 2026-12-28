import CoreGraphics
import Foundation

/// A part of a picture as an agent looks at it, before it points there or after: what lies in its
/// frame, and some of what lies around, paler, so that it sees what the frame leaves out. It is cut
/// from the preview Squurl made (`PreviewJPEG`), never from a saved file.
struct PicturePart: Sendable, Hashable {
    /// Fractions of the picture's width and height, from its top left corner.
    var frame: CGRect
    /// Only what is in the frame, with nothing around it: the part of a picture that a board shows.
    var isAlone = false

    /// The part of its picture that a place on a board shows, in the contract's `BoardCrop`.
    init(crop: JSON) {
        func side(_ key: String) -> Double { crop[key]?.number ?? 0 }
        frame = CGRect(x: side("x"), y: side("y"), width: side("w"), height: side("h"))
        isAlone = true
    }

    /// From a place that `issues` has nothing against.
    init(_ place: JSON) {
        func side(_ key: String) -> Double { place[key]?.number ?? 0 }
        frame = CGRect(x: side("x"), y: side("y"), width: side("width"), height: side("height"))
    }

    /// What an image of a part holds.
    struct Shown: Sendable, Hashable {
        /// In millionths of the picture's width and height, as a place counts them.
        var (x, y, width, height): (Int, Int, Int, Int)
        /// How many pixels the preview has there.
        var (pixelsWide, pixelsHigh): (Int, Int)

        init(_ region: CGRect, of image: CGImage) {
            func parts(_ from: Double, _ to: Double, of whole: Int) -> (Int, Int) {
                let start = Int((from / Double(whole) * 1_000_000).rounded())
                return (start, Int((to / Double(whole) * 1_000_000).rounded()) - start)
            }
            (x, width) = parts(region.minX, region.maxX, of: image.width)
            (y, height) = parts(region.minY, region.maxY, of: image.height)
            (pixelsWide, pixelsHigh) = (Int(region.width), Int(region.height))
        }

        /// In the form of a place, so that an agent can correct its own by it.
        var place: JSON {
            func fraction(_ millionths: Int) -> JSON { .double(Double(millionths) / 1_000_000) }
            return [
                "x": fraction(x), "y": fraction(y), "width": fraction(width),
                "height": fraction(height),
            ]
        }
    }

    /// A small part is made this long, but never larger than so many times: nothing is gained by it.
    static let longEdge = 768.0
    static let enlargedMost = 4.0
    /// What is shown around the frame on each side, as a part of its longer side, and at least so many
    /// pixels.
    static let around = 0.25
    static let aroundLeast = 8.0

    /// This part of a picture, whose first row is its top.
    func drawn(from picture: CGImage) -> (image: CGImage, shown: Shown)? {
        let whole = CGRect(x: 0, y: 0, width: picture.width, height: picture.height)
        let framed = CGRect(
            x: frame.minX * whole.width, y: frame.minY * whole.height,
            width: frame.width * whole.width, height: frame.height * whole.height)
        let margin =
            isAlone
            ? 0 : max(Self.aroundLeast, max(framed.width, framed.height) * Self.around)
        let region = framed.insetBy(dx: -margin, dy: -margin).integral.intersection(whole)
        guard region.width >= 1, region.height >= 1, let cut = picture.cropping(to: region) else {
            return nil
        }
        let scale = min(
            Self.enlargedMost, max(1, Self.longEdge / max(region.width, region.height)))
        let size = CGSize(
            width: (region.width * scale).rounded(), height: (region.height * scale).rounded())
        guard let srgb = CGColorSpace(name: CGColorSpace.sRGB),
            let context = CGContext(
                data: nil, width: Int(size.width), height: Int(size.height), bitsPerComponent: 8,
                bytesPerRow: 0, space: srgb, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
        else { return nil }
        let all = CGRect(origin: .zero, size: size)
        context.interpolationQuality = .high
        context.draw(cut, in: all)
        if isAlone { return context.makeImage().map { ($0, Shown(region, of: picture)) } }
        // The context counts from the bottom.
        let inside = CGRect(
            x: (framed.minX - region.minX) * scale, y: (region.maxY - framed.maxY) * scale,
            width: framed.width * scale, height: framed.height * scale)
        context.setFillColor(CGColor(srgbRed: 1, green: 1, blue: 1, alpha: 0.6))
        context.addRect(all)
        context.addRect(inside)
        context.fillPath(using: .evenOdd)
        // A dark line and a light one, just outside: one of them is seen on any picture.
        for (away, gray) in [(1.0, 0.0), (3.0, 1.0)] {
            context.setStrokeColor(CGColor(srgbRed: gray, green: gray, blue: gray, alpha: 1))
            context.stroke(inside.insetBy(dx: -away, dy: -away), width: 2)
        }
        return context.makeImage().map { ($0, Shown(region, of: picture)) }
    }

    // MARK: Places an agent gives

    /// What is wrong with a frame whose sides the schema has taken: whether it stays in the picture,
    /// counted as the core counts it.
    static func issues(_ place: JSON, at path: String) -> [ValidationIssue] {
        func rounded(_ key: String) -> Double {
            ((place[key]?.number ?? 0) * 1_000_000 + 0.5).rounded(.down)
        }
        return [("x", "width", "left"), ("y", "height", "top")].compactMap { start, long, edge in
            let over = rounded(start) + rounded(long) - 1_000_000
            guard over > 1 || rounded(long) - max(0, over) < 1 else { return nil }
            return ValidationIssue(
                path: "\(path).\(long)",
                message:
                    "\(start) and \(long) together are more than 1, past the picture; \(start) is the frame’s \(edge) edge, not its middle, and \(long) is its size, not its other edge"
            )
        }
    }
}
