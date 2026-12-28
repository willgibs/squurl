import Foundation
import SquurlModels

/// What the pictures on a board are for, in one read. A board is an idea of something to be made: from
/// one picture its type is to be taken, from another its color. Whoever builds from it needs that
/// beside the pictures, and each picture as sharp as Squurl has it rather than as small as the board
/// draws it.
enum ReferencesTool {
    /// As many pictures as `view_image` sends in one answer.
    static let atOnce = 8
    /// The most that are only named, after those.
    static let namedMost = 200
    /// The most characters of words on the board, of all its texts together.
    static let wordsMost = 20_000
    /// The most characters of what was written about one of them, or of a note among them.
    static let noteMost = 2_000

    static let getReferences = Tool(
        name: "get_references", title: "Get a board’s references",
        description:
            "Before making something after a board: read it, or one frame of it, as references. For each picture, in reading order, what the user wants to take from it (take; avoid: true means the opposite and binds as much), and its sharp image, colors and details. Where take is missing nothing was said: ask rather than guess. Up to \(atOnce) at once; rest names those that follow. \(dataNotice)",
        inputSchema: Schema.object(
            [
                "id": Schema.contract("BoardID"),
                "frameId": Schema.described(
                    Schema.contract("NodeID"),
                    "Only what is in this frame. Left out: the whole board."),
                "offset": Schema.described(
                    Schema.integer(min: 0, max: API.Limits.boardNodesMax, default: 0),
                    "Where to go on: nextOffset, or the offset of one named in rest."),
            ], required: ["id"]),
        outputSchema: Schema.object(
            [
                "board": Schema.described(Schema.anyObject, "Its id, name and rev."),
                "references": Schema.described(
                    Schema.objects,
                    "offset, nodeId, itemId, kind, name, maker, source, frame (the title of the frame it is in), take (kinds, and the user’s own words), avoid (marked Not This: what take names, or all of the picture when it names nothing, is what the user does not want), part (what of the picture the board shows, as fractions of the whole picture from the top left; left out: all of it), image (number: which of the images, from 1; its width and height; pixels: how many Squurl’s preview has there, when the image is enlarged) or noImage (why there is none), colors (hex and share in percent, of that part), details (as get_items gives them; place is of the whole picture) and note (what the user wrote about it; all the words of a saved note). One with trashedAt is in the Trash."
                ),
                "rest": Schema.described(
                    Schema.objects,
                    "Those not returned that follow: offset, nodeId, name, take, avoid. The first \(namedMost)."
                ),
                "total": Schema.count,
                "nextOffset": ["type": ["integer", "null"]],
                "words": Schema.described(
                    Schema.objects,
                    "The loose words on the board: nodeId, text, frame, and before, the offset of the reference that is read next. Only with offset 0. wordsCut: there are more."
                ),
                "wordsCut": Schema.boolean,
                "swatches": Schema.described(
                    Schema.objects,
                    "The colors the user put on the board themselves: hex, frame, and before as in words. Only with offset 0."
                ),
            ], required: ["board", "references", "rest", "total", "nextOffset"]),
        annotations: .read, scope: .read
    ) { context, args in
        let result = try await context.call("boards.get", ["id": args["id"] ?? .null])
        let nodes = result["nodes"]?.array ?? []
        let frame = args.string("frameId")
        if let frame,
            !nodes.contains(where: { $0["id"]?.string == frame && $0["frame"] != nil })
        {
            throw ToolError.notFound("No frame on the board has that id.")
        }
        let titles = frameTitles(nodes)
        let read = inOrder(nodes, frame: frame)
        // A place whose item has been deleted forever has nothing to take from.
        let all = read.filter { $0["item"]?["itemId"]?.string != nil }
        let start = min(args.int("offset") ?? 0, all.count)
        let page = Array(all[start...].prefix(atOnce))
        let named = Array(all[(start + page.count)...].prefix(namedMost))
        let records = try await records(of: page + named, context)
        let (references, images) = try await references(
            page, from: start, records, titles, context)
        let next = start + page.count
        var out: [String: JSON] = [
            "board": .object(
                Arguments(json: result["board"] ?? .null).pick(["id", "name", "rev"])),
            "references": .array(references),
            "rest": .array(
                named.enumerated().map { index, node in
                    .object(facts(node, next + index, records))
                }),
            "total": .int(all.count), "nextOffset": next < all.count ? .int(next) : .null,
        ]
        if start == 0 { out.merge(loose(read, titles)) { $1 } }
        return ToolOutput(
            summary: summary(all, page.count, images.count, left: all.count - next)
                + (references.contains { $0["details"] != nil } ? DetailRecords.notice : ""),
            structured: .object(out), images: images)
    }

    // MARK: What is on the board

