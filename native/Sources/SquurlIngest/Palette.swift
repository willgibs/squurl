import CoreGraphics
import Foundation
import SquurlModels
import SquurlStore

/// The colour summary of an image.
public struct Appearance: Sendable, Hashable {
    /// `0xRRGGBB`: what stands in the picture's place and behind it. The average colour, as seen from
    /// far away, or for a picture with a clear ground the tile it is seen on (`ClearGround`).
    public var placeholder: UInt32
    /// Up to eight colours, strongest first.
    public var palette: [PaletteColor]
}

/// Placeholder colour and palette from a small downsample, and with them the picture's one vivid
/// color where it covers too little to be among those (`VividSpot`). Deterministic: no randomness,
/// no hash-order dependence, so the same pixels always give the same answer.
public enum AppearanceExtractor {
    static let sampleEdge = 48
    static let maxColors = 8
    /// Clusters closer than this (CIE76 ΔE) are one colour.
    static let mergeDistance = 10.0
    /// Clusters covering less of the image than this are dropped.
    static let minimumWeight = 0.01

    public static func extract(from image: CGImage) -> Appearance {
        var appearance = extract(pixels: samplePixels(image, edge: sampleEdge).pixels)
        // What so small a sample of the picture loses: a thin line, a button, a lamp far away.
        if let spot = vividSpot(in: image) { appearance.palette = spot.into(appearance.palette) }
        if let tile = ClearGround.behind(image) { appearance.placeholder = tile.rgb }
        return appearance
    }

    /// The colors of a part of a picture, in fractions of it from its top left, or of all of it. Nil
    /// for a file that cannot be read.
    public static func palette(ofPreview url: URL, part: CGRect? = nil) -> [PaletteColor]? {
        guard let whole = try? Rendering.thumbnail(of: url, maxPixel: 1536) else { return nil }
        guard let part else { return extract(from: whole).palette }
        let (width, height) = (Double(whole.width), Double(whole.height))
        // A thin part at the far edge rounds past the last pixel: then it is that one.
        let region = CGRect(
            x: min((part.minX * width).rounded(), width - 1),
            y: min((part.minY * height).rounded(), height - 1),
            width: max(1, (part.width * width).rounded()),
            height: max(1, (part.height * height).rounded())
        ).intersection(CGRect(x: 0, y: 0, width: width, height: height))
        guard !region.isEmpty, let cut = whole.cropping(to: region) else { return nil }
        return extract(from: cut).palette
    }

    /// The most vivid color that is really in the picture (`VividSpot`).
    static func vividSpot(in image: CGImage) -> VividSpot? {
        let sample = samplePixels(image, edge: VividSpot.sampleEdge)
        return VividSpot.find(solid(sample.pixels), width: sample.width)
    }

    /// RGBA8 straight-alpha pixels.
    struct Pixel: Hashable {
        var r: UInt8
        var g: UInt8
        var b: UInt8
        var a: UInt8
    }

    /// The picture made as small as `edge` on its long side, row by row, and how long a row is.
    static func samplePixels(_ image: CGImage, edge: Int) -> (pixels: [Pixel], width: Int) {
        let long = max(image.width, image.height)
        let scale = min(1.0, Double(edge) / Double(long))
        let width = max(1, Int((Double(image.width) * scale).rounded()))
        let height = max(1, Int((Double(image.height) * scale).rounded()))
        guard
            let context = Rendering.bitmapContext(
                width: width, height: height, space: Rendering.srgb),
            let data = context.data
        else { return ([], 0) }
        context.interpolationQuality = .high
        context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        let bytesPerRow = context.bytesPerRow
        let base = data.assumingMemoryBound(to: UInt8.self)
        var pixels: [Pixel] = []
        pixels.reserveCapacity(width * height)
        for y in 0..<height {
            for x in 0..<width {
                let p = base + y * bytesPerRow + x * 4
                let alpha = Int(p[3])
                if alpha == 0 {
                    pixels.append(Pixel(r: 0, g: 0, b: 0, a: 0))
                    continue
                }
                // Un-premultiply.
                func straight(_ value: UInt8) -> UInt8 {
                    UInt8(min(255, (Int(value) * 255 + alpha / 2) / alpha))
                }
                pixels.append(
                    Pixel(r: straight(p[0]), g: straight(p[1]), b: straight(p[2]), a: p[3]))
            }
        }
        return (pixels, width)
    }

