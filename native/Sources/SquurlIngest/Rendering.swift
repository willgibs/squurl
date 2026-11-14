import AVFoundation
import CoreGraphics
import Darwin
import Foundation
import ImageIO
import SquurlModels
import UniformTypeIdentifiers

/// Decoding and scaling. Images go through ImageIO's thumbnail path, which downsamples while
/// decoding (JPEG by DCT scaling, others row by row), so a 100-megapixel file is never held
/// whole in memory.
enum Rendering {
    /// Decodes the first frame no larger than `maxPixel` on its long edge, never upscaled,
    /// with orientation applied. Blocking.
    static func thumbnail(of url: URL, maxPixel: Int) throws -> CGImage {
        guard
            let source = CGImageSourceCreateWithURL(
                url as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary),
            let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil)
                as? [CFString: Any],
            let width = properties[kCGImagePropertyPixelWidth] as? Int,
            let height = properties[kCGImagePropertyPixelHeight] as? Int, width > 0, height > 0
        else { throw IngestError.unreadable("image header is damaged") }
        let target = min(maxPixel, max(width, height))
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: target,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceShouldCache: false,
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
        else { throw IngestError.unreadable("image data cannot be decoded") }
        return image
    }

    /// The first page of a PDF on white, with its long edge at `longEdge` pixels (vector art
    /// has no native pixel size, so it is rendered to the size asked for).
    static func pdfPage(of url: URL, longEdge: Int) throws -> CGImage {
        guard let (page, size) = MediaProbe.pdfPageSize(url) else {
            throw IngestError.unreadable("not a valid PDF")
        }
        let scale = Double(longEdge) / Double(max(size.width, size.height))
        let width = max(1, Int((size.width * scale).rounded()))
        let height = max(1, Int((size.height * scale).rounded()))
        guard let context = bitmapContext(width: width, height: height, space: srgb) else {
            throw IngestError.encodeFailed("cannot allocate \(width)x\(height) bitmap")
        }
        context.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        context.interpolationQuality = .high
        let transform = page.getDrawingTransform(
            .cropBox, rect: CGRect(x: 0, y: 0, width: width, height: height), rotate: 0,
            preserveAspectRatio: true)
        context.concatenate(transform)
        context.drawPDFPage(page)
        guard let image = context.makeImage() else {
            throw IngestError.encodeFailed("PDF render failed")
        }
        return image
    }

    /// A representative frame, oriented, at most `maxPixel` on its long edge.
    static func videoFrame(of url: URL, duration: Double?, maxPixel: Int) async throws -> CGImage {
        let asset = AVURLAsset(url: url)
        let generator = AVAssetImageGenerator(asset: asset)
        generator.appliesPreferredTrackTransform = true
        generator.maximumSize = CGSize(width: maxPixel, height: maxPixel)
        generator.requestedTimeToleranceBefore = .positiveInfinity
        generator.requestedTimeToleranceAfter = .positiveInfinity
        // A moment in, so a fade from black is not the poster.
        let moment = min(1.0, (duration ?? 0) * 0.1)
        for seconds in [moment, 0] {
            if let result = try? await generator.image(
                at: CMTime(seconds: seconds, preferredTimescale: 600))
            {
                return result.image
            }
        }
        throw IngestError.unreadable("no video frame can be decoded")
    }

    /// Scales down so the long edge is `longEdge`. Returns the image itself if it is already
    /// that small (never upscales).
    static func scaled(_ image: CGImage, longEdge: Int) throws -> CGImage {
        let long = max(image.width, image.height)
        guard long > longEdge else { return image }
        let scale = Double(longEdge) / Double(long)
        let width = max(1, Int((Double(image.width) * scale).rounded()))
        let height = max(1, Int((Double(image.height) * scale).rounded()))
        let space = image.colorSpace.flatMap { $0.model == .rgb ? $0 : nil } ?? srgb
        guard let context = bitmapContext(width: width, height: height, space: space) else {
            throw IngestError.encodeFailed("cannot allocate \(width)x\(height) bitmap")
        }
        context.interpolationQuality = .high
        context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        guard let result = context.makeImage() else {
            throw IngestError.encodeFailed("resize failed")
        }
        return result
    }

    static let srgb = CGColorSpace(name: CGColorSpace.sRGB)!

    static func bitmapContext(width: Int, height: Int, space: CGColorSpace) -> CGContext? {
        CGContext(
            data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
            space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
    }

    static func hasAlpha(_ image: CGImage) -> Bool {
        switch image.alphaInfo {
        case .none, .noneSkipFirst, .noneSkipLast: false
        default: true
        }
    }
}

