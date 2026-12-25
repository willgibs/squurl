import CoreGraphics
import Dispatch
import Foundation
import ImageIO
import SquurlModels
import Synchronization

/// Turns a stored preview (HEIC, PNG, JPEG, a still of an animation) into the JPEG an agent
/// receives: sRGB, a clear ground filled (`ClearGround`), never enlarged unless a small part of it is
/// asked for (`PicturePart`), in memory only.
enum PreviewJPEG {
    /// The long edge of the core's preview files (`MediaVariant.thumb256` and `.thumb1536` in
    /// SquurlIngest, which this module cannot import; `PreviewTests` holds them equal).
    static let thumbnailEdge = 256
    static let largeEdge = 1536

    static let maxFileBytes = 8 * 1024 * 1024
    static let maxLongEdge = 1568
    static let maxJPEGBytes = 1024 * 1024
    static let quality = 0.8
    static let lowerQuality = 0.6
    static let deadline: Duration = .seconds(2)
    /// A file that claims more than this is refused before anything is decoded.
    static let maxClaimedEdge = 20_000
    static let maxClaimedPixels = 100_000_000

    struct JPEG: Sendable, Hashable {
        var data: Data
        var width: Int
        var height: Int
        /// Which part of the picture it is, when one was asked for.
        var shown: PicturePart.Shown?
    }

    enum Failure: Error, Sendable, Hashable {
        /// Not an image, cut short, or nothing ImageIO can read.
        case undecodable
        /// Claims dimensions past the limit, or stays over 1 MB at the lower quality.
        case tooLarge
        case timedOut
    }

    /// Converts on a queue of its own, off the Swift concurrency pool, and gives up after the
    /// deadline: a slow picture costs its own answer two seconds and blocks nothing else.
    static func convert(
        _ data: Data, part: PicturePart? = nil, within limit: Duration = deadline
    ) async -> Result<JPEG, Failure> {
        await race(within: limit) { encode(data, part: part) }
    }

    static func race(
        within limit: Duration, _ work: @escaping @Sendable () -> Result<JPEG, Failure>
    ) async -> Result<JPEG, Failure> {
        await withCheckedContinuation { continuation in
            let once = Once(continuation)
            // Work that waited past its deadline for a thread is dropped unstarted, so slow
            // pictures cannot leave a backlog of abandoned decodes behind them.
            queue.async { if once.isPending { once.finish(work()) } }
            let (seconds, attoseconds) = limit.components
            let nanos = Int(seconds) * 1_000_000_000 + Int(attoseconds / 1_000_000_000)
            // The deadline fires on a queue of its own: on the work queue it would wait behind
            // the very conversions it is meant to cut off.
            deadlines.asyncAfter(deadline: .now() + .nanoseconds(nanos)) {
                once.finish(.failure(.timedOut))
            }
        }
    }

    static let queue = DispatchQueue(
        label: "squurl.mcp.preview", qos: .userInitiated, attributes: .concurrent)

    static let deadlines = DispatchQueue(label: "squurl.mcp.preview.deadline", qos: .userInitiated)

    private final class Once: Sendable {
        let continuation: Mutex<CheckedContinuation<Result<JPEG, Failure>, Never>?>
        init(_ continuation: CheckedContinuation<Result<JPEG, Failure>, Never>) {
            self.continuation = Mutex(continuation)
        }
        var isPending: Bool { continuation.withLock { $0 != nil } }
        func finish(_ result: Result<JPEG, Failure>) {
            continuation.withLock { held in
                held?.resume(returning: result)
                held = nil
            }
        }
    }

    /// The conversion itself, synchronous.
    static func encode(_ data: Data, part: PicturePart? = nil) -> Result<JPEG, Failure> {
        let quiet = [kCGImageSourceShouldCache: false] as CFDictionary
        guard let source = CGImageSourceCreateWithData(data as CFData, quiet),
            CGImageSourceGetCount(source) > 0,
            CGImageSourceGetStatusAtIndex(source, 0) == .statusComplete,
            let type = CGImageSourceGetType(source) as String?,
            WholePicture.holds(data, type: type),
            let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, quiet)
                as? [CFString: Any],
            let width = properties[kCGImagePropertyPixelWidth] as? Int,
            let height = properties[kCGImagePropertyPixelHeight] as? Int, width > 0, height > 0
        else { return .failure(.undecodable) }
        guard max(width, height) <= maxClaimedEdge, width * height <= maxClaimedPixels else {
            return .failure(.tooLarge)
        }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceThumbnailMaxPixelSize: min(max(width, height), maxLongEdge),
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary),
            var flat = flattened(image)
        else { return .failure(.undecodable) }
        var shown: PicturePart.Shown?
        if let part {
            guard let drawn = part.drawn(from: flat) else { return .failure(.undecodable) }
            (flat, shown) = drawn
        }
        for quality in [quality, lowerQuality] {
            guard let jpeg = jpeg(flat, quality: quality) else { return .failure(.undecodable) }
            if jpeg.count <= maxJPEGBytes {
                return .success(
                    JPEG(data: jpeg, width: flat.width, height: flat.height, shown: shown))
            }
        }
        return .failure(.tooLarge)
    }

    /// Drawn into sRGB: wide-gamut colors are converted, and what is clear is filled with the tile the
    /// picture shows on, white for most.
    static func flattened(_ image: CGImage) -> CGImage? {
        guard let srgb = CGColorSpace(name: CGColorSpace.sRGB),
            let context = CGContext(
                data: nil, width: image.width, height: image.height, bitsPerComponent: 8,
                bytesPerRow: 0, space: srgb, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
        else { return nil }
        let rect = CGRect(x: 0, y: 0, width: image.width, height: image.height)
        context.setFillColor(ClearGround.tile(behind: image))
        context.fill(rect)
        context.draw(image, in: rect)
        return context.makeImage()
    }

    static func jpeg(_ image: CGImage, quality: Double) -> Data? {
        let out = NSMutableData()
        guard
            let destination = CGImageDestinationCreateWithData(
                out, "public.jpeg" as CFString, 1, nil)
        else { return nil }
        CGImageDestinationAddImage(
            destination, image,
            [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
        guard CGImageDestinationFinalize(destination) else { return nil }
        return out as Data
    }
}
