import CoreGraphics
import CoreVideo
import Foundation
import SquurlModels
import Vision

/// A thing in a picture that stands out from what is around it. All places are shares of the picture
/// it was found in, from its top left.
public struct Subject: Sendable {
    /// Well inside it, so that it names the thing even when another system finds its edge elsewhere.
    public let at: CGPoint
    public let box: CGRect
    /// Its edge, and those of the holes in it.
    public let outline: [[CGPoint]]
    let mask: Plane

    /// Whether the thing is there. A point beside it by a hair counts: what is thin is hard to hit.
    public func isAt(_ point: CGPoint) -> Bool {
        let (w, h) = (mask.width, mask.height)
        let (x, y) = (Int(point.x * Double(w)), Int(point.y * Double(h)))
        let reach = max(1, max(w, h) / 160)
        for row in max(0, y - reach)...max(0, min(h - 1, y + reach)) {
            for column in max(0, x - reach)...max(0, min(w - 1, x + reach))
            where mask.values[row * w + column] > 0.5 { return true }
        }
        return false
    }
}

/// Anything that finds the things in a picture, the largest first. Vision's is the one the app has.
public protocol SubjectFinding: Sendable {
    func subjects(in image: CGImage) async throws -> [Subject]
}

extension Subject {
    /// A thing smaller than this share of its picture is not one that anybody means.
    private static let least: Float = 0.002
    /// One that is all of its picture has nothing around it to fall away.
    private static let most: Float = 0.985
    /// Its shape is looked at in a mask no larger than this.
    private static let side = 512

    /// From how much of each pixel is the thing's, row by row; nil when that shows no thing.
    public init?(width: Int, height: Int, coverage: [Float]) {
        self.init(mask: Plane(width: width, height: height, values: coverage))
    }

    /// From a mask over the whole picture.
    init?(mask: Plane) {
        guard var small = Self.pieces(of: mask.fitted(to: Self.side)) else { return nil }
        let patches = Self.pinholes(in: small)
        if let patches { small = small.most(patches) }
        let share = small.values.reduce(0, +) / Float(small.count)
        guard share >= Self.least, share <= Self.most else { return nil }
        let outline = SubjectOutline.trace(small)
        guard !outline.isEmpty else { return nil }
        let all = outline.joined()
        let (left, right) = (all.map(\.x).min() ?? 0, all.map(\.x).max() ?? 1)
        let (top, bottom) = (all.map(\.y).min() ?? 0, all.map(\.y).max() ?? 1)
        // The edge is soft: it goes on a little past where it is half.
        let (across, down) = (1.5 / Double(small.width), 1.5 / Double(small.height))
        self.outline = outline
        box = CGRect(
            x: left - across, y: top - down, width: right - left + 2 * across,
            height: bottom - top + 2 * down
        ).intersection(CGRect(x: 0, y: 0, width: 1, height: 1))
        at = Self.deepest(small)
        let swept = mask.least(
            small.mean(2).ramp(0, 0.1).scaled(to: mask.width, mask.height))
        self.mask = patches.map { swept.most($0.scaled(to: mask.width, mask.height)) } ?? swept
    }

    /// The mask without crumbs: pieces that are a hundredth of the largest or less.
    private static func pieces(of mask: Plane) -> Plane? {
        let (piece, sizes) = parts(of: mask) { $0 > 0.1 }
        guard let largest = sizes.max() else { return nil }
        var values = mask.values
        for at in values.indices where piece[at] >= 0 && sizes[Int(piece[at])] * 100 < largest {
            values[at] = 0
        }
        return mask.with(values)
    }

    /// What fills the holes nobody means, a five hundredth of the thing or less: a print or a reflection
    /// that Vision took for what is behind it. Seen through a chair or a handle there is more. Nil where
    /// there are none.
    private static func pinholes(in mask: Plane) -> Plane? {
        let (hole, sizes) = parts(of: mask) { $0 <= 0.5 }
        let thing = mask.count - sizes.reduce(0, +)
        let isPinhole = sizes.map { $0 * 500 < thing }
        guard isPinhole.contains(true) else { return nil }
        var (patch, around) = (mask.with(mask.values), mask.with(mask.values))
        for at in mask.values.indices {
            let isHole = hole[at] >= 0
            patch.values[at] = isHole && isPinhole[Int(hole[at])] ? 1 : 0
            around.values[at] = isHole && !isPinhole[Int(hole[at])] ? 1 : 0
        }
        // With its soft rim, but nothing of the thing's own edge.
        return patch.mean(2).ramp(0, 0.04).least(around.mean(2).ramp(0.04, 0))
    }

