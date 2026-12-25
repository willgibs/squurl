import Foundation
import SquurlModels

/// Reads a media file the core named, defensively (`PlainFile`): the path must resolve inside the
/// open library, to a regular file under a size limit. Originals are sent as they are, JPEG or PNG only; previews go through `PreviewJPEG`.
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

    static func bytes(path: String, libraryRoot: String, limit: Int) -> PlainFile.Bytes {
        PlainFile.read(path, inside: libraryRoot, limit: limit)
    }

    /// `image/jpeg` or `image/png` from the bytes themselves; nil for anything else.
    static func mimeType(of data: Data) -> String? {
        if data.starts(with: [0xFF, 0xD8, 0xFF]) { return "image/jpeg" }
        if data.starts(with: [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]) {
            return "image/png"
        }
        return nil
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

    /// So that the tile is not taken for the picture's own.
    static let clearGround =
        "A picture with no background of its own, such as a logo, stands on white, or on dark or gray where white would hide it."

    static let viewImage = Tool(
        name: "view_image", title: "View images",
        description:
            "Look at up to 8 saved items as images, in the order asked, or with place at one part of one. size: thumbnail (Squurl’s \(PreviewJPEG.thumbnailEdge) px preview), large (its \(PreviewJPEG.largeEdge) px preview, the default) or original (one id only, the stored file if it is JPEG or PNG; otherwise, or when too big, large instead, marked fallbackFrom). pending: pictures still being prepared; ask again in a few seconds. unavailable: pictures that cannot be sent, each with a reason. \(dataNotice)",
        inputSchema: Schema.object(
            [
                "ids": Schema.array(Schema.contract("ItemID"), min: 1, max: 8),
                "size": Schema.enumeration(["thumbnail", "large", "original"], default: "large"),
                "place": Schema.described(DetailTools.place, placeDescription),
            ], required: ["ids"]),
        outputSchema: Schema.object(
            [
                "images": Schema.described(Schema.objects, "\(clearGround) \(shownDescription)"),
                "missing": Schema.ids,
                "pending": Schema.ids,
                "unavailable": Schema.objects,
            ], required: ["images", "missing", "pending", "unavailable"]),
        annotations: .read, scope: .read
    ) { context, args in
        let ids = args["ids"]?.array ?? []
        let size = args.string("size") ?? "large"
        if size == "original", ids.count > 1 {
            throw ToolError.invalid("original takes one id", path: "$.ids")
        }
        let part = try part(args)
        let result = try await context.call("items.media", mediaParams(ids, variant: size))
        var images: [JSON] = []
        var blocks: [ImageBlock] = []
        var unavailable: [JSON] = []
        var pending = result["pending"]?.array ?? []
        var missing = result["missing"]?.array ?? []
        let entries = inOrder(result["media"]?.array ?? [], of: ids)
        let shownAll = await showAll(entries, variant: size, part: part, context)
        for (entry, shownFirst) in zip(entries, shownAll) {
            guard let id = entry["id"] else { continue }
            var shown = shownFirst
            var seen = entry
            if size == "original", shown.block == nil {
                // Too big or not JPEG/PNG: the large variant instead, and say so.
                let large = try await context.call(
                    "items.media", mediaParams([id], variant: "large"))
                if let fallback = large["media"]?.array?.first {
                    seen = fallback
                    shown = await show(fallback, variant: "large", context)
                    shown.record = shown.record?.setting("fallbackFrom", "original")
                } else {
                    pending += large["pending"]?.array ?? []
                    missing += large["missing"]?.array ?? []
                    continue
                }
            }
            if let block = shown.block, let record = shown.record {
                context.seen.note([seen])
                blocks.append(block)
                images.append(record)
            } else {
                unavailable.append(["id": id, "reason": .string(shown.reason)])
            }
        }
        // Each picture with the name a person sees on its card. The pictures matter more than
        // their names: a failed lookup sends them without.
        var note = ""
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
            if part != nil { note = blur(images[0], entries.first, of: named.found.first) }
        }
        var parts = [
            part != nil && !images.isEmpty
                ? "Returning 1 image: the frame, and around it, paler, what it leaves out; shown is that part of the picture, in the form of place"
                : "Returning \(counted(images.count, "image"))"
        ]
        if !pending.isEmpty {
            parts.append("\(pending.count) still being prepared, try again shortly")
        }
        if !missing.isEmpty { parts.append("\(missing.count) with no image") }
        if !unavailable.isEmpty { parts.append("\(unavailable.count) that cannot be sent") }
        return ToolOutput(
            summary: parts.joined(separator: "; ") + "." + note,
            structured: [
                "images": .array(images), "missing": .array(missing), "pending": .array(pending),
                "unavailable": .array(unavailable),
            ],
            images: blocks)
    }

    private static let placeDescription =
        "Only this part of the picture of one id, with some of what lies around it, small parts enlarged: to check a frame before edit_details gets it, to see a detail by its place, or to read what is small. Fractions of the whole picture, from the top left corner. Of a PDF only the first page can be shown, of a video only the still."

    private static let shownDescription =
        "With place, shown is what the image holds, the part around the frame included, as fractions of the whole picture in the form of place, and pixels how many Squurl’s preview has there: with fewer than width and height the image is enlarged."

    /// The part asked for, when there is one that can be shown.
    private static func part(_ args: Arguments) throws -> PicturePart? {
        guard let place = args["place"] else { return nil }
        guard args["ids"]?.array?.count == 1 else {
            throw ToolError.invalid("place takes one id", path: "$.ids")
        }
        var issues = PicturePart.issues(place, at: "$.place")
        if let size = args.string("size"), size != "large" {
            issues.append(ValidationIssue(path: "$.size", message: "place goes without size"))
        }
        if let page = place["page"]?.int, page > 1 {
            issues.append(
                ValidationIssue(
                    path: "$.place.page", message: "only the first page of a PDF can be shown"))
        }
        if place["at"] != nil {
            issues.append(
                ValidationIssue(
                    path: "$.place.at",
                    message: "only the still of a video can be shown; leave at out to see it"))
        }
        guard issues.isEmpty else { throw ToolError.invalid(issues: issues) }
        return PicturePart(place)
    }

    /// Said where a part has few pixels in the preview, or the picture more than it: else an agent
    /// takes the blur for the picture's.
    private static func blur(_ image: JSON, _ preview: JSON?, of item: JSON?) -> String {
        guard let pixels = image["pixels"], let wide = pixels["width"]?.int, wide > 0,
            let high = pixels["height"]?.int, let shown = image["width"]?.int
        else { return "" }
        let enlarged = Double(shown) / Double(wide)
        // A PDF's page is as sharp as it is drawn.
        let sharper =
            item.map(ItemRecords.isPDF) == true
            ? .infinity
            : Double(item?["width"]?.int ?? 0) / Double(max(1, preview?["width"]?.int ?? 0))
        guard enlarged > 1.05 || sharper >= 1.5 else { return "" }
        var said = " Squurl’s preview has \(wide) by \(high) pixels here"
        if enlarged > 1.05 { said += ", enlarged \(times(enlarged))" }
        if sharper >= 1.5 {
            said +=
                sharper.isFinite
                ? "; the picture itself has \(times(sharper)) as many each way"
                : "; the page itself is sharper"
            said += ", so blur here is not the picture’s"
            // A pixel of the preview is then as wide as the stroke of a letter.
            if sharper >= 3 { said += ": give the frame a little room" }
        }
        return said + "."
    }

    private static func times(_ factor: Double) -> String {
        let tenths = (factor * 10).rounded() / 10
        return tenths == tenths.rounded() ? "\(Int(tenths)) times" : "\(tenths) times"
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
    static func showAll(
        _ entries: [JSON], variant: String, part: PicturePart? = nil, _ context: Context
    ) async -> [Shown] {
        await map(entries, atOnce: picturesAtOnce) {
            // Nobody reads a cancelled call's answer: it starts no more conversions.
            if Task.isCancelled { return Shown(reason: Reason.timedOut) }
            return await show($0, variant: variant, part: part, context)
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

    static func show(
        _ entry: JSON, variant: String, part: PicturePart? = nil, _ context: Context
    ) async -> Shown {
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
            switch await PreviewJPEG.convert(data, part: part) {
            case .success(let jpeg):
                let block = ImageBlock(
                    base64: jpeg.data.base64EncodedString(), mimeType: "image/jpeg")
                var record = record(
                    entry, variant, block.mimeType, .int(jpeg.width), .int(jpeg.height))
                if let shown = jpeg.shown {
                    record =
                        record.setting("shown", shown.place)
                        .setting(
                            "pixels",
                            ["width": .int(shown.pixelsWide), "height": .int(shown.pixelsHigh)])
                }
                return Shown(block: block, record: record)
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
