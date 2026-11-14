import Darwin
import Foundation
import SquurlModels

/// Reads a media file the core named, defensively: the path must resolve inside the open
/// library, the file is opened without following links, must be a regular file under a size
/// limit, and its bytes must be JPEG or PNG. Paths never leave this type.
enum ImageReader {
    static let maxOriginalBytes = 5 * 1024 * 1024
    static let maxDerivedBytes = 2 * 1024 * 1024

    enum Outcome: Sendable, Hashable {
        case image(ImageBlock)
        /// A regular file, but not JPEG or PNG (HEIC derived files, for now).
        case unsupportedFormat
        case tooLarge
        /// Outside the library, not a regular file, gone, or unreadable.
        case unreadable
    }

    static func read(path: String, libraryRoot: String, limit: Int) -> Outcome {
        guard let root = realPath(libraryRoot), let resolved = realPath(path),
            isInside(resolved, root)
        else { return .unreadable }
        let fd = open(resolved, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        guard fd >= 0 else { return .unreadable }
        defer { close(fd) }
        var info = stat()
        guard fstat(fd, &info) == 0, (info.st_mode & S_IFMT) == S_IFREG else { return .unreadable }
        // The file actually opened must still be inside the library (a swap in between).
        var buffer = [CChar](repeating: 0, count: Int(MAXPATHLEN))
        guard fcntl(fd, F_GETPATH, &buffer) == 0,
            isInside(
                String(
                    decoding: buffer.prefix { $0 != 0 }.map { UInt8(bitPattern: $0) }, as: UTF8.self
                ), root)
        else { return .unreadable }
        guard info.st_size <= off_t(limit) else { return .tooLarge }
        var bytes = [UInt8](repeating: 0, count: Int(info.st_size) + 1)
        var total = 0
        while total < bytes.count {
            let n = bytes.withUnsafeMutableBytes { raw in
                Darwin.read(fd, raw.baseAddress! + total, raw.count - total)
            }
            if n < 0, errno == EINTR { continue }
            guard n >= 0 else { return .unreadable }
            if n == 0 { break }
            total += n
        }
        guard total <= limit else { return .tooLarge }
        let data = Data(bytes.prefix(total))
        guard let mime = mimeType(of: data) else { return .unsupportedFormat }
        return .image(ImageBlock(base64: data.base64EncodedString(), mimeType: mime))
    }

    /// `image/jpeg` or `image/png` from the bytes themselves; nil for anything else.
    static func mimeType(of data: Data) -> String? {
        if data.starts(with: [0xFF, 0xD8, 0xFF]) { return "image/jpeg" }
        if data.starts(with: [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]) {
            return "image/png"
        }
        return nil
    }

    static func realPath(_ path: String) -> String? {
        guard let resolved = Darwin.realpath(path, nil) else { return nil }
        defer { free(resolved) }
        return String(cString: resolved)
    }

    static func isInside(_ path: String, _ root: String) -> Bool {
        let base = root.hasSuffix("/") ? root : root + "/"
        return path.hasPrefix(base)
    }
}

enum ImageTools {
    /// The `items.media` request for a size. This is the one place to ask for an agent-readable
    /// variant once the core can make one: derived files may be HEIC today, which agents cannot
    /// read, so those come back as `unavailable` until a JPEG or PNG variant is requested here.
    static func mediaParams(_ ids: [JSON], variant: String) -> JSON {
        ["ids": .array(ids), "variant": .string(variant)]
    }

    static let viewImage = Tool(
        name: "view_image", title: "View images",
        description:
            "Look at up to 8 saved items as images. size: thumbnail (at most 512 px), large (at most 1568 px, the default) or original (one id only; falls back to large when too big or not JPEG or PNG). Items still being processed are listed in pending. \(dataNotice)",
        inputSchema: Schema.object(
            [
                "ids": Schema.array(Schema.contract("ItemID"), min: 1, max: 8),
                "size": Schema.enumeration(["thumbnail", "large", "original"], default: "large"),
            ], required: ["ids"]),
        outputSchema: Schema.object(
            [
                "images": Schema.objects, "missing": Schema.ids, "pending": Schema.ids,
                "unavailable": Schema.objects,
            ], required: ["images", "missing", "pending", "unavailable"]),
        annotations: .read, scope: .read
    ) { context, args in
        let ids = args["ids"]?.array ?? []
        let size = args.string("size") ?? "large"
        if size == "original", ids.count > 1 {
            throw ToolError.invalid("original takes one id", path: "$.ids")
        }
        let result = try await context.call("items.media", mediaParams(ids, variant: size))
        var images: [JSON] = []
        var blocks: [ImageBlock] = []
        var unavailable: [JSON] = []
        var pending = result["pending"]?.array ?? []
        var missing = result["missing"]?.array ?? []
        for entry in result["media"]?.array ?? [] {
            guard let id = entry["id"] else { continue }
            var shown = try await show(entry, variant: size, context)
            if size == "original", shown.block == nil {
                // Too big or not JPEG/PNG: the large variant instead, and say so.
                let large = try await context.call(
                    "items.media", mediaParams([id], variant: "large"))
                if let fallback = large["media"]?.array?.first {
                    shown = try await show(fallback, variant: "large", context)
                    shown.record = shown.record?.setting("fallbackFrom", "original")
                } else {
                    pending += large["pending"]?.array ?? []
                    missing += large["missing"]?.array ?? []
                    continue
                }
            }
            if let block = shown.block, let record = shown.record {
                blocks.append(block)
                images.append(record)
            } else {
                unavailable.append(["id": id, "reason": .string(shown.reason)])
            }
        }
        var parts = ["Returning \(counted(images.count, "image"))"]
        if !pending.isEmpty {
            parts.append("\(pending.count) still being prepared, try again shortly")
        }
        if !missing.isEmpty { parts.append("\(missing.count) with no image") }
        if !unavailable.isEmpty { parts.append("\(unavailable.count) not available to agents yet") }
        return ToolOutput(
            summary: parts.joined(separator: "; ") + ".",
            structured: [
                "images": .array(images), "missing": .array(missing), "pending": .array(pending),
                "unavailable": .array(unavailable),
            ],
            images: blocks)
    }

    struct Shown {
        var block: ImageBlock?
        var record: JSON?
        var reason = ""
    }

    static func show(_ entry: JSON, variant: String, _ context: Context) async throws -> Shown {
        guard let path = entry["path"]?.string else {
            return Shown(reason: "not_available")
        }
        let limit =
            variant == "original" ? ImageReader.maxOriginalBytes : ImageReader.maxDerivedBytes
        switch ImageReader.read(path: path, libraryRoot: context.session.libraryRoot, limit: limit)
        {
        case .image(let block):
            return Shown(
                block: block,
                record: [
                    "id": entry["id"] ?? .null, "variant": .string(variant),
                    "width": entry["width"] ?? 0, "height": entry["height"] ?? 0,
                    "mime": .string(block.mimeType),
                ])
        case .unsupportedFormat: return Shown(reason: "format_not_supported_yet")
        case .tooLarge: return Shown(reason: "too_large")
        case .unreadable:
            context.configuration.log("a media file Squurl named could not be read safely")
            return Shown(reason: "unreadable")
        }
    }
}
