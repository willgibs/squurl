import CoreGraphics
import Foundation
import ImageIO

/// Loads the safe thumbnail that ingest already made. Originals never come here. The thumbnail is
/// still treated as untrusted: its declared size is checked before any decode, and it is read
/// through ImageIO's thumbnail path, which downsamples while reading.
public enum ImageInput {
    /// The longest edge any analysis sees. Ingest thumbnails are at most 1536 px.
    public static let maxEdge = 2048
    /// The largest declared pixel count accepted before decoding.
    public static let maxDeclaredPixels = 40_000_000

    public static func load(_ url: URL) throws(AnalysisFailure) -> CGImage {
        // Local files only: ImageIO must never be handed a URL it could fetch.
        guard url.isFileURL else { throw AnalysisFailure(.unreadableImage, "not a file URL") }
        guard
            let source = CGImageSourceCreateWithURL(
                url as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary),
            CGImageSourceGetCount(source) > 0,
            let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil)
                as? [CFString: Any],
            let width = properties[kCGImagePropertyPixelWidth] as? Int,
            let height = properties[kCGImagePropertyPixelHeight] as? Int,
            width > 0, height > 0
        else { throw AnalysisFailure(.unreadableImage, "not a readable image") }
        guard width.multipliedReportingOverflow(by: height).partialValue <= maxDeclaredPixels,
            width <= 100_000, height <= 100_000
        else {
            throw AnalysisFailure(.unreadableImage, "declared size \(width)x\(height) too large")
        }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: min(max(width, height), maxEdge),
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceShouldCache: false,
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
        else { throw AnalysisFailure(.unreadableImage, "could not decode") }
        return image
    }

    /// Returns the image unchanged when it fits `maxEdge`, otherwise a downscaled sRGB copy.
    public static func bounded(_ image: CGImage) throws(AnalysisFailure) -> CGImage {
        let long = max(image.width, image.height)
        guard image.width > 0, image.height > 0 else {
            throw AnalysisFailure(.unreadableImage, "empty image")
        }
        guard long > maxEdge else { return image }
        let scale = Double(maxEdge) / Double(long)
        let width = max(1, Int((Double(image.width) * scale).rounded()))
        let height = max(1, Int((Double(image.height) * scale).rounded()))
        guard let space = CGColorSpace(name: CGColorSpace.sRGB),
            let context = CGContext(
                data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
        else { throw AnalysisFailure(.unreadableImage, "could not allocate \(width)x\(height)") }
        context.interpolationQuality = .high
        context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        guard let scaled = context.makeImage() else {
            throw AnalysisFailure(.unreadableImage, "could not downscale")
        }
        return scaled
    }
}
