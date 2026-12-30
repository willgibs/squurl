import Accelerate
import Foundation

extension ImageVector {
    /// Adds the values of a stored vector (the form `bytes` writes) to `values`, read where they
    /// lie. False, with nothing added, for one of another method or length.
    public static func add(
        stored: UnsafeRawBufferPointer, method: String, dimension: Int, to values: inout [Float]
    ) -> Bool {
        let name = Array(method.utf8)
        let first = 2 + name.count + 6
        guard dimension > 0, stored.count == first + dimension, let base = stored.baseAddress,
            stored[0] == storageFormat, Int(stored[1]) == name.count,
            memcmp(base + 2, name, name.count) == 0
        else { return false }
        var scale = Float(
            bitPattern: UInt32(
                littleEndian: stored.loadUnaligned(fromByteOffset: first - 4, as: UInt32.self)))
        guard scale.isFinite, scale > 0 else { return false }
        let at = values.count
        values.append(contentsOf: repeatElement(0, count: dimension))
        values.withUnsafeMutableBufferPointer { values in
            guard let to = values.baseAddress else { return }
            let codes = (base + first).assumingMemoryBound(to: Int8.self)
            vDSP_vflt8(codes, 1, to + at, 1, vDSP_Length(dimension))
            vDSP_vsmul(to + at, 1, &scale, to + at, 1, vDSP_Length(dimension))
        }
        return true
    }

    /// Measures stored vectors (the form `bytes` writes) against this one, reading them where
    /// they lie: `items.similar` runs it over every candidate's stored bytes, so nothing is
    /// decoded or copied per candidate. The dot product is of whole numbers (bytes times bytes);
    /// Accelerate sums it in Float, which is exact here because no partial sum can pass 2^24
    /// (768 × 128 × 128 is 12,582,912, below 16,777,216, whatever order the products are added
    /// in), so the distance is exactly `distance(to:)`'s.
    public struct Measure: Sendable {
        public let method: String
        /// The stored form up to the scale: format, method and dimension. A stored vector that
        /// does not begin with exactly these bytes is of another method or length.
        private let header: [UInt8]
        private let scale: Float
        /// This vector's components as Float, for Accelerate.
        private let values: [Float]

        public init(_ vector: ImageVector) {
            let stored = Array(vector.bytes)
            method = vector.method
            header = Array(stored[..<(stored.count - vector.dimension - 4)])
            scale = vector.scale
            values = vector.components.map(Float.init)
        }

        /// The cosine distance to the vector stored in `stored`, as `distance(to:)` gives it; nil
        /// when the bytes are not a stored vector of this method and dimension, or their scale is
        /// not a positive finite number.
        public func distance(toStored stored: UnsafeRawBufferPointer) -> Float? {
            let dimension = values.count
            guard stored.count == header.count + 4 + dimension, let base = stored.baseAddress,
                memcmp(base, header, header.count) == 0
            else { return nil }
            let bits = stored.loadUnaligned(fromByteOffset: header.count, as: UInt32.self)
            let other = Float(bitPattern: UInt32(littleEndian: bits))
            guard other.isFinite, other > 0 else { return nil }
            let codes = (base + header.count + 4).assumingMemoryBound(to: Int8.self)
            let dot = withUnsafeTemporaryAllocation(of: Float.self, capacity: dimension) {
                widened -> Float in
                guard let widened = widened.baseAddress else { return 0 }
                vDSP_vflt8(codes, 1, widened, 1, vDSP_Length(dimension))
                var sum: Float = 0
                vDSP_dotpr(widened, 1, values, 1, &sum, vDSP_Length(dimension))
                return sum
            }
            return 1 - dot * scale * other
        }
    }
}
