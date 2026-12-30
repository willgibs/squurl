import Foundation
import Testing

@testable import SquurlIntelligence

@Suite struct LikenessTests {
    /// `count` pictures of each of `kinds` kinds, mixed: those of a kind differ a little.
    static func looks(kinds: Int, each count: Int) -> Likeness.Looks {
        let width = 48
        var state: UInt64 = 11
        func chance() -> Float {
            state = state &* 6_364_136_223_846_793_005 &+ 1_442_695_040_888_963_407
            return Float(state >> 40) / Float(1 << 24) - 0.5
        }
        var vectors: [Float] = []
        for i in 0..<kinds * count {
            for k in 0..<width { vectors.append((k == i % kinds ? 1 : 0) + 0.2 * chance()) }
        }
        var looks = Likeness.Looks()
        Likeness.Directions(vectors, width: width).add(vectors, to: &looks)
        return looks
    }

    /// How many pictures on the walk have one of their own kind just before or after them.
    static func besideTheirKind(_ walk: [Int], kinds: Int) -> Double {
        let of = walk.map { $0 % kinds }
        let good = of.indices.count {
            ($0 > 0 && of[$0 - 1] == of[$0]) || ($0 + 1 < of.count && of[$0 + 1] == of[$0])
        }
        return Double(good) / Double(of.count)
    }

    @Test(arguments: [0, 1, 2, 3, 5, 120]) func everyPictureIsOnTheWalkOnce(_ count: Int) {
        let walk = Likeness.walk(Self.looks(kinds: 1, each: count))
        #expect(walk.sorted() == Array(0..<count))
    }

    @Test func kindsLieTogetherAndTheWalkIsTheSameEachTime() {
        let looks = Self.looks(kinds: 6, each: 40)
        let walk = Likeness.walk(looks)
        #expect(Self.besideTheirKind(walk, kinds: 6) > 0.95)
        #expect(walk == Likeness.walk(looks))
    }

    @Test func aNewPictureGoesInAmongItsKindAndTheOthersStay() {
        let looks = Self.looks(kinds: 6, each: 40)
        let new = [7, 100, 239]
        let known = Likeness.walk(looks).filter { !new.contains($0) }
        let walk = Likeness.walk(looks, from: known)
        #expect(walk.filter { !new.contains($0) } == known)
        #expect(Self.besideTheirKind(walk, kinds: 6) > 0.95)
        for one in new {
            let at = walk.firstIndex(of: one)!
            let beside = [at - 1, at + 1].filter(walk.indices.contains).map { walk[$0] % 6 }
            #expect(beside.contains(one % 6))
        }
    }

    @Test func aStoredVectorIsReadAsItsValues() throws {
        let vector = try #require(ImageVector(method: "m1", values: [3, -4, 0, 12]))
        var values: [Float] = [9]
        let added = vector.bytes.withUnsafeBytes {
            ImageVector.add(stored: $0, method: "m1", dimension: 4, to: &values)
        }
        #expect(added && values == [9] + vector.values)
        for (method, dimension) in [("m2", 4), ("m1", 3)] {
            let other = vector.bytes.withUnsafeBytes {
                ImageVector.add(stored: $0, method: method, dimension: dimension, to: &values)
            }
            #expect(!other && values.count == 5)
        }
    }
}