    /// Everything but arrows and frames, in the order the board is read: a frame is one thing on it,
    /// and what it holds is read there.
    static func inOrder(_ nodes: [JSON], frame: String?) -> [JSON] {
        func order(_ some: [JSON]) -> [JSON] {
            let boxes = some.map { node -> BoardReading.Box in
                func side(_ key: String) -> Double { node[key]?.number ?? 0 }
                return (side("x"), side("y"), side("w"), side("h"))
            }
            return BoardReading.order(boxes).map { some[$0] }
        }
        let things = nodes.filter { $0["arrow"] == nil }
        if let frame { return order(things.filter { $0["frameId"]?.string == frame }) }
        let held = Dictionary(grouping: things) { $0["frameId"]?.string ?? "" }
        return order(held[""] ?? []).flatMap { node in
            node["frame"] == nil ? [node] : order(held[node["id"]?.string ?? ""] ?? [])
        }
    }

    private static func frameTitles(_ nodes: [JSON]) -> [String: String] {
        var titles: [String: String] = [:]
        for node in nodes {
            guard let id = node["id"]?.string, let title = node["frame"]?["title"]?.string
            else { continue }
            titles[id] = ItemNames.clean(title, max: 200)
        }
        return titles
    }

    /// The board's own words and colors, each with the reference that is read after it.
    private static func loose(_ read: [JSON], _ titles: [String: String]) -> [String: JSON] {
        var (words, swatches): ([JSON], [JSON]) = ([], [])
        var (offset, letters, isCut) = (0, 0, false)
        for node in read {
            if node["item"]?["itemId"]?.string != nil {
                offset += 1
                continue
            }
            var entry: [String: JSON] = ["before": .int(offset)]
            entry["frame"] = node["frameId"]?.string.flatMap { titles[$0] }.map(JSON.string)
            if let text = node["text"]?["text"]?.string {
                letters += text.unicodeScalars.count
                if letters > wordsMost {
                    isCut = true
                    continue
                }
                entry["nodeId"] = node["id"]
                entry["text"] = .string(text)
                words.append(.object(entry))
            } else if let hex = node["color"]?["color"] {
                entry["hex"] = hex
                swatches.append(.object(entry))
            }
        }
        var out: [String: JSON] = ["words": .array(words), "swatches": .array(swatches)]
        if isCut { out["wordsCut"] = true }
        return out
    }

    // MARK: Each reference

    private static func records(of nodes: [JSON], _ context: Context) async throws -> [String:
        JSON]
    {
        var seen = Set<String>()
        let ids = nodes.compactMap { $0["item"]?["itemId"] }.filter {
            seen.insert($0.string ?? "").inserted
        }
        return Dictionary(
            try await ItemRecords.fetch(ids, context).found.map { ($0["id"]?.string ?? "", $0) },
            uniquingKeysWith: { first, _ in first })
    }

    private static func facts(_ node: JSON, _ offset: Int, _ records: [String: JSON]) -> [String:
        JSON]
    {
        var out: [String: JSON] = ["offset": .int(offset), "nodeId": node["id"] ?? .null]
        let item = records[node["item"]?["itemId"]?.string ?? ""] ?? .null
        let name = ItemNames.name(item)
        if !name.isEmpty { out["name"] = .string(name) }
        if let take = node["item"]?["take"], take.object != nil {
            out["take"] = take
            if isAvoided(node) { out["avoid"] = true }
        }
        return out
    }

    private static func isAvoided(_ node: JSON) -> Bool {
        let kinds = node["item"]?["take"]?["kinds"]?.array ?? []
        return kinds.contains(.string(API.BoardTakeKind.notThis.rawValue))
    }

