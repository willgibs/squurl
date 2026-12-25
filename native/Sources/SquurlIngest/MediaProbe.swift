import AVFoundation
import CoreGraphics
import Foundation
import ImageIO
import SquurlModels
import SquurlStore
import UniformTypeIdentifiers

/// Why a step of ingest came to nothing. `unreadable` is what the file is, and trying again will not
/// help. Every other says nothing of the file: it is tried again, soon and then later
/// (`LaterTries`).
public enum IngestError: Error, Sendable, Equatable, CustomStringConvertible {
    case unreadable(String)
    case encodeFailed(String)
    case timedOut(Duration)
    /// The Mac could not see to it just now.
    case notNow(String)
    /// What macOS plays videos with ended while it was at work on this one: because of it, or of another.
    case playerEnded
    /// The library's disk is full. Once there is room again it is not.
    case noRoom

    public var description: String {
        switch self {
        case .unreadable(let reason): "unreadable: \(reason)"
        case .encodeFailed(let reason): "encode failed: \(reason)"
        case .timedOut(let limit): "decoding took longer than \(limit)"
        case .notNow(let reason): "not done: \(reason)"
        case .playerEnded: "not done: what plays videos ended"
        case .noRoom: "not done: the disk is full"
        }
    }

    var isPermanent: Bool {
        if case .unreadable = self { return true }
        return false
    }

    /// Whether nobody came to look at the file, or could not keep what was seen: it can be whatever it
    /// seems to be.
    public var hadNoTime: Bool {
        switch self {
        case .timedOut, .notNow, .playerEnded, .noRoom: true
        case .unreadable, .encodeFailed: false
        }
    }
}

/// What kind of preview a file can have.
public enum MediaClass: Sendable, Hashable {
    case image(animated: Bool)
    case video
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

    /// Images whose decoders read a row or a tile at a time and make it small as they go (measured: a
    /// 100-megapixel PNG, JPEG, HEIC or TIFF in about 100 MB, a progressive JPEG too). Others (BMP,
    /// GIF, WebP, ICO, PSD...) decode whole, so they get a much lower ceiling: a tiny file can declare
    /// enormous dimensions.
    static let streamingTypes: Set<String> = [
        "public.jpeg", "public.png", "public.heic", "public.heif", "public.avif", "public.tiff",
    ]
    /// Images that can be made of tiles.
    private static let tiledTypes: Set<String> = [
        "public.heic", "public.heif", "public.avif", "public.tiff",
    ]
    /// Pixel ceilings (width x height). Above them the file is kept, marked failed, never
    /// decoded. The streaming ceiling bounds time, the other one memory (64 MP is 256 MB and more).
    static let streamingPixelLimit = 1_000_000_000
    static let wholeDecodePixelLimit = 64_000_000

    /// Refuses a decode whose declared size is past the ceiling for its type, or that has to hold too
    /// much of it at once (`heldAtOnce`). `properties` are ImageIO's, from the file's header.
    static func checkPixelBudget(
        type: String, width: Int, height: Int, properties: [CFString: Any] = [:]
    ) throws {
        func isWithin(_ limit: Int, _ width: Int, _ height: Int) -> Bool {
            let (pixels, overflow) = width.multipliedReportingOverflow(by: height)
            return !overflow && pixels <= limit
        }
        let limit =
            streamingTypes.contains(type) ? streamingPixelLimit : wholeDecodePixelLimit
        let held = heldAtOnce(type, width, height, properties)
        guard isWithin(limit, width, height),
            held.map({ isWithin(wholeDecodePixelLimit, $0.width, $0.height) }) ?? true
        else {
            throw IngestError.unreadable("image too large to preview (\(width)x\(height))")
        }
    }

    /// The part of an image that its decoder has in memory at once, where that is more than some rows:
    /// all of an interlaced PNG, whose every row comes in pieces from first to last (measured: 4 bytes
    /// a pixel), and one tile of an image made of tiles. A HEIC or an AVIF in one piece is a single
    /// tile (measured: 6 bytes a pixel).
    private static func heldAtOnce(
        _ type: String, _ width: Int, _ height: Int, _ properties: [CFString: Any]
    ) -> (width: Int, height: Int)? {
        if type == UTType.png.identifier {
            let png = properties[kCGImagePropertyPNGDictionary] as? [CFString: Any]
            let kind = png?[kCGImagePropertyPNGInterlaceType] as? Int ?? 0
            return kind == 0 ? nil : (width, height)
        }
        // In a JPEG these are notes, copied from the file it was made from, as in a PNG.
        guard tiledTypes.contains(type) else { return nil }
        let tiles = properties[kCGImagePropertyTIFFDictionary] as? [CFString: Any]
        guard let tile = tiles?[kCGImagePropertyTIFFTileWidth] as? Int,
            let length = tiles?[kCGImagePropertyTIFFTileLength] as? Int
        else { return nil }
        return (tile, length)
    }

