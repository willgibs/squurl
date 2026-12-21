import Darwin
import Foundation
import SquurlModels

/// Reads a media file the core named, defensively: the path must resolve inside the open
/// library, the file is opened without following links, must be a regular file under a size
/// limit. Originals are sent as they are, JPEG or PNG only; previews go through `PreviewJPEG`.
/// Paths never leave this type.
enum ImageReader {
    static let maxOriginalBytes = 5 * 1024 * 1024

    enum Outcome: Sendable, Hashable {
        case image(ImageBlock)
        /// A regular file, but not JPEG or PNG.
        case unsupportedFormat
        case tooLarge
        /// Outside the library, not a regular file, gone, or unreadable.
        case unreadable
    }

    enum Bytes: Sendable, Hashable {
        case data(Data)
        case tooLarge
        case unreadable
    }

    /// An original as it is stored: sent only when its own bytes are JPEG or PNG.
    static func read(path: String, libraryRoot: String, limit: Int) -> Outcome {
        switch bytes(path: path, libraryRoot: libraryRoot, limit: limit) {
        case .tooLarge: return .tooLarge
        case .unreadable: return .unreadable
        case .data(let data):
            guard let mime = mimeType(of: data) else { return .unsupportedFormat }
            return .image(ImageBlock(base64: data.base64EncodedString(), mimeType: mime))
        }
    }