/// Writes derived images: HEIC, or JPEG when HEIC encoding is unavailable or fails.
enum DerivedEncoder {
    static let heicAvailable: Bool = {
        let types = CGImageDestinationCopyTypeIdentifiers() as? [String] ?? []
        return types.contains(UTType.heic.identifier)
    }()

    /// Writes atomically (a temporary file in `derived/.tmp/`, then rename into the item's
    /// folder) and returns the extension used. Any other extension of the same variant is the
    /// caller's to remove.
    static func write(
        _ image: CGImage, layout: DerivedLayout, id: ItemID, variant: MediaVariant,
        quality: Double, forceJPEG: Bool = false
    ) throws -> String {
        let folder = try layout.prepareFolder(for: id)
        let temporaries = try layout.prepareTemporaryFolder()
        let base = folder.appending(path: variant.rawValue)
        if heicAvailable, !forceJPEG,
            (try? encode(
                image, as: .heic, ext: "heic", base: base, temporaries: temporaries,
                quality: quality)) != nil
        {
            return "heic"
        }
        let flat = Rendering.hasAlpha(image) ? (try? flattened(image)) ?? image : image
        try encode(
            flat, as: .jpeg, ext: "jpg", base: base, temporaries: temporaries, quality: quality)
        return "jpg"
    }

    @discardableResult
    private static func encode(
        _ image: CGImage, as type: UTType, ext: String, base: URL, temporaries: URL,
        quality: Double
    ) throws -> Bool {
        let final = base.appendingPathExtension(ext)
        let temporary = temporaries.appending(path: "\(UUID().uuidString).\(ext)")
        defer { try? FileManager.default.removeItem(at: temporary) }
        guard
            let destination = CGImageDestinationCreateWithURL(
                temporary as CFURL, type.identifier as CFString, 1, nil)
        else { throw IngestError.encodeFailed("no \(ext) encoder") }
        CGImageDestinationAddImage(
            destination, image,
            [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
        guard CGImageDestinationFinalize(destination) else {
            throw IngestError.encodeFailed("\(ext) encoding failed")
        }
        guard rename(temporary.path, final.path) == 0 else {
            throw IngestError.encodeFailed("cannot move file into place (errno \(errno))")
        }
        return true
    }

    /// JPEG has no alpha: composite onto white.
    private static func flattened(_ image: CGImage) throws -> CGImage {
        guard
            let context = Rendering.bitmapContext(
                width: image.width, height: image.height, space: Rendering.srgb)
        else { throw IngestError.encodeFailed("cannot flatten") }
        let rect = CGRect(x: 0, y: 0, width: image.width, height: image.height)
        context.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
        context.fill(rect)
        context.draw(image, in: rect)
        guard let result = context.makeImage() else { throw IngestError.encodeFailed("flatten") }
        return result
    }
}

/// Runs blocking image work on a utility-priority queue, so decoding never holds one of the few
/// cooperative-pool threads.
enum IngestExecutor {
    private static let queue = DispatchQueue(
        label: "squurl.ingest.work", qos: .utility, attributes: .concurrent)

    static func run<T: Sendable>(_ body: @escaping @Sendable () throws -> T) async throws -> T {
        try await withCheckedThrowingContinuation { continuation in
            queue.async { continuation.resume(with: Result { try autoreleasepool { try body() } }) }
        }
    }
}
