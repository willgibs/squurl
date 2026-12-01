import CoreGraphics
import Foundation
import Vision

/// A compact vector for one image: a unit-length feature print quantized to one signed byte per
/// component, plus the scale that turns a byte back into a value (`value = Float(byte) * scale`).
/// The scale makes the quantized vector itself unit length, so a vector is at distance 0 from
/// itself and the distance between two vectors is the exact cosine of their quantized forms.
/// 768 components take 772 bytes in memory; the stored form adds a header (see `bytes`).
public struct ImageVector: Sendable, Equatable, Hashable {
    /// The method that produced this; vectors of different methods are never compared.
    public let method: String
    public let scale: Float
    public let components: [Int8]

    public var dimension: Int { components.count }

    public init(method: String, scale: Float, components: [Int8]) {
        self.method = method
        self.scale = scale
        self.components = components
    }

    /// Normalizes `values` to unit length and quantizes them. Returns nil for an empty, zero or
    /// non-finite vector.
    public init?(method: String, values: [Float]) {
        guard !values.isEmpty, values.allSatisfy(\.isFinite) else { return nil }
        let norm = values.reduce(0.0) { $0 + Double($1) * Double($1) }.squareRoot()
        guard norm > 0 else { return nil }
        let unit = values.map { Double($0) / norm }
        let largest = unit.map(abs).max() ?? 0
        guard largest > 0 else { return nil }
        let step = largest / 127
        let components = unit.map { Int8(clamping: Int(($0 / step).rounded())) }
        // Rescale so the dequantized vector has unit length: rounding moved its length off 1.
        let length = components.reduce(0.0) { $0 + Double($1) * Double($1) }.squareRoot()
        self.init(method: method, scale: Float(1 / length), components: components)
    }

    /// The dequantized values.
    public var values: [Float] { components.map { Float($0) * scale } }

    /// Cosine distance, 0 for the same direction up to 2 for opposite. Nil when the methods or
    /// dimensions differ.
    public func distance(to other: ImageVector) -> Float? {
        guard method == other.method, dimension == other.dimension else { return nil }
        var dot: Int32 = 0
        for index in components.indices {
            dot &+= Int32(components[index]) * Int32(other.components[index])
        }
        return 1 - Float(dot) * scale * other.scale
    }

    /// Format byte at the start of the stored form.
    static let storageFormat: UInt8 = 1

    /// Storage form, self-describing so a blob is never read as a vector of another method or
    /// length: the format byte (1), the method's UTF-8 length (one byte) and bytes, the dimension
    /// as a little-endian UInt16, the scale as a little-endian Float32, then one byte per
    /// component. A 768-component Vision vector with its method takes 816 bytes.
    public var bytes: Data {
        let name = Array(method.utf8)
        precondition(name.count <= Int(UInt8.max), "method tag too long to store")
        precondition(components.count <= Int(UInt16.max), "too many components to store")
        var data = Data(capacity: 8 + name.count + components.count)
        data.append(Self.storageFormat)
        data.append(UInt8(name.count))
        data.append(contentsOf: name)
        withUnsafeBytes(of: UInt16(components.count).littleEndian) { data.append(contentsOf: $0) }
        withUnsafeBytes(of: scale.bitPattern.littleEndian) { data.append(contentsOf: $0) }
        components.withUnsafeBytes { data.append(contentsOf: $0) }
        return data
    }

    /// Reads the stored form. Nil for another format, a length that does not match the header,
    /// no components, or a scale that is not a positive finite number.
    public init?(bytes: Data) {
        let bytes = Array(bytes)
        guard bytes.count >= 2, bytes[0] == Self.storageFormat else { return nil }
        let nameEnd = 2 + Int(bytes[1])
        guard bytes.count >= nameEnd + 6,
            let method = String(validating: bytes[2..<nameEnd], as: UTF8.self)
        else { return nil }
        let dimension = Int(bytes[nameEnd]) | Int(bytes[nameEnd + 1]) << 8
        var bits: UInt32 = 0
        for shift in 0..<4 { bits |= UInt32(bytes[nameEnd + 2 + shift]) << (8 * shift) }
        let scale = Float(bitPattern: bits)
        let first = nameEnd + 6
        guard dimension > 0, bytes.count == first + dimension, scale.isFinite, scale > 0 else {
            return nil
        }
        self.init(
            method: method, scale: scale,
            components: bytes[first...].map { Int8(bitPattern: $0) })
    }

    /// Reads the stored form, nil unless it was made by `method`.
    public init?(method: String, bytes: Data) {
        guard let vector = ImageVector(bytes: bytes), vector.method == method else { return nil }
        self = vector
    }
}

/// Anything that turns an image into an `ImageVector`. The Vision one is the default.
public protocol ImageVectorizing: Sendable {
    var method: String { get }
    func vector(for image: CGImage) async throws -> ImageVector
}

/// Vision's image feature print (revision 2, 768 values, already about unit length), normalized
/// and quantized to bytes.
public struct VisionFeaturePrinter: ImageVectorizing {
    public static let method = "vision-featureprint/r2/scale-fill/i8/v2"
    public var method: String { Self.method }

    public init() {}

    public func vector(for image: CGImage) async throws -> ImageVector {
        let image = try ImageInput.bounded(image)
        var request = GenerateImageFeaturePrintRequest(.revision2)
        request.cropAndScaleAction = .scaleToFill
        let observation = try await VisionLane.run { try await request.perform(on: image) }
        let values: [Float]
        switch observation.elementType {
        case .float:
            values = observation.data.withUnsafeBytes { Array($0.bindMemory(to: Float.self)) }
        case .double:
            values = observation.data.withUnsafeBytes {
                $0.bindMemory(to: Double.self).map(Float.init)
            }
        @unknown default:
            throw AnalysisFailure(.failed, "unexpected feature print element type")
        }
        guard values.count == observation.elementCount,
            let vector = ImageVector(method: method, values: values)
        else { throw AnalysisFailure(.failed, "empty or invalid feature print") }
        return vector
    }
}
