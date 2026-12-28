import CoreGraphics
import Foundation
import ImageIO
import SquurlModels
import SquurlStore
import UniformTypeIdentifiers

/// A picture somebody asks about and does not save. It is read from its bytes in memory, behind the
/// guards a saved one passes (`MediaProbe.imageSource`, `checkPixelBudget`, a thread of ingest's own
/// and its time limit), and leaves no file.
public struct AskedPicture: Sendable {
    /// As large as the preview the analysis of a saved picture reads, and made in the same way.
    public let image: CGImage
    /// A small copy to show, at most `API.Limits.likePreviewSide` on its longer side.
    public let preview: API.PicturePreview

    /// Nil for bytes no picture is read from. Blocking.
    init?(_ bytes: Data) throws {
        guard let (source, type) = MediaProbe.imageSource(bytes),
            MediaProbe.decodableTypes.contains(type), type != UTType.svg.identifier
        else { return nil }
        image = try Rendering.normalized(Rendering.thumbnail(source, type: type, maxPixel: 1536))
        let small = try Rendering.scaled(image, longEdge: API.Limits.likePreviewSide)
        let kind: UTType = Rendering.hasAlpha(small) ? .png : .jpeg
        preview = API.PicturePreview(
            mime: kind.preferredMIMEType ?? "image/jpeg",
            base64: try OfferedPicture.encoded(small, as: kind).base64EncodedString(),
            width: small.width, height: small.height)
    }
}

extension IngestWorker {
    /// A file's bytes, to ask about; nil for one of more than `API.Limits.likeFileMaxBytes`. A file that
    /// is in iCloud alone comes down first, so this too has only so much time.
    public nonisolated func askedFile(_ file: URL) async throws -> Data? {
        try await IngestExecutor.run(limit: configuration.decodeLimit, qos: .userInitiated) {
            try LibraryStore.bytes(of: file, most: API.Limits.likeFileMaxBytes)
        }
    }

    /// Nil for bytes no picture can be read from, and for a picture past the limits of a saved one.
    /// Throws when there was no answer in time.
    public nonisolated func askedPicture(_ bytes: Data) async throws -> AskedPicture? {
        do {
            // Somebody waits for the answer.
            return try await IngestExecutor.run(
                limit: configuration.decodeLimit, qos: .userInitiated
            ) { try AskedPicture(bytes) }
        } catch let error as IngestError {
            if case .timedOut = error { throw error }
            return nil
        }
    }
}