    private static func references(
        _ page: [JSON], from start: Int, _ records: [String: JSON], _ titles: [String: String],
        _ context: Context
    ) async throws -> (references: [JSON], images: [ImageBlock]) {
        guard !page.isEmpty else { return ([], []) }
        let (pictures, whys) = try await pictures(page, context)
        let parts = page.map { node in
            JSON.object(["id": node["item"]?["itemId"] ?? .null].merging(crop(node)) { $1 })
        }
        let measured =
            try await context.call("items.partColors", ["parts": .array(parts)])["parts"]?.array
            ?? []
        var images: [ImageBlock] = []
        let references = page.enumerated().map { index, node -> JSON in
            var out = facts(node, start + index, records)
            let id = node["item"]?["itemId"]?.string ?? ""
            let item = records[id] ?? .null
            out["itemId"] = .string(id)
            out["kind"] = item["kind"]
            out["maker"] = item["author"]
            out["source"] = item["url"] ?? item["sourceUrl"]
            out["trashedAt"] = item["trashedAt"]
            out["frame"] = node["frameId"]?.string.flatMap { titles[$0] }.map(JSON.string)
            let part = node["item"]?["crop"].map(PicturePart.init(crop:))
            if let part { out["part"] = place(part) }
            if let shown = pictures[index], let block = shown.block, let record = shown.record {
                images.append(block)
                var image = Arguments(json: record).pick(["width", "height"])
                image["number"] = .int(images.count)
                if let pixels = record["pixels"], pixels["width"] != record["width"] {
                    image["pixels"] = pixels
                }
                out["image"] = .object(image)
            } else {
                out["noImage"] = .string(whys[index])
            }
            if index < measured.count {
                let colors = measured[index]["palette"]?.array ?? []
                if !colors.isEmpty { out["colors"] = .array(colors.map(hex)) }
            }
            let details = details(of: item, in: part)
            if !details.isEmpty {
                out["details"] = .array(
                    details.prefix(DetailRecords.shownMax).map(DetailRecords.short))
                out["detailCount"] = .int(details.count)
            }
            if let note = item["note"]?.string, !note.isEmpty {
                let cut = ItemNames.short(note, units: noteMost)
                out["note"] = .string(cut)
                if cut != note { out["noteCut"] = true }
            }
            return .object(out)
        }
        return (references, images)
    }

    private static func crop(_ node: JSON) -> [String: JSON] {
        node["item"]?["crop"].map { ["crop": $0] } ?? [:]
    }

    /// The part each place shows, cut from the large preview; one item can stand on a board twice.
    private static func pictures(_ page: [JSON], _ context: Context) async throws -> (
        shown: [ImageTools.Shown?], whys: [String]
    ) {
        var seen = Set<String>()
        let ids = page.compactMap { $0["item"]?["itemId"] }.filter {
            seen.insert($0.string ?? "").inserted
        }
        let media = try await context.call(
            "items.media", ImageTools.mediaParams(ids, variant: "large"))
        let files = Dictionary(
            (media["media"]?.array ?? []).map { ($0["id"] ?? .null, $0) },
            uniquingKeysWith: { first, _ in first })
        let pending = Set(media["pending"]?.array ?? [])
        let shown = await ImageTools.map(page, atOnce: ImageTools.picturesAtOnce) {
            node -> ImageTools.Shown in
            if Task.isCancelled { return ImageTools.Shown(reason: ImageTools.Reason.timedOut) }
            let id = node["item"]?["itemId"] ?? .null
            guard let file = files[id] else {
                return ImageTools.Shown(
                    reason: pending.contains(id) ? stillPrepared : ImageTools.Reason.none)
            }
            let part = node["item"]?["crop"].map(PicturePart.init(crop:))
            let shown = await ImageTools.show(file, variant: "large", part: part, context)
            // Only who saw all of a picture can say what it shows (`describe_pictures`).
            if shown.block != nil, part == nil { context.seen.note([file]) }
            return shown
        }
        return (shown, shown.map(\.reason))
    }

    private static let stillPrepared = "Still being prepared; ask again in a few seconds."

    /// The details whose frame lies at least partly in what the board shows. A PDF shows its first page.
    static func details(of item: JSON, in part: PicturePart?) -> [JSON] {
        DetailRecords.of(item).filter { detail in
            guard let place = detail["place"], (place["page"]?.int ?? 1) == 1 else { return false }
            guard let part else { return true }
            let shared = PicturePart(place).frame.intersection(part.frame)
            return !shared.isNull && shared.width > 0 && shared.height > 0
        }
    }

    private static func place(_ part: PicturePart) -> JSON {
        [
            "x": .double(part.frame.minX), "y": .double(part.frame.minY),
            "width": .double(part.frame.width), "height": .double(part.frame.height),
        ]
    }

    /// The core counts shares in thousandths.
    private static func hex(_ entry: JSON) -> JSON {
        [
            "hex": .string(String(format: "#%06x", entry["color"]?.int ?? 0)),
            "share": .int(max(1, ((entry["share"]?.int ?? 0) + 5) / 10)),
        ]
    }

    // MARK: What the sentence says

    private static func summary(_ all: [JSON], _ returned: Int, _ images: Int, left: Int) -> String
    {
        guard !all.isEmpty else { return "Nothing on it to take from: no saved item is there." }
        let said = all.count { $0["item"]?["take"]?.object != nil }
        let avoided = all.count(where: isAvoided)
        var out =
            "\(counted(all.count, "reference")); returning \(returned) with \(counted(images, "image"))."
        if said == 0 {
            out += " Nothing is said about what to take from any of them: ask the user."
        } else {
            out += " What to take is said of \(said)"
            out +=
                avoided > 0
                ? ", and \(avoided) of those \(avoided == 1 ? "is" : "are") marked Not This." : "."
        }
        if left > 0 { out += " \(left) more: pass nextOffset as offset." }
        return out
    }
}
