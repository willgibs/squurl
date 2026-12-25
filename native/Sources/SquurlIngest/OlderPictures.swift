import CoreGraphics
import Foundation
import ImageIO
import SquurlModels

extension IngestPipeline {
    /// Nil for a preview that cannot be read. Throws when there was only no time: whoever asks notes
    /// what was looked at, and would never ask again. While a look at this one is still out, no other is
    /// begun.
    private func look<T: Sendable>(
        _ id: ItemID, _ work: @escaping @Sendable () throws -> T?
    ) async throws -> T? {
        guard let target = try await store.ingestTarget(id) else { return nil }
        let looks = looks.of(id, target)
        defer { looks.leave() }
        do {
            if looks.isOut {
                throw looks.verdict(Self.stillOut)
            }
            return try await IngestExecutor.$decodes.withValue(looks) {
                try await IngestExecutor.run(limit: limit, work)
            }
        } catch let error as IngestError where !error.hadNoTime { return nil }
    }

    /// How a picture with a clear ground is to look, from its smallest preview; nil for every other.
    /// Most previews say in their header that they are opaque, and are not decoded. Nil as well for one
    /// that iCloud has taken off this Mac: reading it would download it.
    func clearAppearance(of id: ItemID) async throws -> Appearance? {
        guard let preview = layout.existing(id, .thumb256), !store.isAway(preview) else {
            return nil
        }
        return try await look(id) {
            guard let (source, _) = MediaProbe.imageSource(preview),
                let header = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
                header[kCGImagePropertyHasAlpha] as? Bool == true
            else { return nil }
            let image = try Rendering.thumbnail(of: preview, maxPixel: 256)
            guard ClearGround.behind(image) != nil else { return nil }
            return AppearanceExtractor.extract(from: image)
        }
    }

    /// The vivid color of a picture that was read without one, from a preview: not the smallest, for
    /// what is thin or small has lost its color there to how a preview is stored. Nil as well where
    /// iCloud has taken all of them off this Mac: reading one would download it, and the same for
    /// every picture of the library.
    func vividSpot(of id: ItemID) async throws -> VividSpot? {
        let previews: [MediaVariant] = [.thumb768, .thumb1536, .thumb256]
        guard
            let preview = previews.lazy.compactMap({ layout.existing(id, $0) })
                .first(where: { !store.isAway($0) })
        else { return nil }
        return try await look(id) {
            AppearanceExtractor.vividSpot(
                in: try Rendering.thumbnail(of: preview, maxPixel: VividSpot.sampleEdge))
        }
    }
}