    /// The least a pixel has to cover for its color to count. Of an icon of hairlines none covers half
    /// its place once the icon is this small: then the least is what those that cover most come to.
    private static func leastAlpha(_ pixels: [Pixel]) -> Int {
        let most = Int(pixels.max { $0.a < $1.a }?.a ?? 0)
        return most >= 128 ? 128 : max(1, most * 3 / 4)
    }

    /// The colors of the pixels that count, as 0xRRGGBB, and -1 for each of the others.
    private static func solid(_ pixels: [Pixel]) -> [Int] {
        let least = leastAlpha(pixels)
        return pixels.map {
            Int($0.a) >= least ? Int($0.r) << 16 | Int($0.g) << 8 | Int($0.b) : -1
        }
    }

    static func extract(pixels: [Pixel]) -> Appearance {
        // Placeholder: alpha-weighted mean in linear light.
        var sum = (r: 0.0, g: 0.0, b: 0.0)
        var total = 0.0
        for pixel in pixels where pixel.a > 0 {
            let w = Double(pixel.a) / 255
            sum.r += w * linear[Int(pixel.r)]
            sum.g += w * linear[Int(pixel.g)]
            sum.b += w * linear[Int(pixel.b)]
            total += w
        }
        guard total > 0 else {
            return Appearance(placeholder: 0x80_80_80, palette: [])
        }
        let placeholder =
            UInt32(encode(sum.r / total)) << 16 | UInt32(encode(sum.g / total)) << 8
            | UInt32(encode(sum.b / total))

        // Palette: weighted k-means over the distinct opaque colours, in LAB.
        var counts: [UInt32: Int] = [:]
        let least = leastAlpha(pixels)
        for pixel in pixels where Int(pixel.a) >= least {
            counts[UInt32(pixel.r) << 16 | UInt32(pixel.g) << 8 | UInt32(pixel.b), default: 0] += 1
        }
        let keys = counts.keys.sorted()  // dictionary order is random per process
        let points = keys.map { key -> Point in
            let lab = lab(
                r: Int(key >> 16 & 255), g: Int(key >> 8 & 255), b: Int(key & 255))
            return Point(l: lab.l, a: lab.a, b: lab.b, w: Double(counts[key]!))
        }
        let weightTotal = points.reduce(0) { $0 + $1.w }
        guard weightTotal > 0 else { return Appearance(placeholder: placeholder, palette: []) }
        var clusters = kmeans(points, k: maxColors)
        clusters = merge(clusters, below: mergeDistance)
        clusters = clusters.filter { $0.w / weightTotal >= minimumWeight }
        clusters.sort {
            if $0.w != $1.w { return $0.w > $1.w }
            return ($0.l, $0.a, $0.b) < ($1.l, $1.a, $1.b)
        }
        let kept = clusters.reduce(0) { $0 + $1.w }
        let palette = clusters.prefix(maxColors).map { cluster -> PaletteColor in
            let rgb = srgb(l: cluster.l, a: cluster.a, b: cluster.b)
            return PaletteColor(
                hex: String(format: "#%02X%02X%02X", rgb.r, rgb.g, rgb.b), l: cluster.l,
                a: cluster.a, b: cluster.b, weight: cluster.w / kept)
        }
        return Appearance(placeholder: placeholder, palette: palette)
    }

    // MARK: k-means

    struct Point {
        var l: Double
        var a: Double
        var b: Double
        var w: Double

        func distance2(_ o: Point) -> Double {
            let dl = l - o.l
            let da = a - o.a
            let db = b - o.b
            return dl * dl + da * da + db * db
        }
    }

