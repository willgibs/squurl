import CoreGraphics
import Foundation
import Vision

/// A compact vector for one image: a unit-length feature print quantized to one signed byte per
/// component, plus the scale that turns a byte back into a value (`value = Float(byte) * scale`).
/// 768 components take 772 bytes.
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
        let scale = largest / 127
        self.init(
            method: method, scale: Float(scale),
            components: unit.map { Int8(clamping: Int(($0 / scale).rounded())) })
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

    /// Storage form: the scale as a little-endian Float32, then one byte per component.
    public var bytes: Data {
        var data = Data(capacity: 4 + components.count)
        withUnsafeBytes(of: scale.bitPattern.littleEndian) { data.append(contentsOf: $0) }
        components.withUnsafeBytes { data.append(contentsOf: $0) }
        return data
    }

    /// Reads the storage form. Nil when the data is too short or the scale is not finite.
    public init?(method: String, bytes: Data) {
        guard bytes.count > 4 else { return nil }
        var bits: UInt32 = 0
        for (shift, byte) in bytes.prefix(4).enumerated() { bits |= UInt32(byte) << (8 * shift) }
        let scale = Float(bitPattern: bits)
        guard scale.isFinite, scale > 0 else { return nil }
        self.init(
            method: method, scale: scale,
            components: bytes.dropFirst(4).map { Int8(bitPattern: $0) })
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
    public static let method = "vision-featureprint/r2/scale-fill/i8/v1"
    public var method: String { Self.method }

    public init() {}

    public func vector(for image: CGImage) async throws -> ImageVector {
        let image = try ImageInput.bounded(image)
        var request = GenerateImageFeaturePrintRequest(.revision2)
        request.cropAndScaleAction = .scaleToFill
        let observation = try await request.perform(on: image)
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
