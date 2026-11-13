import AVFoundation
import CoreGraphics
import Foundation
import ImageIO
import SquurlStore
import UniformTypeIdentifiers

/// Why ingest gave up on a file. `unreadable` is permanent: retrying will not help.
public enum IngestError: Error, Sendable, Equatable, CustomStringConvertible {
    case unreadable(String)
    case encodeFailed(String)

    public var description: String {
        switch self {
        case .unreadable(let reason): "unreadable: \(reason)"
        case .encodeFailed(let reason): "encode failed: \(reason)"
        }
    }

    var isPermanent: Bool {
        if case .unreadable = self { return true }
        return false
    }
}

/// What kind of preview a file can have.
public enum MediaClass: Sendable, Hashable {
    case image(animated: Bool)
    case video
    case pdf
    /// Stored as is, with no preview.
    case other
}

/// The result of looking inside a file.
public struct ProbeResult: Sendable, Hashable {
    public var mediaClass: MediaClass
    public var mime: String?
    public var byteSize: Int64
    /// Pixels, orientation applied (PDF: points of the first page).
    public var width: Int
    public var height: Int
    /// Seconds, video only.
    public var duration: Double?
    /// Frames in an image container (1 for a still).
    public var frameCount: Int
}

/// Detects a file's type from its contents (the extension is only a hint) and reads its size.
public enum MediaProbe {
    private static let animatedTypes: Set<String> = [
        "com.compuserve.gif", "org.webmproject.webp", "public.png", "public.avis",
        "public.heics",
    ]

    public static func probe(_ url: URL) async throws -> ProbeResult {
        let size = Int64(try url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0)
        let hint = UTType(filenameExtension: url.pathExtension.lowercased())

        if hint?.conforms(to: .pdf) == true || Self.hasPDFMagic(url) {
            if let result = pdf(url, size: size) { return result }
            if hint?.conforms(to: .pdf) == true { throw IngestError.unreadable("not a valid PDF") }
        }
        if hint?.conforms(to: .movie) == true || hint?.conforms(to: .video) == true {
            return try await video(url, size: size)
        }
        if let result = try image(url, size: size, expected: hint?.conforms(to: .image) == true) {
            return result
        }
        if hint == nil || hint?.conforms(to: .audiovisualContent) == true,
            let result = try? await video(url, size: size)
        {
            return result
        }
        return ProbeResult(
            mediaClass: .other, mime: hint?.preferredMIMEType ?? "application/octet-stream",
            byteSize: size, width: 0, height: 0, duration: nil, frameCount: 1)
    }

    // MARK: Images

    private static func image(_ url: URL, size: Int64, expected: Bool) throws -> ProbeResult? {
        let options = [kCGImageSourceShouldCache: false] as CFDictionary
        guard let source = CGImageSourceCreateWithURL(url as CFURL, options),
            let type = CGImageSourceGetType(source) as String?
        else {
            if expected { throw IngestError.unreadable("not a recognised image") }
            return nil
        }
        guard
            let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, options)
                as? [CFString: Any],
            let width = properties[kCGImagePropertyPixelWidth] as? Int,
            let height = properties[kCGImagePropertyPixelHeight] as? Int, width > 0, height > 0
        else { throw IngestError.unreadable("image header is damaged") }
        let orientation = properties[kCGImagePropertyOrientation] as? Int ?? 1
        let count = CGImageSourceGetCount(source)
        let animated = count > 1 && animatedTypes.contains(type)
        let (w, h) = orientation >= 5 ? (height, width) : (width, height)
        return ProbeResult(
            mediaClass: .image(animated: animated),
            mime: UTType(type)?.preferredMIMEType, byteSize: size, width: w, height: h,
            duration: nil, frameCount: count)
    }

    // MARK: PDF

    private static func hasPDFMagic(_ url: URL) -> Bool {
        guard let handle = try? FileHandle(forReadingFrom: url) else { return false }
        defer { try? handle.close() }
        // The header may be preceded by a little junk, within the first kilobyte.
        guard let head = try? handle.read(upToCount: 1024) else { return false }
        return head.range(of: Data("%PDF-".utf8)) != nil
    }

    static func pdfPageSize(_ url: URL) -> (CGPDFPage, CGSize)? {
        guard let document = CGPDFDocument(url as CFURL), document.numberOfPages > 0,
            !document.isEncrypted || document.unlockWithPassword(""),
            let page = document.page(at: 1)
        else { return nil }
        let rect = page.getBoxRect(.cropBox)
        let rotated = page.rotationAngle % 180 != 0
        let size = rotated ? CGSize(width: rect.height, height: rect.width) : rect.size
        guard size.width >= 1, size.height >= 1 else { return nil }
        return (page, size)
    }

    private static func pdf(_ url: URL, size: Int64) -> ProbeResult? {
        guard let (_, pageSize) = pdfPageSize(url) else { return nil }
        return ProbeResult(
            mediaClass: .pdf, mime: "application/pdf", byteSize: size,
            width: Int(pageSize.width.rounded()), height: Int(pageSize.height.rounded()),
            duration: nil, frameCount: 1)
    }

    // MARK: Video

    private static func video(_ url: URL, size: Int64) async throws -> ProbeResult {
        let asset = AVURLAsset(url: url)
        do {
            let tracks = try await asset.loadTracks(withMediaType: .video)
            guard let track = tracks.first else {
                // Readable, but audio only: keep it, with no preview.
                return ProbeResult(
                    mediaClass: .other,
                    mime: UTType(filenameExtension: url.pathExtension)?.preferredMIMEType,
                    byteSize: size, width: 0, height: 0, duration: nil, frameCount: 1)
            }
            let (natural, transform) = try await track.load(.naturalSize, .preferredTransform)
            let rect = CGRect(origin: .zero, size: natural).applying(transform)
            let duration = try await asset.load(.duration).seconds
            guard rect.width >= 1, rect.height >= 1 else {
                throw IngestError.unreadable("video has no picture size")
            }
            return ProbeResult(
                mediaClass: .video,
                mime: UTType(filenameExtension: url.pathExtension)?.preferredMIMEType
                    ?? "video/mp4",
                byteSize: size, width: Int(abs(rect.width).rounded()),
                height: Int(abs(rect.height).rounded()),
                duration: duration.isFinite ? duration : nil, frameCount: 1)
        } catch let error as IngestError {
            throw error
        } catch {
            throw IngestError.unreadable("not a playable video (\(error.localizedDescription))")
        }
    }
}
