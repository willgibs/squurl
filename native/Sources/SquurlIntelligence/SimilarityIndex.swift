import Accelerate
import Dispatch
import Foundation

/// One result of a nearest-neighbour query.
public struct Neighbor<Key: Hashable & Sendable>: Sendable, Equatable {
    public let key: Key
    /// Cosine distance, as `ImageVector.distance(to:)` computes it.
    public let distance: Float
}

/// Why the index refused a vector.
public enum SimilarityIndexError: Error, Sendable, Equatable {
    case methodMismatch(expected: String, got: String)
    case dimensionMismatch(expected: Int, got: Int)
    /// The scale is not a positive finite number, so every distance would be meaningless.
    case invalidScale
}

/// An in-memory index of image vectors for "find similar". It knows nothing about storage: it
/// takes keys and vectors and answers with keys and distances.
///
/// Memory at 100,000 items of 768 values: about 82 MB with Int64 keys and `reserveCapacity`,
/// about 92 MB with 30-character String keys. Prefer a small integer key and reserve the count.
///
/// Vectors sit packed in one byte array (one byte per component) with one scale each. A query is
/// a brute-force scan: blocks of rows are widened to Float with `vDSP_vflt8` and multiplied with
/// the query by `vDSP_mmul`, spread over the cores, each keeping its own best k.
public struct SimilarityIndex<Key: Hashable & Sendable>: Sendable {
    public let method: String
    public let dimension: Int

    private var codes: [Int8] = []
    private var scales: [Float] = []
    private var keys: [Key] = []
    private var slots: [Key: Int] = [:]

    /// Rows widened and multiplied at a time by one worker.
    static var blockRows: Int { 256 }

    public init(method: String, dimension: Int) {
        precondition(dimension > 0, "dimension must be positive")
        self.method = method
        self.dimension = dimension
    }

    public var count: Int { keys.count }
    public var isEmpty: Bool { keys.isEmpty }

    public func contains(_ key: Key) -> Bool { slots[key] != nil }

    /// Bytes held by the packed vectors and scales (keys and the key table not included).
    public var vectorBytes: Int { codes.capacity + scales.capacity * MemoryLayout<Float>.stride }

    public mutating func reserveCapacity(_ count: Int) {
        codes.reserveCapacity(count * dimension)
        scales.reserveCapacity(count)
        keys.reserveCapacity(count)
        slots.reserveCapacity(count)
    }

    /// Adds a vector, replacing any earlier one under the same key.
    public mutating func add(_ key: Key, _ vector: ImageVector) throws(SimilarityIndexError) {
        try check(vector)
        if let slot = slots[key] {
            codes.replaceSubrange(
                slot * dimension..<(slot + 1) * dimension, with: vector.components)
            scales[slot] = vector.scale
            return
        }
        if codes.count + dimension > codes.capacity {
            // Grow by an eighth, not the standard library's doubling, so a large index never
            // holds up to twice its vectors in spare capacity.
            let rows = keys.count + max(1_024, keys.count / 8)
            codes.reserveCapacity(rows * dimension)
            scales.reserveCapacity(rows)
        }
        slots[key] = keys.count
        keys.append(key)
        scales.append(vector.scale)
        codes.append(contentsOf: vector.components)
    }

    /// Removes a key. Returns false when it was not there. The last row moves into the gap.
    @discardableResult
    public mutating func remove(_ key: Key) -> Bool {
        guard let slot = slots.removeValue(forKey: key) else { return false }
        let last = keys.count - 1
        if slot != last {
            let moved = keys[last]
            keys[slot] = moved
            scales[slot] = scales[last]
            for offset in 0..<dimension {
                codes[slot * dimension + offset] = codes[last * dimension + offset]
            }
            slots[moved] = slot
        }
        keys.removeLast()
        scales.removeLast()
        codes.removeLast(dimension)
        return true
    }

    public mutating func removeAll() {
        codes.removeAll()
        scales.removeAll()
        keys.removeAll()
        slots.removeAll()
    }

    /// The stored vector for a key.
    public func vector(for key: Key) -> ImageVector? {
        guard let slot = slots[key] else { return nil }
        return ImageVector(
            method: method, scale: scales[slot],
            components: Array(codes[slot * dimension..<(slot + 1) * dimension]))
    }

    /// The `k` nearest stored items to a key's own vector, the key itself left out.
    public func nearest(toKey key: Key, k: Int) -> [Neighbor<Key>] {
        guard let vector = vector(for: key) else { return [] }
        return (try? nearest(to: vector, k: k, excluding: [key])) ?? []
    }

