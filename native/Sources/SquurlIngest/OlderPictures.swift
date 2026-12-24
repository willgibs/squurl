import CoreGraphics
import Foundation
import ImageIO
import SquurlModels

extension IngestPipeline {
    /// How a picture with a clear ground is to look, from its smallest preview; nil for every other.
    /// Most previews say in their header that they are opaque, and are not decoded.
    func clearAppearance(of id: ItemID) async -> Appearance? {
        guard let preview = layout.existing(id, .thumb256) else { return nil }
        return try? await IngestExecutor.run(limit: limit) {
            guard let (source, _) = MediaProbe.imageSource(preview),
                let header = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
                header[kCGImagePropertyHasAlpha] as? Bool == true
            else { return nil }
            let image = try Rendering.thumbnail(of: preview, maxPixel: 256)
            guard ClearGround.behind(image) != nil else { return nil }
            return AppearanceExtractor.extract(from: image)
        }
    }
}
