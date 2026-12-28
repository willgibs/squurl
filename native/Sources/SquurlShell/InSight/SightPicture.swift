import AVFoundation
import ImageIO
import SquurlIngest
import SquurlModels
import UniformTypeIdentifiers

/// What a window in sight draws: a picture, read no larger than it is shown, or one that moves.
package final class SightPicture: Sendable {
    package enum Moves: Sendable, Equatable {
        case no
        /// A GIF, or a picture of more than one frame.
        case frames
        case video
    }

    let file: URL
    let moves: Moves
    /// In pixels, upright.
    package let size: CGSize
    /// A video's still, in place of `file`.
    private let still: URL

    private init(file: URL, still: URL, moves: Moves, size: CGSize) {
        (self.file, self.still, self.moves, self.size) = (file, still, moves, size)
    }

    /// The best file there is of `item` that a view of Squurl's may draw: the original, or the largest
    /// preview where that is one the Mac cannot read, or would take too much memory: such an original
    /// `resolver` does not give.
    static func of(_ item: API.Item, from resolver: any MediaResolver) async -> SightPicture? {
        func file(_ variant: String) async -> URL? {
            await resolver.resolve(MediaRef(id: item.id.rawValue, variant: variant))
        }
        let original = await file("original")
        let known = CGSize(width: item.width, height: item.height)
        if item.kind == .video {
            var still = await file("thumb1536")
            if still == nil { still = await file("thumb768") }
            guard let still, let drawn = measure(still) else { return nil }
            let plays = await canPlay(original)
            return SightPicture(
                file: original ?? still, still: still, moves: plays ? .video : .no,
                size: known.width > 0 && known.height > 0 ? known : drawn.size)
        }
        if let original, let drawn = measure(original) {
            return SightPicture(
                file: original, still: original, moves: drawn.frames > 1 ? .frames : .no,
                size: drawn.size)
        }
        for variant in ["thumb1536", "thumb768"] {
            if let preview = await file(variant), let drawn = measure(preview) {
                return SightPicture(file: preview, still: preview, moves: .no, size: drawn.size)
            }
        }
        return nil
    }

    private static func canPlay(_ file: URL?) async -> Bool {
        guard let file else { return false }
        return (try? await AVURLAsset(url: file).load(.isPlayable)) ?? false
    }

    /// How large a picture is, upright, and how many frames it has, by its header.
    private static func measure(_ file: URL) -> (size: CGSize, frames: Int)? {
        guard let (source, type) = MediaProbe.imageSource(file),
            let facts = CGImageSourceCopyPropertiesAtIndex(
                source, 0, [kCGImageSourceShouldCache: false] as CFDictionary) as? [CFString: Any],
            let width = facts[kCGImagePropertyPixelWidth] as? Double,
            let height = facts[kCGImagePropertyPixelHeight] as? Double, width > 0, height > 0
        else { return nil }
        let turned = (facts[kCGImagePropertyOrientation] as? Int ?? 1) >= 5
        // The pages of a TIFF and the pictures beside one in a HEIC are not frames.
        let moves = [UTType.gif, .png, .webP].map(\.identifier).contains(type)
        return (
            turned ? CGSize(width: height, height: width) : CGSize(width: width, height: height),
            moves ? CGImageSourceGetCount(source) : 1
        )
    }

    /// The picture with `edge` pixels along its longer side, or all it has. Not on the main thread.
    package func drawn(edge: Int) async -> CGImage? {
        let still = still
        return await Task.detached(priority: .userInitiated) {
            guard let (source, _) = MediaProbe.imageSource(still) else { return nil }
            let options: [CFString: Any] = [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceShouldCacheImmediately: true,
                kCGImageSourceThumbnailMaxPixelSize: max(edge, 1),
            ]
            return CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
        }.value
    }

    /// Whether a window of this many pixels would show more than was drawn for `edge`.
    func hasMore(than edge: Int, for wanted: Int) -> Bool {
        wanted > edge + edge / 8 && Int(max(size.width, size.height)) > edge
    }
}
