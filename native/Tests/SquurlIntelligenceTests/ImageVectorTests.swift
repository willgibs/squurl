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
        var vectors: [String: ImageVector] = [:]
        for (key, image) in originals {
            let vector = try await printer.vector(for: image)
            #expect(vector.method == VisionFeaturePrinter.method)
            #expect(vector.dimension == 768)
            vectors[key] = vector
        }
        for key in ["dots", "shapes"] {
            let copy = Fixtures.resizedAndRecompressed(
                originals[key]!, scale: 0.55, quality: 0.6)
            let query = try await printer.vector(for: copy)
            let own = try #require(query.distance(to: vectors[key]!))
            for (other, vector) in vectors where other != key {
                #expect(own < (try #require(query.distance(to: vector))), "\(key) vs \(other)")
            }
        }
    }
}
