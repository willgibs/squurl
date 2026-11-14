import Darwin
import Foundation
import Testing

@testable import SquurlIntelligence

/// Measures the whole index (vectors, scales, keys and key table) at 100,000 items, for two kinds
/// of key. Prints numbers and asserts nothing about speed, so it runs only when asked:
/// `SQUURL_INTELLIGENCE_BENCH=1 swift test -c release -Xswiftc -enable-testing
///  --package-path native --filter SimilarityBenchmark`
@Suite(
    .serialized,
    .enabled(if: ProcessInfo.processInfo.environment["SQUURL_INTELLIGENCE_BENCH"] == "1"))
struct SimilarityBenchmark {
    static let dimension = 768
    static let count = 100_000

    /// Bytes malloc has handed out and not had back, in every zone. The process footprint is no
    /// use here: it keeps counting freed buffers the allocator has not yet returned.
    static func liveBytes() -> Int {
        var stats = malloc_statistics_t()
        malloc_zone_statistics(nil, &stats)
        return Int(stats.size_in_use)
    }

    static func vectors() -> [ImageVector] {
        var rng = SplitMix64(seed: 7)
        var result: [ImageVector] = []
        result.reserveCapacity(count)
        for _ in 0..<count {
            var values = [Float](repeating: 0, count: dimension)
            for i in 0..<dimension { values[i] = Float.random(in: -1...1, using: &rng) }
            result.append(ImageVector(method: "bench", values: values)!)
        }
        return result
    }

    /// Builds the index with keys made inside the measured window, then times 50 queries.
    static func measure<Key: Hashable & Sendable>(
        _ label: String, reserve: Bool, key: (Int) -> Key
    ) throws {
        var pending = vectors()
        let before = liveBytes()
        var index = SimilarityIndex<Key>(method: "bench", dimension: dimension)
        if reserve { index.reserveCapacity(count) }
        for (n, vector) in pending.enumerated() { try index.add(key(n), vector) }
        let whole = liveBytes() - before
        let queries = (0..<50).map { pending[$0 * 1_997 % count] }
        pending.removeAll()

        let clock = ContinuousClock()
        var times: [Double] = []
        for query in queries {
            let start = clock.now
            let found = try index.nearest(to: query, k: 20)
            let elapsed = clock.now - start
            #expect(found.count == 20)
            times.append(
                Double(elapsed.components.seconds) * 1_000 + Double(elapsed.components.attoseconds)
                    / 1e15)
        }
        times.sort()
        var load = [Double](repeating: 0, count: 3)
        getloadavg(&load, 3)
        print(
            """
            [intelligence-bench] \(label) items=\(count) dim=\(dimension) reserve=\(reserve) \
            wholeIndexMB=\(Double(whole) / 1e6) vectorsMB=\(Double(index.vectorBytes) / 1e6) \
            keysMB=\(Double(whole - index.vectorBytes) / 1e6) \
            query_ms min=\(times.first!) median=\(times[times.count / 2]) max=\(times.last!) \
            cores=\(ProcessInfo.processInfo.activeProcessorCount) load=\(load[0])
            """)
    }

    @Test func integerKeysReserved() throws {
        // The store's integer row id, with the count known at load time.
        try Self.measure("int64-keys", reserve: true) { Int64($0) }
    }

    @Test(arguments: [false, true])
    func itemIDLengthStringKeys(reserve: Bool) throws {
        // 30-character keys, the length of an item id (too long for an inline String). Built in
        // pure Swift: `String(format:)` makes autoreleased NSStrings this loop never drains.
        try Self.measure("string30-keys", reserve: reserve) { n in
            let digits = String(n)
            return "itm_01JD" + String(repeating: "0", count: 22 - digits.count) + digits
        }
    }
}
