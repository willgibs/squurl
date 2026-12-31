import CoreGraphics
import Foundation
import ImageIO
import SquurlModels

/// Loads a saved picture, the original or a thumbnail ingest made of it. Either is treated as
/// untrusted: its declared size is checked before any decode, and it is read through ImageIO's
/// thumbnail path, which downsamples while reading.
public enum ImageInput {
    /// The longest edge any analysis sees. Ingest thumbnails are at most 1536 px.
    public static let maxEdge = 2048
    /// The largest declared pixel count accepted before decoding.
    public static let maxDeclaredPixels = 40_000_000

    public static func load(_ url: URL) throws(AnalysisFailure) -> CGImage {
        try bounded(try read(url, edge: maxEdge))
    }

    /// The picture as it is, what is clear in it clear, no longer than `edge` on its longer side.
    public static func read(_ url: URL, edge: Int) throws(AnalysisFailure) -> CGImage {
        // Local files only: ImageIO must never be handed a URL it could fetch.
        guard url.isFileURL else { throw AnalysisFailure(.unreadableImage, "not a file URL") }
        // ImageIO opens PDFs too, whatever they are called, and counts their pages when asked how many
        // pictures there are. A saved PDF is opened by ingest alone; what is read of it here is the
        // picture of its first page.
        guard !saysPDF(url) else { throw AnalysisFailure(.unreadableImage, "a PDF") }
        guard
            let source = CGImageSourceCreateWithURL(
                url as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary),
            CGImageSourceGetType(source) as String? != "com.adobe.pdf",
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
            kCGImageSourceThumbnailMaxPixelSize: min(max(width, height), edge),
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceShouldCache: false,
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
        else { throw AnalysisFailure(.unreadableImage, "could not decode") }
        return image
    }

    /// Whether the first kilobyte names a PDF, which may have a little junk before it.
    private static func saysPDF(_ url: URL) -> Bool {
        // Without waiting, for a pipe has nothing to say.
        let file = open(url.path, O_RDONLY | O_NONBLOCK | O_CLOEXEC)
        guard file >= 0 else { return false }
        defer { close(file) }
        var head = [UInt8](repeating: 0, count: 1024)
        let count = Foundation.read(file, &head, head.count)
        return count > 0 && Data(head.prefix(count)).range(of: Data("%PDF-".utf8)) != nil
    }

    /// Returns the image unchanged when it fits `maxEdge` and has no clear ground, otherwise an sRGB
    /// copy, scaled down and on its tile: Vision takes what is clear for black, so every black logo was
    /// a black picture to it, without a word and like every other.
    public static func bounded(_ image: CGImage) throws(AnalysisFailure) -> CGImage {
        let long = max(image.width, image.height)
        guard image.width > 0, image.height > 0 else {
            throw AnalysisFailure(.unreadableImage, "empty image")
        }
        let tile = ClearGround.behind(image)
        guard long > maxEdge || tile != nil else { return image }
        let scale = min(1, Double(maxEdge) / Double(long))
        let width = max(1, Int((Double(image.width) * scale).rounded()))
        let height = max(1, Int((Double(image.height) * scale).rounded()))
        guard let space = CGColorSpace(name: CGColorSpace.sRGB),
            let context = CGContext(
                data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
        else { throw AnalysisFailure(.unreadableImage, "could not allocate \(width)x\(height)") }
        let whole = CGRect(x: 0, y: 0, width: width, height: height)
        if let tile {
            context.setFillColor(tile.color)
            context.fill(whole)
        }
        context.interpolationQuality = .high
        context.draw(image, in: whole)
        guard let scaled = context.makeImage() else {
            throw AnalysisFailure(.unreadableImage, "could not downscale")
        }
        return scaled
    }
}
