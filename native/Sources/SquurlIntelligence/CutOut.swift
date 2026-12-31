import Accelerate
import CoreGraphics
import Foundation

/// Takes a thing out of its picture by a mask, which says where the thing is but not to the pixel:
/// Vision's is 512 wide whatever the picture is, so its edge has steps, and what lay behind the thing
/// shines through along it.
enum CutOut {
    /// The mask is brought to the picture's edges at this size at most, and its answer applied to every
    /// pixel there is: what an edge is does not change with the size it is looked at.
    private static let side = 1024
    private static let reach = 3
    /// How plain a difference of colors has to be to be an edge.
    private static let faint: Float = 2e-4

    /// `image` with all but the thing clear, `mask` lying over all of it. Nil only where there is no
    /// memory for it.
    static func make(_ image: CGImage, _ mask: Plane) -> CGImage? {
        guard let pixels = Pixels(image) else { return nil }
        let alpha = edges(of: mask, in: image, pixels) * pixels.alpha
        return compose(pixels, alpha)
    }

    /// The mask at the picture's size, along the picture's own edges.
    static func edges(of mask: Plane, in image: CGImage, _ pixels: Pixels) -> Plane {
        let (width, height) = (pixels.width, pixels.height)
        let scale = max(1, Double(max(width, height)) / Double(side))
        let whole = mask.scaled(to: width, height)
        guard
            let small = Pixels(
                image, width: max(1, Int(Double(width) / scale)),
                height: max(1, Int(Double(height) / scale)))
        else { return whole }
        let drawn = guided(mask.scaled(to: small.width, small.height), by: small, over: pixels)
        // Away from the edge the mask is right, whatever the colors say. So is the inside of a thing
        // that has the color of what is behind it.
        let band = max(1, Int((Double(reach) * scale * 1.5).rounded()))
        let near = whole.mean(band)
        let inside = whole.mean(max(1, band / 3)).ramp(0.86, 0.98).most(near.ramp(0.985, 0.997))
        return drawn.eased(0.14, 0.9).most(inside).least(near.ramp(0.003, 0.02))
    }

    /// He, Sun and Tang's guided filter, in color: near each pixel the mask is taken for a straight
    /// function of the picture's three colors, found at a small size and applied at the full one.
    private static func guided(_ mask: Plane, by small: Pixels, over full: Pixels) -> Plane {
        let color = (0..<3).map(small.color)
        let means = color.map { $0.mean(reach) }
        let mean = mask.mean(reach)
        let shared = (0..<3).map { (color[$0] * mask).mean(reach) - means[$0] * mean }
        func spread(_ a: Int, _ b: Int) -> Plane {
            (color[a] * color[b]).mean(reach) - means[a] * means[b]
        }
        let (rr, rg, rb) = (spread(0, 0) + faint, spread(0, 1), spread(0, 2))
        let (gg, gb, bb) = (spread(1, 1) + faint, spread(1, 2), spread(2, 2) + faint)
        // The inverse of a symmetric matrix of three by three.
        let i00 = gg * bb - gb * gb
        let i01 = gb * rb - rg * bb
        let i02 = rg * gb - gg * rb
        let i11 = rr * bb - rb * rb
        let i12 = rb * rg - rr * gb
        let i22 = rr * gg - rg * rg
        let all = rr * i00 + rg * i01 + rb * i02
        let slopes = [
            (i00 * shared[0] + i01 * shared[1] + i02 * shared[2]) / all,
            (i01 * shared[0] + i11 * shared[1] + i12 * shared[2]) / all,
            (i02 * shared[0] + i12 * shared[1] + i22 * shared[2]) / all,
        ]
        let rest = (0..<3).reduce(mean) { $0 - slopes[$1] * means[$1] }
        let (width, height) = (full.width, full.height)
        let start = rest.mean(reach).scaled(to: width, height)
        return (0..<3).reduce(start) {
            $0 + slopes[$1].mean(reach).scaled(to: width, height) * full.color($1)
        }
    }

    /// The picture as solid as `alpha` says. Along the edge a pixel is part thing and part what was
    /// behind it, so there it takes the color of the solid thing beside it.
    private static func compose(_ pixels: Pixels, _ alpha: Plane) -> CGImage? {
        let (width, height) = (pixels.width, pixels.height)
        // To the sixteenth: a pixel that is nine tenths thing already has some of the ground in it.
        let solid = (0..<4).reduce(alpha) { power, _ in power * power } + 1e-6
        let reach = max(2, max(width, height) / 450)
        func spread(_ plane: Plane) -> Plane { plane.mean(reach).mean(reach) }
        let weight = spread(solid)
        let mixed = alpha.ramp(0.99, 0.8)
        var bytes = [UInt8](repeating: 0, count: width * height * 4)
        func put(_ plane: Plane, _ channel: Int) {
            let scaled = vDSP.clip(vDSP.multiply(255, plane.values), to: 0...255)
            bytes.withUnsafeMutableBufferPointer {
                vDSP_vfixru8(
                    scaled, 1, $0.baseAddress! + channel, 4, vDSP_Length(plane.count))
            }
        }
        for channel in 0..<3 {
            let own = pixels.color(channel)
            let beside = spread(own * solid) / weight
            // Never above the alpha: the colors are multiplied with it.
            put(((own + (beside - own) * mixed) * alpha).least(alpha), channel)
        }
        put(alpha, 3)
        guard let provider = CGDataProvider(data: Data(bytes) as CFData) else { return nil }
        return CGImage(
            width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 32,
            bytesPerRow: width * 4, space: pixels.space,
            bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue),
            provider: provider, decode: nil, shouldInterpolate: true, intent: .defaultIntent)
    }
}