    /// Whether a picture is one that no preview is made of because of its size (`checkPixelBudget`), by
    /// its header. A view of ours would need the same memory for it. False for what is no picture, and
    /// when the header was not read in time.
    public static func isTooLargeToShow(_ url: URL) async -> Bool {
        // Somebody waits for the picture.
        let tooLarge = try? await IngestExecutor.run(limit: .seconds(5), qos: .userInitiated) {
            guard let (source, type) = imageSource(url),
                let properties = CGImageSourceCopyPropertiesAtIndex(
                    source, 0, [kCGImageSourceShouldCache: false] as CFDictionary)
                    as? [CFString: Any],
                let width = properties[kCGImagePropertyPixelWidth] as? Int,
                let height = properties[kCGImagePropertyPixelHeight] as? Int
            else { return false }
            do {
                try checkPixelBudget(
                    type: type, width: width, height: height, properties: properties)
                return false
            } catch { return true }
        }
        return tooLarge ?? false
    }

    /// Types ImageIO can decode.
    static let decodableTypes = Set(CGImageSourceCopyTypeIdentifiers() as? [String] ?? [])

    /// Content first, the extension only as a hint: an image is recognised by its bytes
    /// whatever its name; a file named as an image or video that is neither fails; anything
    /// else (SVG, HTML, text, archives) is stored with no preview and never handed to a
    /// decoder it was not made for. Each decoder runs off the cooperative pool, within `limit`.
    ///
    /// Never for a PDF, which `PDFReader` alone reads: here one is a file like any other.
    /// `qos`: higher for what somebody waits for.
    public static func probe(
        _ url: URL, limit: Duration = .seconds(60), qos: DispatchQoS? = nil
    ) async throws -> ProbeResult {
        let size = Int64(try url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0)
        let hint = UTType(filenameExtension: url.pathExtension.lowercased())
        let namedImage =
            hint.map { $0.conforms(to: .image) && decodableTypes.contains($0.identifier) }
            ?? false
        let namedVideo =
            hint?.conforms(to: .movie) == true || hint?.conforms(to: .video) == true
        // A container the system may have no movie type for (mkv) is tried as a video but
        // kept when nothing here can read it: the item is a video by its name.
        let container = VideoContainers.names(url.pathExtension)
        let mayBeVideo =
            namedVideo || container || hint == nil
            || hint?.conforms(to: .audiovisualContent) == true

        if let result = try await IngestExecutor.run(
            limit: limit, qos: qos,
            {
                try checkOpens(url)
                return try image(url, size: size)
            })
        {
            return result
        }
        if mayBeVideo || namedImage {
            do {
                return try await IngestExecutor.deadline(limit: limit) {
                    try await video(url, size: size)
                }
            } catch let error as IngestError {
                // A file named as a video that will not play fails; a mislabelled image says
                // so below; unnamed content no decoder knows is kept without a preview.
                if error.hadNoTime { throw error }
                if namedVideo { throw error }
            }
        }
        if namedImage { throw IngestError.unreadable("not a recognized image") }
        return ProbeResult(
            mediaClass: .other,
            mime: VideoContainers.mime(forExtension: url.pathExtension, type: hint)
                ?? "application/octet-stream",
            byteSize: size, width: 0, height: 0, duration: nil, frameCount: 1)
    }

    // MARK: What shows

    /// Whether a file that begins with `head` has a picture in the library: what the pipeline makes
    /// one of, by the same looks, before the library has it. And every video, whether or not one can
    /// be made: nothing here reads them all, and its card says when it cannot be played.
    static func shows(_ url: URL, head: Data) -> Bool {
        if beginsPDF(head) || imageSource(url) != nil { return true }
        let ext = url.pathExtension.lowercased()
        let type = UTType(filenameExtension: ext)
        // Drawn by the helper. (A compressed one, .svgz, is not.)
        if type?.conforms(to: .svg) == true { return beginsMarkup(head) }
        let isVideo =
            VideoContainers.names(ext) || type?.conforms(to: .movie) == true
            || type?.conforms(to: .video) == true
        // Text can bear a video's ending, as TypeScript does (.ts). No video begins as text.
        return isVideo && head.contains(0)
    }

    /// Byte order marks and white space.
    private static let beforeMarkup: Set<UInt8> = [
        0xEF, 0xBB, 0xBF, 0xFE, 0xFF, 0x00, 0x20, 0x09, 0x0A, 0x0D,
    ]

    // MARK: Images

