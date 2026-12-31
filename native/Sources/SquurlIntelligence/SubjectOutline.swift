import CoreGraphics
import Foundation

/// The line along which a mask is half, as closed rings: marching squares, each point set between two
/// pixels by how solid they are, so that a slanted edge has no steps.
enum SubjectOutline {
    /// Points nearer than this to the line without them are left out, in the mask's pixels.
    private static let slack = 0.35
    /// A ring shorter than this many points is dust.
    private static let least = 12

    /// The rings, in shares of the mask's size, the longest first.
    static func trace(_ mask: Plane) -> [[CGPoint]] {
        // One pixel of nothing all around, so that a thing cut by the picture's edge has one there too.
        let (w, h) = (mask.width + 2, mask.height + 2)
        func value(_ x: Int, _ y: Int) -> Float {
            x < 1 || y < 1 || x > mask.width || y > mask.height
                ? 0 : mask.values[(y - 1) * mask.width + x - 1]
        }
        // Each side of a cell has a number: that of its first pixel, twice, and one more if it goes down.
        func point(_ side: Int) -> CGPoint {
            let (x, y) = ((side / 2) % w, (side / 2) / w)
            let isDown = side % 2 == 1
            let (a, b) = (value(x, y), value(x + (isDown ? 0 : 1), y + (isDown ? 1 : 0)))
            let t = Double((0.5 - a) / (b - a))
            // Pixel 1 has its middle half a pixel from the picture's edge.
            let (px, py) = (Double(x) - 0.5, Double(y) - 0.5)
            return CGPoint(
                x: min(1, max(0, (px + (isDown ? 0 : t)) / Double(mask.width))),
                y: min(1, max(0, (py + (isDown ? t : 0)) / Double(mask.height))))
        }
        // From one side of a cell to the next, the thing always on the same hand.
        var next: [Int: Int] = [:]
        for y in 0..<h - 1 {
            for x in 0..<w - 1 {
                let corners = [value(x, y), value(x + 1, y), value(x + 1, y + 1), value(x, y + 1)]
                let inside = corners.map { $0 > 0.5 }
                guard inside.contains(true), inside.contains(false) else { continue }
                let at = y * w + x
                let sides = [2 * at, 2 * (at + 1) + 1, 2 * (at + w), 2 * at + 1]
                // A line goes in where the outline turns from outside to inside, and out at the other.
                let into = (0..<4).filter { !inside[$0] && inside[($0 + 1) % 4] }
                let outOf = (0..<4).filter { inside[$0] && !inside[($0 + 1) % 4] }
                if into.count == 1 {
                    next[sides[into[0]]] = sides[outOf[0]]
                } else {
                    // Two corners across from each other: apart, or one thing, as the middle says.
                    let isOne = corners.reduce(0, +) / 4 > 0.5
                    for side in into {
                        let out = isOne ? (side + 3) % 4 : (side + 1) % 4
                        next[sides[side]] = sides[out]
                    }
                }
            }
        }
        var rings: [[CGPoint]] = []
        while let start = next.keys.first {
            var ring: [CGPoint] = []
            var at = start
            while let to = next.removeValue(forKey: at) {
                ring.append(point(at))
                at = to
            }
            if ring.count >= least { rings.append(ring) }
        }
        let size = CGSize(width: mask.width, height: mask.height)
        return rings.sorted { $0.count > $1.count }.map { simpler($0, size) }
            .filter { $0.count > 2 }
    }

    /// Without the points that say nothing (Douglas and Peucker's way, from two ends far apart).
    private static func simpler(_ ring: [CGPoint], _ size: CGSize) -> [CGPoint] {
        let points = ring.map { CGPoint(x: $0.x * size.width, y: $0.y * size.height) }
        guard let first = points.first,
            let far = points.indices.max(by: { points[$0].from(first) < points[$1].from(first) }),
            far > 0
        else { return ring }
        var keeps = [Bool](repeating: false, count: points.count + 1)
        (keeps[0], keeps[far]) = (true, true)
        var open = [(0, far), (far, points.count)]
        while let (from, to) = open.popLast() {
            let (a, b) = (points[from], points[to % points.count])
            var worst = (at: -1, off: slack)
            for at in (from + 1)..<max(from + 1, to) {
                let off = points[at].from(a, b)
                if off > worst.off { worst = (at, off) }
            }
            guard worst.at > 0 else { continue }
            keeps[worst.at] = true
            open += [(from, worst.at), (worst.at, to)]
        }
        return ring.indices.filter { keeps[$0] }.map { ring[$0] }
    }
}

extension CGPoint {
    fileprivate func from(_ other: CGPoint) -> Double { hypot(x - other.x, y - other.y) }

    /// How far it is from the line between two others.
    fileprivate func from(_ a: CGPoint, _ b: CGPoint) -> Double {
        let (dx, dy) = (b.x - a.x, b.y - a.y)
        let long = dx * dx + dy * dy
        guard long > 0 else { return from(a) }
        let t = min(1, max(0, ((x - a.x) * dx + (y - a.y) * dy) / long))
        return from(CGPoint(x: a.x + t * dx, y: a.y + t * dy))
    }
}
