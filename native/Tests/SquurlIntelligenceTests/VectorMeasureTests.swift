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