    /// Width and height from an image's header alone (nothing is decoded), orientation
    /// applied, so an add can lay the item out at once. Nil for anything that is not an image
    /// ImageIO knows, a damaged header, a size past the pixel budget or a read that outlasts
    /// `limit`; the worker's full probe fills those in later.
    /// `qos`: higher for what must not wait behind the previews.
    public static func imageHeaderSize(
        _ url: URL, limit: Duration = .seconds(2), qos: DispatchQoS = .utility
    ) async -> (width: Int, height: Int)? {
        guard
            let result = try? await IngestExecutor.run(
                limit: limit, qos: qos, { try image(url, size: 0) }),
            case .image = result.mediaClass
        else { return nil }
        return (result.width, result.height)
    }

    /// The size of a video as it is played, from its tracks alone. Nil for what does not play here, or
    /// does not answer within `limit`.
    static func videoSize(_ url: URL, limit: Duration) async -> (width: Int, height: Int)? {
        let type = UTType(filenameExtension: url.pathExtension)
        guard
            type?.conforms(to: .movie) == true || type?.conforms(to: .video) == true
                || VideoContainers.names(url.pathExtension),
            let result = try? await IngestExecutor.deadline(
                limit: limit, { try await video(url, size: 0) }),
            result.mediaClass == .video
        else { return nil }
        return (result.width, result.height)
    }

    /// The kinds of picture a link can carry, by what their bytes are.
    private static let linkPictureTypes: [String: (mime: String, ext: String)] = [
        UTType.png.identifier: ("image/png", "png"), UTType.jpeg.identifier: ("image/jpeg", "jpg"),
        UTType.webP.identifier: ("image/webp", "webp"),
    ]