    /// The parts of a mask whose values are so, each of one piece: which one each pixel is of, and how
    /// many pixels each has.
    private static func parts(
        of mask: Plane, where isSo: (Float) -> Bool
    ) -> (part: [Int32], sizes: [Int]) {
        let (w, h) = (mask.width, mask.height)
        var part = [Int32](repeating: -1, count: w * h)
        var sizes: [Int] = []
        var stack: [Int] = []
        for start in 0..<w * h where isSo(mask.values[start]) && part[start] < 0 {
            let name = Int32(sizes.count)
            var size = 0
            part[start] = name
            stack.append(start)
            while let at = stack.popLast() {
                size += 1
                let x = at % w
                for next in [
                    x > 0 ? at - 1 : -1, x < w - 1 ? at + 1 : -1, at - w, at + w,
                ] where next >= 0 && next < w * h && part[next] < 0 && isSo(mask.values[next]) {
                    part[next] = name
                    stack.append(next)
                }
            }
            sizes.append(size)
        }
        return (part, sizes)
    }

    /// The point furthest from its edge.
    private static func deepest(_ mask: Plane) -> CGPoint {
        let (w, h) = (mask.width, mask.height)
        var depth = [Int32](repeating: 0, count: w * h)
        // How far to the nearest place outside, in thirds of a pixel: down and right, then back.
        func inside(_ at: Int) -> Bool { mask.values[at] > 0.5 }
        func known(_ x: Int, _ y: Int) -> Int32 {
            x < 0 || y < 0 || x >= w || y >= h ? 0 : depth[y * w + x]
        }
        for y in 0..<h {
            for x in 0..<w where inside(y * w + x) {
                depth[y * w + x] = min(
                    known(x - 1, y) + 3, known(x, y - 1) + 3, known(x - 1, y - 1) + 4,
                    known(x + 1, y - 1) + 4)
            }
        }
        var best = (at: 0, depth: Int32(-1))
        for y in stride(from: h - 1, through: 0, by: -1) {
            for x in stride(from: w - 1, through: 0, by: -1) where inside(y * w + x) {
                let back = min(
                    known(x + 1, y) + 3, known(x, y + 1) + 3, known(x + 1, y + 1) + 4,
                    known(x - 1, y + 1) + 4)
                depth[y * w + x] = min(depth[y * w + x], back)
                if depth[y * w + x] > best.depth { best = (y * w + x, depth[y * w + x]) }
            }
        }
        return CGPoint(
            x: (Double(best.at % w) + 0.5) / Double(w), y: (Double(best.at / w) + 0.5) / Double(h))
    }
}

extension [Subject] {
    /// These things out of the picture they were found in, or out of a larger copy of it: all else is
    /// clear. Nil without any.
    public func cut(from image: CGImage) -> CGImage? {
        guard var mask = first?.mask else { return nil }
        for other in dropFirst() { mask = mask.most(other.mask) }
        return CutOut.make(image, mask)
    }

    /// The smallest box around all of them.
    public var box: CGRect { dropFirst().reduce(first?.box ?? .zero) { $0.union($1.box) } }
}

/// Vision's own request for what a person would lift out of a photograph (macOS 14 and later).
public struct VisionSubjectFinder: SubjectFinding {
    /// More are not told apart (`API.Limits.subjectsMax`).
    private let most: Int

    public init(most: Int = API.Limits.subjectsMax) { self.most = most }

    public func subjects(in image: CGImage) async throws -> [Subject] {
        // A logo without a ground is cut out already, and Vision would look at it on a tile.
        if ClearGround.behind(image) != nil, let own = Pixels(image)?.alpha,
            let subject = Subject(mask: own)
        {
            return [subject]
        }
        let image = try ImageInput.bounded(image)
        let most = most
        let masks = try await VisionLane.run { () -> [Plane] in
            let handler = ImageRequestHandler(image)
            guard
                let found = try await handler.perform(GenerateForegroundInstanceMaskRequest())
            else { return [] }
            return try found.allInstances.prefix(most * 2).compactMap { instance in
                try Self.plane(
                    found.generateScaledMask(for: [instance], scaledToImageFrom: handler))
            }
        }
        return Self.sorted(masks.compactMap(Subject.init(mask:)), most: most)
    }

    static func sorted(_ subjects: [Subject], most: Int) -> [Subject] {
        let sized = subjects.map { ($0, $0.mask.values.reduce(0, +)) }
        return Array(sized.sorted { $0.1 > $1.1 }.map(\.0).prefix(most))
    }

    private static func plane(_ buffer: CVPixelBuffer) -> Plane? {
        guard CVPixelBufferGetPixelFormatType(buffer) == kCVPixelFormatType_OneComponent32Float,
            CVPixelBufferLockBaseAddress(buffer, .readOnly) == kCVReturnSuccess
        else { return nil }
        defer { CVPixelBufferUnlockBaseAddress(buffer, .readOnly) }
        guard let base = CVPixelBufferGetBaseAddress(buffer) else { return nil }
        let (w, h) = (CVPixelBufferGetWidth(buffer), CVPixelBufferGetHeight(buffer))
        var values: [Float] = []
        values.reserveCapacity(w * h)
        for row in 0..<h {
            let start = base + row * CVPixelBufferGetBytesPerRow(buffer)
            values.append(
                contentsOf: UnsafeBufferPointer(
                    start: start.assumingMemoryBound(to: Float.self), count: w))
        }
        return Plane(width: w, height: h, values: values)
    }
}
