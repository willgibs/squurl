import CoreGraphics
import Foundation

/// The tile behind a picture whose own ground is clear, a logo above all: neutral, and the same wherever
/// the picture is shown, in Light and in Dark. It is chosen from the picture alone, so that its outline
/// is seen: light, dark where light would swallow it, and gray for the few that are partly white and
/// partly black. A logo is nothing but its outline. A broad thing, such as a window with its shadow or
/// a vase cut out of a photograph, is seen by what is on it too, so little of an outline is enough.
/// The one rule for it, for whatever draws a picture.
public enum ClearGround: String, Sendable, CaseIterable {
    /// In the order they are tried.
    case light, dark, gray

    /// `0xRRGGBB`. Light and dark are not white and black: what is lost on one leaves a trace.
    public var rgb: UInt32 {
        switch self {
        case .light: 0xF0_F0_EE
        case .dark: 0x2C_2C_2E
        case .gray: 0x80_80_80
        }
    }

    public var color: CGColor {
        let (r, g, b) = parts
        return CGColor(srgbRed: r, green: g, blue: b, alpha: 1)
    }

    /// The tile this picture stands on. Nil where it covers its place: opaque, or clear only in round
    /// corners or along a hair at its edges, as photographs and windows are.
    public static func behind(_ image: CGImage) -> ClearGround? {
        switch image.alphaInfo {
        case .none, .noneSkipFirst, .noneSkipLast: return nil
        default: break
        }
        guard let sample = Sample(image), sample.clearShare >= clearLeast else { return nil }
        let (contrast, lostMost) = sample.isBroad ? broad : thin
        let tiles = allCases.map { ($0, $0.parts) }
        var (outline, lost) = (0.0, [Double](repeating: 0, count: tiles.count))
        sample.eachEdge { one, other in
            let step = abs(one.a - other.a)
            guard step >= stepLeast else { return }
            outline += step
            for (index, (_, tile)) in tiles.enumerated() {
                let (above, below) = one.a > other.a ? (one, other) : (other, one)
                if above.contrast(beside: below, on: tile) < contrast { lost[index] += step }
            }
        }
        let least = lost.min() ?? 0
        // The first that shows most of the outline, or as much of it as any does.
        return zip(allCases, lost).first { $1 <= max(outline * lostMost, least) }?.0
    }

    /// The part of the picture that has to be clear, its corners and its edges left out.
    static let clearLeast = 0.01
    /// Between two neighbors, how much more one has to cover than the other to be an edge: little, for
    /// a soft shadow is all small steps.
    static let stepLeast = 0.03
    /// The contrast an edge needs to be seen (1 is none, 21 black on white), and the part of the
    /// outline that may be lost on a tile.
    static let thin = (contrast: 1.6, lostMost: 0.3)
    /// The same for a broad shape. White alone on the light tile has 1.14: with the least of a shadow
    /// round it a white window has more, and one without any goes on dark.
    static let broad = (contrast: 1.15, lostMost: 0.7)

    fileprivate typealias RGB = (r: Double, g: Double, b: Double)

    fileprivate var parts: RGB {
        (Double(rgb >> 16) / 255, Double(rgb >> 8 & 255) / 255, Double(rgb & 255) / 255)
    }

    /// Premultiplied.
    fileprivate struct Pixel {
        var (r, g, b, a): (Double, Double, Double, Double)

        /// The contrast of the edge between this pixel and one that covers less, on a tile. An edge made
        /// soft by scaling counts as the full one it was.
        func contrast(beside other: Pixel, on tile: RGB) -> Double {
            let step = a - other.a
            func ends(_ mine: Double, _ its: Double, _ tile: Double) -> (Double, Double) {
                let base = its + (1 - other.a) * tile
                let top = base + (mine + (1 - a) * tile - base) / step
                return (base, min(1, max(0, top)))
            }
            let (red, green, blue) = (
                ends(r, other.r, tile.r), ends(g, other.g, tile.g), ends(b, other.b, tile.b)
            )
            let one = ClearGround.luminance((red.0, green.0, blue.0)) + 0.05
            let two = ClearGround.luminance((red.1, green.1, blue.1)) + 0.05
            return max(one, two) / min(one, two)
        }
    }

