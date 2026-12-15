import CoreGraphics
import Foundation
import Testing

@testable import SquurlIntelligence

private func randomVector(_ dimension: Int, _ rng: inout SplitMix64, method: String = "test")
    -> ImageVector
{
    var values: [Float] = []
    for _ in 0..<dimension { values.append(Float.random(in: -1...1, using: &rng)) }
    return ImageVector(method: method, values: values)!
}

/// The obvious, slow implementation the index must agree with.
private func reference(
    _ items: [String: ImageVector], _ query: ImageVector, k: Int, excluding: Set<String> = []
)
    -> [(String, Double)]
{
    let q: [Double] = query.values.map { Double($0) }
    var scored: [(String, Double)] = []
    for (key, vector) in items where !excluding.contains(key) {
        var dot = 0.0
        for i in q.indices { dot += Double(vector.components[i]) * q[i] }
        scored.append((key, 1 - dot * Double(vector.scale)))
    }
    scored.sort { a, b in a.1 != b.1 ? a.1 < b.1 : a.0 < b.0 }
    return Array(scored.prefix(k))
}

/// Same distances, and the same keys wherever the next distance is not a near tie.
private func expectAgrees(_ got: [Neighbor<String>], _ want: [(String, Double)]) {
    #expect(got.count == want.count)
    for (index, (neighbor, expected)) in zip(got, want).enumerated() {
        #expect(abs(Double(neighbor.distance) - expected.1) < 1e-4)
        let before = index > 0 ? want[index - 1].1 : -.infinity
        let after = index + 1 < want.count ? want[index + 1].1 : .infinity
        if expected.1 - before > 1e-4, after - expected.1 > 1e-4 {
            #expect(neighbor.key == expected.0)
        }
    }
}

@Suite struct ImageVectorTests {
    @Test func quantizesAndRoundTrips() throws {
        var rng = SplitMix64(seed: 1)
        let vector = randomVector(768, &rng)
        #expect(vector.dimension == 768)
        #expect(vector.components.map { abs(Int($0)) }.max() == 127)
        let norm = vector.values.reduce(0) { $0 + $1 * $1 }.squareRoot()
        #expect(abs(norm - 1) < 0.01)
        #expect(vector.bytes.count == 780)
        #expect(ImageVector(method: "test", bytes: vector.bytes) == vector)
        #expect(try #require(vector.distance(to: vector)) < 0.01)
    }

    @Test func refusesBadInput() {
        #expect(ImageVector(method: "m", values: []) == nil)
        #expect(ImageVector(method: "m", values: [0, 0, 0]) == nil)
        #expect(ImageVector(method: "m", values: [1, .nan]) == nil)
        #expect(ImageVector(method: "m", bytes: Data([0, 0, 0])) == nil)
        let a = ImageVector(method: "a", values: [1, 0])!
        #expect(a.distance(to: ImageVector(method: "b", values: [1, 0])!) == nil)
        #expect(a.distance(to: ImageVector(method: "a", values: [1, 0, 0])!) == nil)
    }

    @Test func featurePrintFindsARecompressedCopy() async throws {
        let printer = VisionFeaturePrinter()
        let originals: [String: CGImage] = [
            "dots": Fixtures.dots(),
            "shapes": Fixtures.shapes(),
            "gradient": Fixtures.gradient((0.9, 0.2, 0.1), (0.1, 0.2, 0.9)),
            "text": Fixtures.text([("Hello Squurl", "Helvetica")]),
        ]
        var index = SimilarityIndex<String>(method: VisionFeaturePrinter.method, dimension: 768)
        var vectors: [String: ImageVector] = [:]
        for (key, image) in originals {
            let vector = try await printer.vector(for: image)
            #expect(vector.method == VisionFeaturePrinter.method)
            #expect(vector.dimension == 768)
            vectors[key] = vector
            try index.add(key, vector)
        }
        for key in ["dots", "shapes"] {
            let copy = Fixtures.resizedAndRecompressed(
                originals[key]!, scale: 0.55, quality: 0.6)
            let query = try await printer.vector(for: copy)
            let own = try #require(query.distance(to: vectors[key]!))
            for (other, vector) in vectors where other != key {
                #expect(own < (try #require(query.distance(to: vector))), "\(key) vs \(other)")
            }
            #expect(try index.nearest(to: query, k: 1).first?.key == key)
        }
    }
}