    static func kmeans(_ points: [Point], k: Int) -> [Point] {
        guard points.count > k else { return points }
        // Deterministic k-means++: start from the heaviest colour, then repeatedly take the
        // point with the most weight times squared distance to its nearest centre.
        var centers = [points.max { $0.w < $1.w }!]
        var nearest = points.map { $0.distance2(centers[0]) }
        while centers.count < k {
            var best = -1
            var bestScore = 0.0
            for (index, point) in points.enumerated() {
                let score = point.w * nearest[index]
                if score > bestScore {
                    bestScore = score
                    best = index
                }
            }
            guard best >= 0 else { break }
            centers.append(points[best])
            for (index, point) in points.enumerated() {
                nearest[index] = min(nearest[index], point.distance2(points[best]))
            }
        }
        var assignment = [Int](repeating: -1, count: points.count)
        for _ in 0..<16 {
            var changed = false
            for (index, point) in points.enumerated() {
                var best = 0
                var bestDistance = Double.infinity
                for (c, center) in centers.enumerated() {
                    let d = point.distance2(center)
                    if d < bestDistance {
                        bestDistance = d
                        best = c
                    }
                }
                if assignment[index] != best {
                    assignment[index] = best
                    changed = true
                }
            }
            if !changed { break }
            var sums = [Point](repeating: Point(l: 0, a: 0, b: 0, w: 0), count: centers.count)
            for (index, point) in points.enumerated() {
                let c = assignment[index]
                sums[c].l += point.l * point.w
                sums[c].a += point.a * point.w
                sums[c].b += point.b * point.w
                sums[c].w += point.w
            }
            for c in centers.indices where sums[c].w > 0 {
                centers[c] = Point(
                    l: sums[c].l / sums[c].w, a: sums[c].a / sums[c].w, b: sums[c].b / sums[c].w,
                    w: sums[c].w)
            }
            for c in centers.indices where sums[c].w == 0 { centers[c].w = 0 }
        }
        return centers.filter { $0.w > 0 }
    }

    static func merge(_ clusters: [Point], below distance: Double) -> [Point] {
        var items = clusters
        while items.count > 1 {
            var pair: (Int, Int)?
            var best = distance * distance
            for i in 0..<items.count {
                for j in (i + 1)..<items.count {
                    let d = items[i].distance2(items[j])
                    if d < best {
                        best = d
                        pair = (i, j)
                    }
                }
            }
            guard let (i, j) = pair else { break }
            let w = items[i].w + items[j].w
            items[i] = Point(
                l: (items[i].l * items[i].w + items[j].l * items[j].w) / w,
                a: (items[i].a * items[i].w + items[j].a * items[j].w) / w,
                b: (items[i].b * items[i].w + items[j].b * items[j].w) / w, w: w)
            items.remove(at: j)
        }
        return items
    }

    // MARK: Colour science (sRGB, D65)

    package static let linear: [Double] = (0..<256).map { value in
        let c = Double(value) / 255
        return c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4)
    }

    static func encode(_ linear: Double) -> UInt8 {
        let c = min(1, max(0, linear))
        let value = c <= 0.0031308 ? c * 12.92 : 1.055 * pow(c, 1 / 2.4) - 0.055
        return UInt8(min(255, max(0, (value * 255).rounded())))
    }

    private static let white = (x: 0.95047, y: 1.0, z: 1.08883)

    package static func lab(r: Int, g: Int, b: Int) -> (l: Double, a: Double, b: Double) {
        let lr = linear[r]
        let lg = linear[g]
        let lb = linear[b]
        let x = (0.4124564 * lr + 0.3575761 * lg + 0.1804375 * lb) / white.x
        let y = (0.2126729 * lr + 0.7151522 * lg + 0.0721750 * lb) / white.y
        let z = (0.0193339 * lr + 0.1191920 * lg + 0.9503041 * lb) / white.z
        func f(_ t: Double) -> Double {
            t > 216.0 / 24389 ? cbrt(t) : (24389.0 / 27 * t + 16) / 116
        }
        let fx = f(x)
        let fy = f(y)
        let fz = f(z)
        return (116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz))
    }

    static func srgb(l: Double, a: Double, b: Double) -> (r: UInt8, g: UInt8, b: UInt8) {
        let fy = (l + 16) / 116
        let fx = fy + a / 500
        let fz = fy - b / 200
        func inverse(_ t: Double) -> Double {
            let cube = t * t * t
            return cube > 216.0 / 24389 ? cube : (116 * t - 16) / (24389.0 / 27)
        }
        let x = inverse(fx) * white.x
        let y = inverse(fy) * white.y
        let z = inverse(fz) * white.z
        let lr = 3.2404542 * x - 1.5371385 * y - 0.4985314 * z
        let lg = -0.9692660 * x + 1.8760108 * y + 0.0415560 * z
        let lb = 0.0556434 * x - 0.2040259 * y + 1.0572252 * z
        return (encode(lr), encode(lg), encode(lb))
    }
}