    /// Relative luminance, 0 to 1.
    fileprivate static func luminance(_ c: RGB) -> Double {
        0.2126 * linear(c.r) + 0.7152 * linear(c.g) + 0.0722 * linear(c.b)
    }

    private static let steps: [Double] = (0...1023).map { step in
        let v = Double(step) / 1023
        return v <= 0.04045 ? v / 12.92 : pow((v + 0.055) / 1.055, 2.4)
    }

    private static func linear(_ v: Double) -> Double {
        steps[Int((min(1, max(0, v)) * 1023).rounded())]
    }

    /// The picture made small enough to be looked at in no time.
    private struct Sample {
        static let edge = 96.0
        /// A long banner keeps this much of its height, up to so long.
        static let (least, most) = (16.0, 1536.0)
        let width: Int
        let height: Int
        private var bytes: [UInt8]

        init?(_ image: CGImage) {
            let long = Double(max(image.width, image.height))
            let short = Double(max(1, min(image.width, image.height)))
            let scale = min(1, max(Self.edge / long, min(Self.least / short, Self.most / long)))
            let width = max(1, Int((Double(image.width) * scale).rounded()))
            let height = max(1, Int((Double(image.height) * scale).rounded()))
            (self.width, self.height) = (width, height)
            bytes = [UInt8](repeating: 0, count: width * height * 4)
            guard let srgb = CGColorSpace(name: CGColorSpace.sRGB) else { return nil }
            let drawn = bytes.withUnsafeMutableBytes { raw -> Bool in
                guard
                    let context = CGContext(
                        data: raw.baseAddress, width: width, height: height, bitsPerComponent: 8,
                        bytesPerRow: width * 4, space: srgb,
                        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
                else { return false }
                context.interpolationQuality = .high
                context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
                return true
            }
            guard drawn else { return nil }
        }

        private func pixel(_ x: Int, _ y: Int) -> Pixel {
            let at = (y * width + x) * 4
            func part(_ offset: Int) -> Double { Double(bytes[at + offset]) / 255 }
            return Pixel(r: part(0), g: part(1), b: part(2), a: part(3))
        }

        /// How much of the picture is clear, from 0 to 1, but for a hair along its edges and what lies
        /// outside corners as round as an app icon's.
        var clearShare: Double {
            let short = Double(min(width, height))
            let hair = max(1, short * 0.03)
            let radius = short * 0.25
            var clear = 0.0
            for y in 0..<height {
                for x in 0..<width {
                    let left = 1 - Double(bytes[(y * width + x) * 4 + 3]) / 255
                    guard left > 0.05 else { continue }
                    let (px, py) = (Double(x) + 0.5, Double(y) + 0.5)
                    // From the nearest edges.
                    let (dx, dy) = (min(px, Double(width) - px), min(py, Double(height) - py))
                    guard min(dx, dy) > hair else { continue }
                    if dx < radius, dy < radius {
                        let (cx, cy) = (radius - dx, radius - dy)
                        if (cx * cx + cy * cy).squareRoot() > radius - 1 { continue }
                    }
                    clear += left
                }
            }
            return clear / Double(width * height)
        }

        /// Whether most of what covers lies well inside its shape, at least a twentieth of the picture
        /// from where that ends. Of a word or a mark hardly anything does.
        var isBroad: Bool {
            let deep = max(1, Int(min(Self.edge, Double(max(width, height))) * 0.045))
            func covers(_ x: Int, _ y: Int) -> Bool {
                x >= 0 && y >= 0 && x < width && y < height && bytes[(y * width + x) * 4 + 3] >= 128
            }
            var (all, inside) = (0, 0)
            for y in 0..<height {
                for x in 0..<width where covers(x, y) {
                    all += 1
                    if covers(x - deep, y), covers(x + deep, y), covers(x, y - deep),
                        covers(x, y + deep)
                    {
                        inside += 1
                    }
                }
            }
            return inside * 2 > all
        }

        /// Every two pixels that stand side by side or one above the other.
        func eachEdge(_ look: (Pixel, Pixel) -> Void) {
            for y in 0..<height {
                for x in 0..<width {
                    let here = pixel(x, y)
                    if x + 1 < width { look(here, pixel(x + 1, y)) }
                    if y + 1 < height { look(here, pixel(x, y + 1)) }
                }
            }
        }
    }
}