@Suite struct SimilarityIndexTests {
    @Test(arguments: [(64, 2_000), (768, 1_500)])
    func matchesReference(dimension: Int, count: Int) throws {
        var rng = SplitMix64(seed: UInt64(dimension))
        var index = SimilarityIndex<String>(method: "test", dimension: dimension)
        var items: [String: ImageVector] = [:]
        for n in 0..<count {
            let vector = randomVector(dimension, &rng)
            items["item\(n)"] = vector
            try index.add("item\(n)", vector)
        }
        #expect(index.count == count)
        for _ in 0..<6 {
            let query = randomVector(dimension, &rng)
            let want = reference(items, query, k: 37)
            for k in [1, 10, 37] {
                expectAgrees(try index.nearest(to: query, k: k), Array(want.prefix(k)))
            }
        }
        let excluded: Set = ["item3", "item7"]
        let query = items["item3"]!
        expectAgrees(
            try index.nearest(to: query, k: 5, excluding: excluded),
            reference(items, query, k: 5, excluding: excluded))
        // k beyond the count returns everything.
        #expect(try index.nearest(to: query, k: count + 10).count == count)
    }

    @Test func addReplaceAndRemoveStayConsistent() throws {
        var rng = SplitMix64(seed: 42)
        let dimension = 32
        var index = SimilarityIndex<String>(method: "test", dimension: dimension)
        var mirror: [String: ImageVector] = [:]
        for step in 0..<3_000 {
            let key = "k\(Int.random(in: 0..<400, using: &rng))"
            if Int.random(in: 0..<3, using: &rng) == 0 {
                #expect(index.remove(key) == (mirror.removeValue(forKey: key) != nil))
            } else {
                let vector = randomVector(dimension, &rng)
                try index.add(key, vector)
                mirror[key] = vector
            }
            if step % 500 == 0 || step == 2_999 {
                #expect(index.count == mirror.count)
                for (key, vector) in mirror {
                    #expect(index.contains(key))
                    #expect(index.vector(for: key) == vector)
                }
                let query = randomVector(dimension, &rng)
                expectAgrees(try index.nearest(to: query, k: 15), reference(mirror, query, k: 15))
            }
        }
        index.removeAll()
        #expect(index.isEmpty)
        #expect(try index.nearest(to: randomVector(dimension, &rng), k: 3).isEmpty)
    }

    @Test func nearestToKeyLeavesTheKeyOut() throws {
        var index = SimilarityIndex<String>(method: "test", dimension: 3)
        try index.add("a", ImageVector(method: "test", values: [1, 0, 0])!)
        try index.add("b", ImageVector(method: "test", values: [0.9, 0.1, 0])!)
        try index.add("c", ImageVector(method: "test", values: [0, 0, 1])!)
        #expect(index.nearest(toKey: "a", k: 5).map(\.key) == ["b", "c"])
        #expect(index.nearest(toKey: "missing", k: 5).isEmpty)
    }

    @Test func refusesOtherMethodsAndSizes() {
        var index = SimilarityIndex<String>(method: "test", dimension: 3)
        #expect(throws: SimilarityIndexError.methodMismatch(expected: "test", got: "other")) {
            try index.add("a", ImageVector(method: "other", values: [1, 0, 0])!)
        }
        #expect(throws: SimilarityIndexError.dimensionMismatch(expected: 3, got: 2)) {
            try index.nearest(to: ImageVector(method: "test", values: [1, 0])!, k: 1)
        }
    }

    @Test func memoryForOneHundredThousandItems() throws {
        let vector = ImageVector(
            method: "test", scale: 0.01, components: Array(repeating: 1, count: 768))
        // Packed vectors and scales only, grown one add at a time with no reservation: at most
        // an eighth of spare capacity. The bound is a size, not a speed.
        //
        // An array counts the block the allocator gave it, which may be one an earlier test freed,
        // up to half again as large as asked. Each index is kept while the next is built, so such
        // blocks run out and one index gets the size it asked for.
        var built: [SimilarityIndex<String>] = []
        repeat {
            var index = SimilarityIndex<String>(method: "test", dimension: 768)
            for n in 0..<100_000 { try index.add("itm_01JD\(n)", vector) }
            built.append(index)
        } while built.count < 5 && built.allSatisfy { $0.vectorBytes >= 88_000_000 }
        #expect(built.contains { $0.vectorBytes < 88_000_000 })
    }
}