    /// What a picture sent with a link is, from its header; nil for bytes a link cannot carry:
    /// another kind of file, one that moves, one too large. Throws when it was not told in time.
    static func linkPicture(_ bytes: Data, limit: Duration) async throws -> LinkPictureFacts? {
        // Somebody waits for the link.
        try await IngestExecutor.run(limit: limit, qos: .userInitiated) {
            let options = [kCGImageSourceShouldCache: false] as CFDictionary
            guard let source = CGImageSourceCreateWithData(bytes as CFData, options),
                let type = CGImageSourceGetType(source) as String?,
                let known = linkPictureTypes[type], CGImageSourceGetCount(source) == 1,
                let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, options)
                    as? [CFString: Any],
                let width = properties[kCGImagePropertyPixelWidth] as? Int,
                let height = properties[kCGImagePropertyPixelHeight] as? Int,
                min(width, height) > 0,
                max(width, height) <= API.Limits.linkPictureMaxSide
            else { return nil }
            let turned = (properties[kCGImagePropertyOrientation] as? Int ?? 1) >= 5
            return LinkPictureFacts(
                mime: known.mime, fileExtension: known.ext, width: turned ? height : width,
                height: turned ? width : height)
        }
    }

    /// ImageIO's reader for a file, with its type; nil for bytes it does not know and for a PDF.
    /// ImageIO opens those too, and a saved PDF is read by `PDFReader` alone: one that begins
    /// as a PDF does never gets to it, and one it takes for a PDF all the same is let go unread.
    public static func imageSource(_ url: URL) -> (source: CGImageSource, type: String)? {
        guard let handle = try? FileHandle(forReadingFrom: url) else { return nil }
        let head = try? handle.read(upToCount: 5)
        try? handle.close()
        let options = [kCGImageSourceShouldCache: false] as CFDictionary
        guard head != Data("%PDF-".utf8),
            let source = CGImageSourceCreateWithURL(url as CFURL, options),
            let type = CGImageSourceGetType(source) as String?, type != UTType.pdf.identifier
        else { return nil }
        return (source, type)
    }

    /// The same for bytes that were read already.
    public static func imageSource(_ bytes: Data) -> (source: CGImageSource, type: String)? {
        let options = [kCGImageSourceShouldCache: false] as CFDictionary
        guard !bytes.starts(with: Data("%PDF-".utf8)),
            let source = CGImageSourceCreateWithData(bytes as CFData, options),
            let type = CGImageSourceGetType(source) as String?, type != UTType.pdf.identifier
        else { return nil }
        return (source, type)
    }

    /// Nil when the bytes are not an image ImageIO knows.
    private static func image(_ url: URL, size: Int64) throws -> ProbeResult? {
        let options = [kCGImageSourceShouldCache: false] as CFDictionary
        guard let (source, type) = imageSource(url) else { return nil }
        guard
            let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, options)
                as? [CFString: Any],
            let width = properties[kCGImagePropertyPixelWidth] as? Int,
            let height = properties[kCGImagePropertyPixelHeight] as? Int, width > 0, height > 0
        else { throw IngestError.unreadable("image header is damaged") }
        try checkPixelBudget(type: type, width: width, height: height, properties: properties)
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
        return beginsPDF(head)
    }

    private static func beginsPDF(_ head: Data) -> Bool {
        head.range(of: Data("%PDF-".utf8)) != nil
    }

    /// Whether the first kilobyte says PDF, or the name of what is no picture either.
    static func mayBePDF(_ url: URL) -> Bool { hasPDFMagic(url) || isPDFByNameAlone(url) }

    /// Whether a file is called a PDF, and is not a picture that is called one.
    static func isPDFByNameAlone(_ url: URL) -> Bool {
        isNamedPDF(url) && imageSource(url) == nil
    }

    static func isNamedPDF(_ url: URL) -> Bool {
        UTType(filenameExtension: url.pathExtension.lowercased())?.conforms(to: .pdf) == true
    }

    // MARK: SVG

    /// Whether the name says SVG, compressed or not.
    public static func isNamedSVG(_ url: URL) -> Bool {
        UTType(filenameExtension: url.pathExtension.lowercased())?.conforms(to: .svg) == true
    }

    /// Whether it is one to be drawn: by its name, and by its first bytes, which a compressed one
    /// (.svgz) has not.
    static func isSVG(_ url: URL) -> Bool {
        guard isNamedSVG(url), let handle = try? FileHandle(forReadingFrom: url) else {
            return false
        }
        defer { try? handle.close() }
        return ((try? handle.read(upToCount: 1024)) ?? nil).map(beginsMarkup) ?? false
    }

    private static func beginsMarkup(_ head: Data) -> Bool {
        head.first { !beforeMarkup.contains($0) } == UInt8(ascii: "<")
    }

    // MARK: Video

    /// An asset for one file that may not reach anything else: a QuickTime file can name
    /// external media (other files, or network addresses) and AVFoundation would follow those
    /// references while probing or decoding. Downloaded files are hostile, so every reference
    /// is forbidden; the file's own media still loads.
    public static func isolatedAsset(_ url: URL) -> AVURLAsset {
        AVURLAsset(
            url: url,
            options: [
                AVURLAssetReferenceRestrictionsKey: AVAssetReferenceRestrictions.forbidAll.rawValue
            ])
    }

    /// The MIME type the file's name gives, a video container's included.
    private static func namedMIME(_ url: URL) -> String? {
        let ext = url.pathExtension.lowercased()
        let type = UTType(filenameExtension: ext)
        return VideoContainers.mime(forExtension: ext, type: type)
    }

    private static func video(_ url: URL, size: Int64) async throws -> ProbeResult {
        let asset = isolatedAsset(url)
        do {
            let tracks = try await asset.loadTracks(withMediaType: .video)
            guard let track = tracks.first else {
                // Readable, but audio only: keep it, with no preview.
                return ProbeResult(
                    mediaClass: .other,
                    mime: namedMIME(url),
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
                mime: namedMIME(url)
                    ?? "video/mp4",
                byteSize: size, width: Int(abs(rect.width).rounded()),
                height: Int(abs(rect.height).rounded()),
                duration: duration.isFinite ? duration : nil, frameCount: 1)
        } catch let error as IngestError {
            throw error
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            if Task.isCancelled { throw CancellationError() }
            throw failure(error)
                ?? .unreadable("not a playable video (\(error.localizedDescription))")
        }
    }

    // MARK: What is the Mac's

    /// What says nothing of the video: there was no decoder left, no memory, or the service that plays
    /// videos was just started anew. Nil for everything else.
    static func failure(_ error: any Error) -> IngestError? {
        guard let code = (error as? AVError)?.code else { return nil }
        // These two have no name on the Mac: media services were reset, an operation interrupted.
        if code.rawValue == -11819 { return .playerEnded }
        guard
            [.decoderTemporarilyUnavailable, .outOfMemory].contains(code) || code.rawValue == -11847
        else { return nil }
        return .notNow("no decoder for the video (\(code.rawValue))")
    }

    /// Throws when the file cannot be opened because too many are, or for want of memory. Any other that
    /// cannot be opened is told by what its reader makes of it.
    private static func checkOpens(_ url: URL) throws {
        let file = open(url.path, O_RDONLY | O_NONBLOCK | O_CLOEXEC)
        guard file < 0 else {
            close(file)
            return
        }
        if let failure = failure(opening: errno) { throw failure }
    }

    static func failure(opening error: Int32) -> IngestError? {
        [EMFILE, ENFILE, ENOMEM, EAGAIN, EINTR].contains(error)
            ? .notNow("the file did not open (errno \(error))") : nil
    }
}
