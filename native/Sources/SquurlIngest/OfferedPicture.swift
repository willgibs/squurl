import Foundation
import ImageIO
import SquurlModels
import SquurlStore
import UniformTypeIdentifiers

extension IngestWorker {
    /// The picture a page offers for sharing, as its link carries it: as it came when it is one a link
    /// carries, else drawn anew. Pages name whole photographs, and pictures that move. One too small to
    /// be anything but an icon is none.
    public nonisolated func offeredPicture(_ bytes: Data) async -> NewLinkPicture {
        let sent = await linkPicture(bytes)
        if case .failed = sent { return sent }
        if case .picture(_, let facts) = sent {
            if max(facts.width, facts.height) < API.Limits.visitPictureMinSide {
                return .unreadable
            }
            if bytes.count <= API.Limits.linkPictureMaxBytes { return sent }
        }
        do {
            let drawn = try await IngestExecutor.run(limit: configuration.decodeLimit) {
                try OfferedPicture.drawn(bytes)
            }
            return drawn.map { .picture($0, $1) } ?? .unreadable
        } catch let error as IngestError {
            if case .timedOut = error { return .failed }
            return .unreadable
        } catch {
            return .failed
        }
    }
}

enum OfferedPicture {
    /// The longest side of one that is drawn anew.
    static let maxSide = 2048
    /// The most pixels of one that is drawn: those of a large photograph. A person's own file may have
    /// many more, and a page is anybody's.
    static let maxPixels = 64_000_000
    /// The kinds of picture pages show. Whatever else ImageIO knows is left alone, though a person may
    /// save it.
    private static let types: Set<String> = [
        UTType.jpeg.identifier, UTType.png.identifier, UTType.gif.identifier,
        UTType.webP.identifier, "public.avif", "public.avis",
    ]

    /// Its first frame as a JPEG, or as a PNG where it is clear in places; nil for no picture. Blocking.
    static func drawn(_ bytes: Data) throws -> (Data, LinkPictureFacts)? {
        guard let (source, type) = MediaProbe.imageSource(bytes), types.contains(type),
            let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
            let width = properties[kCGImagePropertyPixelWidth] as? Int, width > 0,
            let height = properties[kCGImagePropertyPixelHeight] as? Int, height > 0,
            width <= maxPixels / height
        else { return nil }
        for side in [maxSide, maxSide / 2] {
            let image = try Rendering.normalized(
                Rendering.thumbnail(source, type: type, maxPixel: side))
            guard max(image.width, image.height) >= API.Limits.visitPictureMinSide else {
                return nil
            }
            let kinds: [(UTType, String, String)] =
                Rendering.hasAlpha(image)
                ? [(.png, "image/png", "png")] : [(.jpeg, "image/jpeg", "jpg")]
            for (kind, mime, ext) in kinds {
                let data = try encoded(image, as: kind)
                guard data.count <= API.Limits.linkPictureMaxBytes else { continue }
                return (
                    data,
                    LinkPictureFacts(
                        mime: mime, fileExtension: ext, width: image.width, height: image.height)
                )
            }
        }
        return nil
    }

    private static func encoded(_ image: CGImage, as type: UTType) throws -> Data {
        let data = NSMutableData()
        guard
            let destination = CGImageDestinationCreateWithData(
                data, type.identifier as CFString, 1, nil)
        else { throw IngestError.encodeFailed("no encoder for \(type.identifier)") }
        CGImageDestinationAddImage(
            destination, image,
            [kCGImageDestinationLossyCompressionQuality: 0.88] as CFDictionary)
        guard CGImageDestinationFinalize(destination) else {
            throw IngestError.encodeFailed("\(type.identifier) encoding failed")
        }
        return data as Data
    }
}