    /// The `k` nearest stored items to `vector`, closest first; ties go to the earlier row.
    public func nearest(
        to vector: ImageVector, k: Int, excluding excluded: Set<Key> = []
    ) throws(SimilarityIndexError) -> [Neighbor<Key>] {
        try check(vector)
        guard k > 0, !keys.isEmpty else { return [] }
        let k = min(k, keys.count)
        let skip = Set(excluded.compactMap { slots[$0] })
        let query = vector.values
        let rows = keys.count
        let dimension = self.dimension
        let blockRows = Self.blockRows
        let blocks = (rows + blockRows - 1) / blockRows
        let workers = max(1, min(blocks, ProcessInfo.processInfo.activeProcessorCount))
        let found = Results(workers: workers)

        codes.withUnsafeBufferPointer { codes in
            scales.withUnsafeBufferPointer { scales in
                query.withUnsafeBufferPointer { query in
                    let codes = UnsafeSendable(codes)
                    let scales = UnsafeSendable(scales)
                    let query = UnsafeSendable(query)
                    DispatchQueue.concurrentPerform(iterations: workers) { worker in
                        var best = TopK(k: k)
                        let widened = UnsafeMutablePointer<Float>.allocate(
                            capacity: blockRows * dimension)
                        let products = UnsafeMutablePointer<Float>.allocate(capacity: blockRows)
                        defer {
                            widened.deallocate()
                            products.deallocate()
                        }
                        var block = worker
                        while block < blocks {
                            let first = block * blockRows
                            let count = min(blockRows, rows - first)
                            let base = codes.value.baseAddress! + first * dimension
                            vDSP_vflt8(base, 1, widened, 1, vDSP_Length(count * dimension))
                            vDSP_mmul(
                                widened, 1, query.value.baseAddress!, 1, products, 1,
                                vDSP_Length(count), 1, vDSP_Length(dimension))
                            for row in 0..<count {
                                let slot = first + row
                                let distance = 1 - products[row] * scales.value[slot]
                                if best.accepts(distance), !skip.contains(slot) {
                                    best.insert(slot: slot, distance: distance)
                                }
                            }
                            block += workers
                        }
                        found.store(best, at: worker)
                    }
                }
            }
        }

        var merged = TopK(k: k)
        for part in found.all() {
            for entry in part.entries { merged.insert(slot: entry.slot, distance: entry.distance) }
        }
        return merged.entries.map { Neighbor(key: keys[$0.slot], distance: $0.distance) }
    }

    private func check(_ vector: ImageVector) throws(SimilarityIndexError) {
        guard vector.method == method else {
            throw .methodMismatch(expected: method, got: vector.method)
        }
        guard vector.dimension == dimension else {
            throw .dimensionMismatch(expected: dimension, got: vector.dimension)
        }
        guard vector.scale.isFinite, vector.scale > 0 else { throw .invalidScale }
    }
}

/// The best k so far, kept sorted (distance, then slot) by insertion; k is small.
struct TopK: Sendable {
    struct Entry: Sendable {
        let slot: Int
        let distance: Float
    }

    let k: Int
    private(set) var entries: [Entry] = []

    init(k: Int) {
        self.k = k
        entries.reserveCapacity(k + 1)
    }

    func accepts(_ distance: Float) -> Bool {
        entries.count < k || distance <= entries[entries.count - 1].distance
    }

    mutating func insert(slot: Int, distance: Float) {
        guard !distance.isNaN else { return }
        var index = entries.count
        while index > 0 {
            let previous = entries[index - 1]
            if previous.distance < distance
                || (previous.distance == distance && previous.slot < slot)
            {
                break
            }
            index -= 1
        }
        guard index < k else { return }
        entries.insert(Entry(slot: slot, distance: distance), at: index)
        if entries.count > k { entries.removeLast() }
    }
}

/// Per-worker results, each written once by its own worker.
private final class Results: @unchecked Sendable {
    private var parts: [TopK?]
    private let lock = NSLock()

    init(workers: Int) { parts = Array(repeating: nil, count: workers) }

    func store(_ part: TopK, at index: Int) {
        lock.withLock { parts[index] = part }
    }

    func all() -> [TopK] { lock.withLock { parts.compactMap { $0 } } }
}

/// Read-only buffers shared with the workers for the length of one query.
private struct UnsafeSendable<T>: @unchecked Sendable {
    let value: T
    init(_ value: T) { self.value = value }
}