    static func bytes(path: String, libraryRoot: String, limit: Int) -> Bytes {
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
        return .data(Data(bytes.prefix(total)))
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
    /// The `items.media` request for a size.
    static func mediaParams(_ ids: [JSON], variant: String) -> JSON {
        ["ids": .array(ids), "variant": .string(variant)]
    }

    /// Why a picture is not sent, in words an agent can act on.
    enum Reason {
        static let none = "Squurl has no picture of this item to send."
        static let unreadable = "Squurl could not read this picture."
        static let undecodable = "This picture could not be decoded."
        static let tooLarge = "This picture is too large to send."
        static let timedOut = "This picture took too long to prepare; try again later."
        static let originalFormat =
            "The original is not JPEG or PNG, which is all Squurl sends as is; ask for size large instead."
        static let originalTooLarge =
            "The original is too large to send; ask for size large instead."
    }

    static let viewImage = Tool(
        name: "view_image", title: "View images",
        description:
            "Look at up to 8 saved items as images, returned in the order asked. size: thumbnail (a JPEG of Squurl’s \(PreviewJPEG.thumbnailEdge) px preview), large (a JPEG of its \(PreviewJPEG.largeEdge) px preview, the default) or original (one id only, the stored file if it is JPEG or PNG; otherwise, or when too big, you get large instead, marked fallbackFrom). Previews are never enlarged. pending: items whose picture is still being prepared; ask again in a few seconds. unavailable: items whose picture cannot be sent, each with a reason. \(dataNotice)",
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
        let entries = inOrder(result["media"]?.array ?? [], of: ids)
        for (entry, shownFirst) in zip(entries, await showAll(entries, variant: size, context)) {
            guard let id = entry["id"] else { continue }
            var shown = shownFirst
            if size == "original", shown.block == nil {
                // Too big or not JPEG/PNG: the large variant instead, and say so.
                let large = try await context.call(
                    "items.media", mediaParams([id], variant: "large"))
                if let fallback = large["media"]?.array?.first {
                    shown = await show(fallback, variant: "large", context)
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
        // Each picture with the name a person sees on its card. The pictures matter more than
        // their names: a failed lookup sends them without.
        if !images.isEmpty,
            let named = try? await ItemRecords.fetch(images.compactMap { $0["id"] }, context)
        {
            let names = Dictionary(
                named.found.map { ($0["id"] ?? .null, ItemNames.name($0)) },
                uniquingKeysWith: { first, _ in first })
            images = images.map { image in
                guard let name = names[image["id"] ?? .null], !name.isEmpty else { return image }
                return image.setting("name", .string(name))
            }
        }
        var parts = ["Returning \(counted(images.count, "image"))"]
        if !pending.isEmpty {
            parts.append("\(pending.count) still being prepared, try again shortly")
        }
        if !missing.isEmpty { parts.append("\(missing.count) with no image") }
        if !unavailable.isEmpty { parts.append("\(unavailable.count) that cannot be sent") }
        return ToolOutput(
            summary: parts.joined(separator: "; ") + ".",
            structured: [
                "images": .array(images), "missing": .array(missing), "pending": .array(pending),
                "unavailable": .array(unavailable),
            ],
            images: blocks)
    }

    /// The core's entries in the order the ids were asked.
    static func inOrder(_ entries: [JSON], of ids: [JSON]) -> [JSON] {
        let position = Dictionary(
            ids.enumerated().map { ($1, $0) }, uniquingKeysWith: { a, _ in a })
        return entries.enumerated().sorted {
            (position[$0.element["id"] ?? .null] ?? Int.max, $0.offset)
                < (position[$1.element["id"] ?? .null] ?? Int.max, $1.offset)
        }.map(\.element)
    }

    /// How many pictures of one call are converted at once. Without a hardware HEIC decoder (a
    /// virtual Mac, however many cores it has) large previews decode one after another, 0.3 s each:
    /// eight together outlast the deadline, four do not. With one, four at once are as quick.
    static let picturesAtOnce = min(4, ProcessInfo.processInfo.activeProcessorCount)

    /// Each conversion on the preview queue, a few at once; answers keep the entries' order. A
    /// picture's deadline starts when its turn comes, so it is not spent waiting on the others.
    static func showAll(_ entries: [JSON], variant: String, _ context: Context) async -> [Shown] {
        await map(entries, atOnce: picturesAtOnce) {
            // Nobody reads a cancelled call's answer: it starts no more conversions.
            if Task.isCancelled { return Shown(reason: Reason.timedOut) }
            return await show($0, variant: variant, context)
        }
    }

    /// `body` of every item, at most `limit` running at once; the answers keep the items' order.
    static func map<Item: Sendable, Answer: Sendable>(
        _ items: [Item], atOnce limit: Int, _ body: @escaping @Sendable (Item) async -> Answer
    ) async -> [Answer] {
        await withTaskGroup(of: (Int, Answer).self) { group in
            var answers = [Answer?](repeating: nil, count: items.count)
            var waiting = items.enumerated().makeIterator()
            func startNext() {
                guard let (index, item) = waiting.next() else { return }
                group.addTask { (index, await body(item)) }
            }
            for _ in 0..<max(1, limit) { startNext() }
            while let (index, answer) = await group.next() {
                answers[index] = answer
                startNext()
            }
            return answers.compactMap(\.self)
        }
    }

    struct Shown: Sendable {
        var block: ImageBlock?
        var record: JSON?
        var reason = ""
    }

    static func show(_ entry: JSON, variant: String, _ context: Context) async -> Shown {
        guard let path = entry["path"]?.string else { return Shown(reason: Reason.none) }
        let root = context.session.libraryRoot
        if variant == "original" {
            switch ImageReader.read(
                path: path, libraryRoot: root, limit: ImageReader.maxOriginalBytes)
            {
            case .image(let block):
                return Shown(
                    block: block,
                    record: record(
                        entry, variant, block.mimeType, entry["width"] ?? 0, entry["height"] ?? 0))
            case .unsupportedFormat: return Shown(reason: Reason.originalFormat)
            case .tooLarge: return Shown(reason: Reason.originalTooLarge)
            case .unreadable: return unreadable(context)
            }
        }
        switch ImageReader.bytes(path: path, libraryRoot: root, limit: PreviewJPEG.maxFileBytes) {
        case .tooLarge: return Shown(reason: Reason.tooLarge)
        case .unreadable: return unreadable(context)
        case .data(let data):
            switch await PreviewJPEG.convert(data) {
            case .success(let jpeg):
                let block = ImageBlock(
                    base64: jpeg.data.base64EncodedString(), mimeType: "image/jpeg")
                return Shown(
                    block: block,
                    record: record(
                        entry, variant, block.mimeType, .int(jpeg.width),
                        .int(jpeg.height)))
            case .failure(.undecodable): return Shown(reason: Reason.undecodable)
            case .failure(.tooLarge): return Shown(reason: Reason.tooLarge)
            case .failure(.timedOut): return Shown(reason: Reason.timedOut)
            }
        }
    }

    static func record(
        _ entry: JSON, _ variant: String, _ mime: String, _ width: JSON, _ height: JSON
    )
        -> JSON
    {
        [
            "id": entry["id"] ?? .null, "variant": .string(variant), "width": width,
            "height": height, "mime": .string(mime),
        ]
    }

    static func unreadable(_ context: Context) -> Shown {
        context.configuration.log("a media file Squurl named could not be read safely")
        return Shown(reason: Reason.unreadable)
    }
}
