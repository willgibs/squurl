import Foundation
import Testing

@testable import SquurlIntelligence

/// `ImageVector.Measure`, which `items.similar` runs over every stored vector where SQLite holds
/// it: the same distance as `distance(to:)`, and nothing for bytes of another method.
@Suite struct VectorMeasureTests {
    static func random(_ seed: UInt64, method: String = "m1", count: Int = 768) -> ImageVector {
        var rng = SplitMix64(seed: seed)
        let values = (0..<count).map { _ in Float.random(in: -1...1, using: &rng) }
        return ImageVector(method: method, values: values)!
    }

    static func measured(_ measure: ImageVector.Measure, _ bytes: Data) -> Float? {
        bytes.withUnsafeBytes { measure.distance(toStored: $0) }
    }

    @Test func aStoredVectorIsMeasuredExactlyAsDistanceToIt() {
        for seed in 0..<40 as Range<UInt64> {
            let query = Self.random(seed)
            let measure = ImageVector.Measure(query)
            let other = Self.random(1_000 + seed)
            #expect(Self.measured(measure, other.bytes) == query.distance(to: other))
            #expect(Self.measured(measure, query.bytes) == query.distance(to: query))
        }
        // The extremes: the same components, and every one negated.
        let query = Self.random(7)
        let opposite = ImageVector(
            method: "m1", scale: query.scale, components: query.components.map { -$0 })
        let measure = ImageVector.Measure(query)
        #expect(abs(Self.measured(measure, query.bytes)!) < 1e-5)
        #expect(abs(Self.measured(measure, opposite.bytes)! - 2) < 1e-5)
    }

    /// The Float sum is the whole-number dot product, also at the extremes a stored byte can
    /// hold: with scales of 1 the distance is 1 minus the dot product, so any rounding in the sum
    /// would show. 767 products of -128 × -128 and one of 127 × 127 make 12,582,657, an odd sum
    /// past 2^23, where Float has no room left for a lost unit.
    @Test func theSumIsTheWholeNumberDotProductAtTheExtremes() {
        func dot(_ a: [Int8], _ b: [Int8]) -> Int {
            var sum = 0
            for (x, y) in zip(a, b) { sum += Int(x) * Int(y) }
            return sum
        }
        var rng = SplitMix64(seed: 11)
        let lowest = [Int8](repeating: -128, count: 768)
        let pairs: [([Int8], [Int8])] = [
            (lowest, lowest),
            (lowest, [Int8](repeating: 127, count: 768)),
            (
                lowest.enumerated().map { $0.offset == 0 ? 127 : $0.element },
                lowest.enumerated().map { $0.offset == 0 ? 127 : $0.element }
            ),
            (
                (0..<768).map { $0.isMultiple(of: 2) ? -128 : 127 },
                (0..<768).map { $0.isMultiple(of: 3) ? 127 : -128 }
            ),
            (
                (0..<768).map { _ in Int8.random(in: .min ... .max, using: &rng) },
                (0..<768).map { _ in Int8.random(in: .min ... .max, using: &rng) }
            ),
        ]
        for (a, b) in pairs {
            let query = ImageVector(method: "m1", scale: 1, components: a)
            let other = ImageVector(method: "m1", scale: 1, components: b)
            let measured = Self.measured(ImageVector.Measure(query), other.bytes)
            #expect(measured == 1 - Float(dot(a, b)), "\(dot(a, b))")
            #expect(measured == query.distance(to: other))
        }
        #expect(dot(pairs[0].0, pairs[0].1) == 12_582_912)
        #expect(dot(pairs[2].0, pairs[2].1) == 12_582_657)
    }

    @Test func bytesOfAnotherMethodOrLengthOrDamagedAreNotMeasured() {
        let measure = ImageVector.Measure(Self.random(1))
        #expect(Self.measured(measure, Self.random(2, method: "m2").bytes) == nil)
        #expect(Self.measured(measure, Self.random(3, count: 512).bytes) == nil)
        let good = Self.random(4).bytes
        #expect(Self.measured(measure, good) != nil)
        #expect(Self.measured(measure, good.dropLast()) == nil)
        #expect(Self.measured(measure, good + [0]) == nil)
        #expect(Self.measured(measure, Data()) == nil)
        // The scale sits just before the components; zero, negative or not a number is refused.
        let scaleAt = good.count - 768 - 4
        for bad: Float in [0, -1, .nan, .infinity] {
            var bytes = good
            withUnsafeBytes(of: bad.bitPattern.littleEndian) {
                bytes.replaceSubrange(scaleAt..<(scaleAt + 4), with: $0)
            }
            #expect(Self.measured(measure, bytes) == nil, "\(bad)")
        }
    }
}
