import Accelerate
import CoreGraphics
import Foundation

/// One number for each pixel of a picture, and the few sums over them that a clean edge takes. All of
/// it is Accelerate's work, so it is as quick in a build that was not optimized.
struct Plane: Sendable, Equatable {
    let width: Int
    let height: Int
    var values: [Float]

    var count: Int { values.count }

    init(width: Int, height: Int, values: [Float]) {
        precondition(values.count == width * height && !values.isEmpty)
        (self.width, self.height, self.values) = (width, height, values)
    }

    init(width: Int, height: Int, _ value: Float = 0) {
        self.init(
            width: width, height: height, values: Array(repeating: value, count: width * height))
    }

    /// Four bytes a pixel, one of which is this plane, as shares of 1.
    init(of bytes: [UInt8], channel: Int, width: Int, height: Int) {
        var values = [Float](repeating: 0, count: width * height)
        bytes.withUnsafeBufferPointer {
            vDSP_vfltu8($0.baseAddress! + channel, 4, &values, 1, vDSP_Length(values.count))
        }
        self.init(width: width, height: height, values: vDSP.divide(values, 255))
    }

    func with(_ values: [Float]) -> Plane { Plane(width: width, height: height, values: values) }

    static func + (a: Plane, b: Plane) -> Plane { a.with(vDSP.add(a.values, b.values)) }
    static func - (a: Plane, b: Plane) -> Plane { a.with(vDSP.subtract(a.values, b.values)) }
    static func * (a: Plane, b: Plane) -> Plane { a.with(vDSP.multiply(a.values, b.values)) }
    static func / (a: Plane, b: Plane) -> Plane { a.with(vDSP.divide(a.values, b.values)) }
    static func * (a: Plane, k: Float) -> Plane { a.with(vDSP.multiply(k, a.values)) }
    static func + (a: Plane, k: Float) -> Plane { a.with(vDSP.add(k, a.values)) }

    func least(_ other: Plane) -> Plane { with(vDSP.minimum(values, other.values)) }
    func most(_ other: Plane) -> Plane { with(vDSP.maximum(values, other.values)) }

    /// 0 up to `from`, 1 past `to`, and a straight line between.
    func ramp(_ from: Float, _ to: Float) -> Plane {
        let k = 1 / (to - from)
        return with(vDSP.clip(vDSP.add(multiplication: (values, k), -from * k), to: 0...1))
    }

    /// `ramp`, eased at both ends.
    func eased(_ from: Float, _ to: Float) -> Plane {
        let t = ramp(from, to)
        return t * t * (t * -2 + 3)
    }

    /// The mean of each pixel and those up to `radius` from it, across and down. Past the edge the
    /// last ones go on.
    func mean(_ radius: Int) -> Plane {
        guard radius > 0 else { return self }
        let side = 2 * radius + 1
        let kernel = [Float](repeating: 1 / Float(side), count: side)
        return through { source, target in
            vImageSepConvolve_PlanarF(
                &source, &target, nil, 0, 0, kernel, UInt32(side), kernel, UInt32(side), 0, 0,
                vImage_Flags(kvImageEdgeExtend))
        }
    }

    func scaled(to width: Int, _ height: Int) -> Plane {
        guard width != self.width || height != self.height else { return self }
        return through(width, height) { source, target in
            vImageScale_PlanarF(&source, &target, nil, vImage_Flags(kvImageEdgeExtend))
        }
    }

    /// No side longer than `side`.
    func fitted(to side: Int) -> Plane {
        let scale = Double(side) / Double(max(width, height))
        guard scale < 1 else { return self }
        return scaled(
            to: max(1, Int((Double(width) * scale).rounded())),
            max(1, Int((Double(height) * scale).rounded())))
    }

    private func through(
        _ width: Int? = nil, _ height: Int? = nil,
        _ work: (inout vImage_Buffer, inout vImage_Buffer) -> vImage_Error
    ) -> Plane {
        var made = Plane(width: width ?? self.width, height: height ?? self.height)
        let row = MemoryLayout<Float>.stride
        let failed = values.withUnsafeBufferPointer { from in
            let (w, h) = (made.width, made.height)
            return made.values.withUnsafeMutableBufferPointer { to in
                var source = vImage_Buffer(
                    data: UnsafeMutableRawPointer(mutating: from.baseAddress!),
                    height: vImagePixelCount(self.height), width: vImagePixelCount(self.width),
                    rowBytes: self.width * row)
                var target = vImage_Buffer(
                    data: to.baseAddress!, height: vImagePixelCount(h), width: vImagePixelCount(w),
                    rowBytes: w * row)
                return work(&source, &target)
            }
        }
        // Only no memory could be the reason: the sizes are right by how they are made.
        return failed == kvImageNoError ? made : self
    }
}

/// A picture as four bytes a pixel, in its own colors where they are red, green and blue.
struct Pixels: Sendable {
    let width: Int
    let height: Int
    let space: CGColorSpace
    /// The colors are multiplied with how solid each pixel is.
    let bytes: [UInt8]
    let isSolid: Bool

    init?(_ image: CGImage, width: Int? = nil, height: Int? = nil) {
        let (w, h) = (width ?? image.width, height ?? image.height)
        let own = image.colorSpace.flatMap { $0.model == .rgb && $0.supportsOutput ? $0 : nil }
        guard w > 0, h > 0, let space = own ?? CGColorSpace(name: CGColorSpace.sRGB) else {
            return nil
        }
        var bytes = [UInt8](repeating: 0, count: w * h * 4)
        let drawn = bytes.withUnsafeMutableBytes { bytes -> Bool in
            guard
                let context = CGContext(
                    data: bytes.baseAddress, width: w, height: h, bitsPerComponent: 8,
                    bytesPerRow: w * 4, space: space,
                    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
            else { return false }
            context.interpolationQuality = .high
            context.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
            return true
        }
        guard drawn else { return nil }
        (self.width, self.height, self.space, self.bytes) = (w, h, space, bytes)
        isSolid = [.none, .noneSkipFirst, .noneSkipLast].contains(image.alphaInfo)
    }

    /// How solid it is.
    var alpha: Plane { Plane(of: bytes, channel: 3, width: width, height: height) }

    /// Red, green or blue, as strong as it is where the picture is half clear.
    func color(_ channel: Int) -> Plane {
        let plane = Plane(of: bytes, channel: channel, width: width, height: height)
        return isSolid ? plane : (plane / alpha.most(Plane(width: width, height: height, 1 / 255)))
    }
}
