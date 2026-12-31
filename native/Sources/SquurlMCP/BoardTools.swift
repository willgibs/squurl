import Foundation
import SquurlModels

/// Boards for agents (packages/api/README.md, "Boards"): what boards there are, what is on one, and
/// one tool that changes one. Each call of `edit_board` sends one command that writes, so each is
/// one activity and one undo.
enum BoardTools {
    static let listBoards = Tool(
        name: "list_boards", title: "List boards",
        description:
            "List the boards, the one changed last first: id, name, how many things are on each and the size of the area they take. A board is a surface where saved items, words and colors are laid out. \(dataNotice)",
        inputSchema: Schema.object([
            "itemIds": Schema.described(
                Schema.array(Schema.contract("ItemID"), min: 1, max: 500),
                "Only boards that hold at least one of these items."),
            "trashed": Schema.described(
                Schema.boolean, "true: the boards in the Trash instead. Default false."),
        ]),
        outputSchema: Schema.object(["boards": Schema.objects], required: ["boards"]),
        annotations: .read, scope: .read
    ) { context, args in
        let result = try await context.call(
            "boards.list", .object(args.pick(["itemIds", "trashed"])))
        let boards = result["boards"]?.array ?? []
        return ToolOutput(
            summary: "Returning \(counted(boards.count, "board")).",
            structured: ["boards": .array(boards)])
    }

    /// The most characters of words on one page, so that a board of long texts comes in pieces.
    static let wordsOnAPage = 100_000

    static let getBoard = Tool(
        name: "get_board", title: "Get a board",
        description:
            "Read what is on a board, back to front: each thing with its node id, its box (x, y, w, h; y goes down) and what it is (item, text, color, arrow or frame; frameId names the frame it is in; the take of an item is what the user wants from it, see get_references), and short records of the items shown. A place without an item id held an item that has since been deleted forever; an item with trashedAt is in the Trash. Returns one page; pass nextOffset as offset for the next, until it is null. \(dataNotice)",
        inputSchema: Schema.object(
            [
                "id": Schema.contract("BoardID"),
                "limit": Schema.described(
                    Schema.integer(min: 1, max: 500, default: 100),
                    "Things on a page; fewer when their words are long."),
                "offset": Schema.described(
                    Schema.integer(min: 0, max: API.Limits.boardNodesMax, default: 0),
                    "Where to go on. If the board’s rev is not the one of the page before, it has changed since: start again."
                ),
            ], required: ["id"]),
        outputSchema: Schema.object(
            [
                "board": Schema.anyObject, "nodes": Schema.objects, "items": Schema.objects,
                "nextOffset": ["type": ["integer", "null"]],
            ], required: ["board", "nodes", "items", "nextOffset"]),
        annotations: .read, scope: .read
    ) { context, args in
        let result = try await context.call("boards.get", ["id": args["id"] ?? .null])
        let all = result["nodes"]?.array ?? []
        let start = min(args.int("offset") ?? 0, all.count)
        let limit = args.int("limit") ?? 100
        var page: [JSON] = []
        var words = 0
        for node in all[start...].prefix(limit) {
            words += node["text"]?["text"]?.string?.unicodeScalars.count ?? 0
            if !page.isEmpty, words > wordsOnAPage { break }
            page.append(node)
        }
        var seen = Set<String>()
        let ids = page.compactMap { $0["item"]?["itemId"] }.filter {
            seen.insert($0.string ?? "").inserted
        }
        let records = try await ItemRecords.fetch(ids, context).found
        let items = records.map { item in
            ItemRecords.summary(item).setting("trashedAt", item["trashedAt"])
        }
        let next = start + page.count
        let more = next < all.count
        return ToolOutput(
            summary:
                "The board holds \(counted(all.count, "thing")); returning \(page.count).\(DescribeTool.notice(records))\(more ? " Pass nextOffset as offset for more." : "")",
            structured: [
                "board": result["board"] ?? .null, "nodes": .array(page), "items": .array(items),
                "nextOffset": more ? .int(next) : .null,
            ])
    }

    // MARK: Looking at a board

    /// The long side of the picture an agent gets, as of a large preview, and of the one it gets when
    /// that is too large to send.
    static let pictureSides = [PreviewJPEG.largeEdge, 1024]

    static let viewBoard = Tool(
        name: "view_board", title: "View a board",
        description:
            "Look at a board, or at one frame on it, as the user sees it: one JPEG, at most \(PreviewJPEG.largeEdge) px on its long side. A large board comes out small: pass a frameId to see that part closely. scale is how many pixels one of the board’s takes. Use get_board for what is on it and the node ids. An empty board has no picture. \(dataNotice)",
        inputSchema: Schema.object(
            [
                "id": Schema.contract("BoardID"),
                "frameId": Schema.described(
                    Schema.contract("NodeID"),
                    "One frame alone, edge to edge, without its title. Left out: the whole board."),
                "background": Schema.described(
                    Schema.enumeration(["light", "dark"], default: "light"),
                    "What it stands on; words in the board’s own ink follow it."),
            ], required: ["id"]),
        outputSchema: Schema.object(
            [
                "image": Schema.object(
                    [
                        "width": Schema.count, "height": Schema.count, "mime": ["type": "string"],
                        "scale": ["type": "number"],
                    ], required: ["width", "height", "mime", "scale"])
            ], required: ["image"]),
        annotations: .read, scope: .read
    ) { context, args in
        var failure = PreviewJPEG.Failure.tooLarge
        for side in pictureSides where failure == .tooLarge {
            let drawn = try await draw(side, args, context)
            guard let path = drawn["path"]?.string,
                case .data(let png) = ImageReader.bytes(
                    path: path, libraryRoot: context.session.libraryRoot,
                    limit: PreviewJPEG.maxFileBytes)
            else {
                context.configuration.log("the picture of a board could not be read safely")
                throw ToolError.noPicture(ImageTools.Reason.unreadable)
            }
            switch await PreviewJPEG.convert(png) {
            case .success(let jpeg):
                let image = ImageBlock(
                    base64: jpeg.data.base64EncodedString(), mimeType: "image/jpeg")
                return ToolOutput(
                    summary: "Returning the board as 1 image, \(jpeg.width) by \(jpeg.height) px.",
                    structured: [
                        "image": [
                            "width": .int(jpeg.width), "height": .int(jpeg.height),
                            "mime": .string(image.mimeType), "scale": drawn["scale"] ?? .null,
                        ]
                    ], images: [image])
            case .failure(let why): failure = why
            }
        }
        switch failure {
        case .tooLarge:
            throw ToolError.noPicture("\(ImageTools.Reason.tooLarge) Ask for one frame.")
        case .timedOut: throw ToolError.noPicture(ImageTools.Reason.timedOut)
        case .undecodable: throw ToolError.noPicture(ImageTools.Reason.undecodable)
        }
    }

    private static func draw(_ side: Int, _ args: Arguments, _ context: Context) async throws
        -> JSON
    {
        var params = args.pick(["id", "frameId", "background"])
        params["maxSide"] = .int(side)
        // Whoever asks for one frame wants to see it closely, a small one too.
        if args.has("frameId") { params["scale"] = 2 }
        do { return try await context.call("boards.picture", .object(params)) } catch let error
            as ToolError where error.code == "INTERNAL"
        {
            throw ToolError.noPicture(error.message)
        }
    }

    // MARK: Changing a board

    /// What each action needs, and what else it takes. Anything besides is refused: an argument
    /// that would be passed over (`itemIds` with `arrange`) must not turn into a larger change.
    static let actions: [(name: String, needs: [String], takes: [String])] = [
        ("create", [], ["name", "itemIds", "collectionId", "layout"]),
        ("rename", ["id", "name"], []),
        ("add", ["id", "itemIds"], ["layout", "gap", "frameId"]),
        ("arrange", ["id"], ["nodeIds", "layout", "order", "gap"]),
        ("write", ["id", "words"], []),
        ("take", ["id", "takes"], []),
        ("color", ["id", "colors"], ["side", "of"]),
        ("move", ["id", "nodeIds"], ["side", "of"]),
        ("lift", ["id", "nodeIds"], ["at"]),
        ("put_back", ["id", "nodeIds"], []),
        ("remove", ["id", "nodeIds"], []),
        ("trash", ["id"], []),
        ("restore", ["id"], []),
    ]

    private static let style = ["size", "face", "bold", "align", "muted", "color"]

    private static let words = Schema.object(
        [
            "text": Schema.described(
                Schema.string(min: 1, max: API.Limits.boardTextMax),
                "The words. Lines wrap by themselves; a line break starts a new line."),
            "nodeId": Schema.described(
                Schema.contract("NodeID"),
                "Change the words of this thing instead of putting new ones; what is left out stays as it is."
            ),
            "size": Schema.described(
                Schema.contract("BoardTextSize"),
                "s for a caption, m for a note (the default), l for a heading, xl for a title."),
            "face": Schema.contract("BoardFace"),
            "bold": Schema.boolean,
            "align": Schema.contract("BoardTextAlign"),
            "muted": Schema.described(Schema.boolean, "The quieter of the board’s two inks."),
            "color": Schema.described(
                Schema.nullable(Schema.contract("HexColor")), "null: the board’s own ink."),
            "side": side, "of": of,
        ], closed: true)

    private static let take = Schema.object(
        [
            "nodeId": Schema.described(
                Schema.contract("NodeID"), "The place of a saved item on the board."),
            "take": Schema.described(
                Schema.nullable(Schema.contract("BoardTake")),
                "What to take from it: kinds, a few words, or both. not_this turns it around: what not to take. It replaces what is said there, so leave what the user said unless they ask; null takes it away."
            ),
        ], required: ["nodeId", "take"], closed: true)

    private static let side = Schema.described(
        Schema.enumeration(BoardPlaces.Side.allCases.map(\.rawValue), default: "below"),
        "The side it goes on. Nothing is put on top of what is there: when the place is taken, it goes on the same way to the next free one."
    )

    private static let of = Schema.described(
        Schema.contract("NodeID"),
        "The thing it goes beside. Left out: everything on the board.")

    static let editBoard = Tool(
        name: "edit_board", title: "Edit a board",
        description:
            "Make a board or change one: say what in action. Squurl works out the places, so nothing here takes coordinates; node ids come from get_board or from this tool’s results. One call is one change: undo takes its activityId. An argument the action does not take is refused. Taking a thing off a board never touches the library. \(undoNotice)",
        inputSchema: Schema.object(
            [
                "action": Schema.described(
                    Schema.enumeration(actions.map(\.name)),
                    "create: a new board, empty, from itemIds or from a collectionId (name, layout). rename: name. add: put itemIds beside what is there, or in a frame (layout, gap, frameId). arrange: lay items and colors out in even rows, columns or a grid; nothing else is covered, words on a picture go with it, other words, arrows and frames stay, and colors among items keep their size in a strip under them (nodeIds, layout, order, gap). write: words on the board itself (words). take: say what pictures on it are for (takes), shown as a caption under each. color: swatches (colors, side, of). move: put nodeIds beside something, as they lie together (side, of). lift: take the things out of the pictures in nodeIds, so that they stand on the board without their background (at); found on this Mac, and the saved picture stays as it is. put_back: give pictures in nodeIds their background again. remove: take nodeIds off the board. trash, restore: the board itself."
                ),
                "id": Schema.described(
                    Schema.contract("BoardID"), "The board. Every action but create needs it."),
                "name": Schema.string(min: 1, max: 200),
                "itemIds": Schema.described(
                    Schema.array(Schema.contract("ItemID"), min: 1, max: 500),
                    "In the order they are to lie: the first is top left. For more than 500, create and then add."
                ),
                "collectionId": Schema.described(
                    Schema.contract("CollectionID"),
                    "Everything in this collection, newest first. Not together with itemIds."),
                "nodeIds": Schema.described(
                    Schema.array(Schema.contract("NodeID"), min: 1, max: 500),
                    "Things on the board. For arrange, left out: every item and color that is in no frame."
                ),
                "layout": Schema.described(
                    Schema.contract("BoardLayout"),
                    "rows (the default): rows of one height that all fill the same width. columns: the same, turned. grid: equal cells. Every picture stays whole."
                ),
                "order": Schema.described(
                    Schema.contract("BoardArrangeOrder"),
                    "For arrange. place (the default): as they lie now. given: as nodeIds names them."
                ),
                "gap": Schema.described(
                    Schema.integer(min: 0, max: 400, default: 16), "Space between them."),
                "frameId": Schema.described(
                    Schema.contract("NodeID"),
                    "A frame to put them in, across its width. It grows down when they need it, and what lies below it moves down."
                ),
                "words": Schema.array(words, min: 1, max: 50),
                "takes": Schema.array(take, min: 1, max: 100),
                "colors": Schema.array(Schema.contract("HexColor"), min: 1, max: 20),
                "at": Schema.described(
                    Schema.contract("PicturePoint"),
                    "For lift, with one nodeId: only the thing at this point of its picture, from 0 to 1 across and down. Left out: everything that stands out."
                ),
                "side": side, "of": of,
            ], required: ["action"]),
        outputSchema: Schema.object(
            [
                "board": Schema.described(
                    Schema.anyObject, "The board after the change. Absent for trash and restore."),
                "changed": Schema.described(
                    Schema.count,
                    "How many things (for trash and restore, boards) it added or changed."),
                "nodes": Schema.described(
                    Schema.objects,
                    "What it added or changed, as it is now; the first \(nodesShown)."),
                "removedIds": Schema.ids, "missing": Schema.ids,
                "activityId": Schema.nullableID, "batchId": Schema.nullableID,
            ], required: ["changed", "activityId", "batchId"]),
        annotations: .init(readOnly: false, destructive: true, idempotent: false, openWorld: false),
        scope: .canvas
    ) { context, args in
        let action = try check(args)
        guard let id = args.string("id") else {
            let result = try await context.call(
                "boards.create",
                .object(args.pick(["name", "itemIds", "collectionId", "layout"])))
            return await done("Created the board", result, context)
        }
        // An agent sends several calls at once. They are done one after another, in any order, so
        // that each sees what the ones before it put there.
        return try await context.turns.take(id) {
            try await edit(action, .string(id), args, context)
        }
    }

    private static func edit(
        _ action: String, _ board: JSON, _ args: Arguments, _ context: Context
    ) async throws -> ToolOutput {
        switch action {
        case "rename":
            let result = try await context.call(
                "boards.update", .object(args.pick(["id", "name"])))
            return await done("Renamed the board", result, context)
        case "add":
            let result = try await context.call(
                "boards.addItems",
                .object(args.pick(["id", "itemIds", "layout", "gap", "frameId"])))
            return await done("Added to the board", result, context)
        case "arrange":
            var params = args.pick(["id", "nodeIds", "layout", "order", "gap"])
            params["layout"] = params["layout"] ?? "rows"
            do {
                let result = try await context.call("boards.arrange", .object(params))
                return await done("Arranged the board", result, context)
            } catch let error as ToolError
                where error.details?["reason"]?.string == "stale_rev"
            {
                throw ToolError.boardBusy
            }
        case "write":
            let entries = args["words"]?.array ?? []
            try checkWords(entries)
            // Words that are only changed need no place, so nothing is read for them.
            let result =
                entries.allSatisfy { $0["nodeId"] != nil }
                ? try await apply(write(entries, among: BoardPlaces(nodes: [])), to: board, context)
                : try await place(on: board, context) { try write(entries, among: $0) }
            return await done("Wrote on the board", result, context)
        case "take":
            let ops = (args["takes"]?.array ?? []).map { entry -> JSON in
                [
                    "op": "set", "id": entry["nodeId"] ?? .null,
                    "set": ["item": ["take": entry["take"] ?? .null]],
                ]
            }
            return await done(
                "Said what to take", try await apply(ops, to: board, context), context)
        case "color":
            let result = try await place(on: board, context) { try color(args, among: $0) }
            return await done("Put colors on the board", result, context)
        case "move":
            var before: BoardPlaces?
            let result = try await place(on: board, context) { places in
                // Where they were when they were first looked at: whoever moves one meanwhile has
                // the last word, and this move is refused.
                let first = before ?? places
                before = first
                return try move(args, among: places, from: first)
            }
            return await done("Moved them", result, context)
        case "lift", "put_back":
            return try await lift(action == "lift", board, args, context)
        case "remove":
            let ops = args.strings("nodeIds").map { id -> JSON in
                ["op": "remove", "id": .string(id)]
            }
            return await done(
                "Took them off the board", try await apply(ops, to: board, context), context)
        default:
            let result = try await context.call("boards.\(action)", ["ids": [board]])
            if let missing = result["missing"]?.array, !missing.isEmpty {
                throw ToolError.notFound("No board has that id.")
            }
            return await done(
                action == "trash"
                    ? "Moved the board to the Trash" : "Brought the board back from the Trash",
                result, context)
        }
    }

    /// The action, once every argument it needs is there and none that it would pass over.
    private static func check(_ args: Arguments) throws -> String {
        let name = args.string("action") ?? ""
        guard let action = actions.first(where: { $0.name == name }) else {
            throw ToolError.invalid("unknown action", path: "$.action")
        }
        if let absent = action.needs.first(where: { !args.has($0) }) {
            throw ToolError.invalid("required for \(name)", path: "$.\(absent)")
        }
        let known = Set(action.needs + action.takes + ["action"])
        if let extra = args.json.object?.keys.sorted().first(where: { !known.contains($0) }) {
            throw ToolError.invalid("\(name) does not take this", path: "$.\(extra)")
        }
        return name
    }

    /// The most things a result carries: enough to go on with, not a whole board in every answer.
    static let nodesShown = 100

    static func done(_ what: String, _ result: JSON, _ context: Context) async -> ToolOutput {
        let nodes = result["nodes"]?.array ?? []
        let removed = result["removedIds"]?.array ?? []
        let missing = result["missing"]?.array ?? []
        let activity = result["activityId"] ?? .null
        var out: [String: JSON] = [
            "changed": .int(result["changed"]?.int ?? nodes.count), "activityId": activity,
            "batchId": await WriteTools.batch(context),
        ]
        if let board = result["board"] {
            out["board"] = board
            out["nodes"] = .array(Array(nodes.prefix(nodesShown)))
            out["removedIds"] = .array(removed)
        }
        if result["missing"] != nil { out["missing"] = .array(missing) }
        var summary = activity.isNull ? "Nothing changed" : what
        if !nodes.isEmpty { summary += ": \(counted(nodes.count, "thing")) added or changed" }
        if !removed.isEmpty { summary += "; \(removed.count) removed" }
        if !missing.isEmpty { summary += "; \(counted(missing.count, "item")) not found" }
        return ToolOutput(summary: summary + ".", structured: .object(out))
    }

    // MARK: Operations, with the places worked out

    private static func apply(
        _ ops: [JSON], to board: JSON, expectedRev: JSON? = nil, _ context: Context
    ) async throws -> JSON {
        var params: [String: JSON] = ["id": board, "ops": .array(ops)]
        params["expectedRev"] = expectedRev
        return try await context.call("boards.applyOps", .object(params))
    }

    /// How long is waited, each time someone else changed the board while a place was worked out,
    /// before it is worked out again. Someone else was done each time, so whoever has only a few
    /// things to do is through before these three seconds are.
    static let waits: [Duration] = [25, 50, 100, 200, 400, 800, 1600].map { .milliseconds($0) }

    /// Reads the board, works out operations from what is there, and does them only if nothing has
    /// changed since; otherwise it waits a moment and reads again. So nothing lands on what the
    /// person, or another agent, put there in between.
    private static func place(
        on board: JSON, _ context: Context, _ plan: (BoardPlaces) throws -> [JSON]
    ) async throws -> JSON {
        try await revise(board, context) { nodes, _ in try plan(BoardPlaces(nodes: nodes)) }
    }

    /// The same, given the things on the board, and the items shown, as they are.
    static func revise(
        _ board: JSON, _ context: Context, _ plan: ([JSON], [JSON]) async throws -> [JSON]
    ) async throws -> JSON {
        var waits = waits
        while true {
            let found = try await context.call("boards.get", ["id": board])
            let ops = try await plan(
                found["nodes"]?.array ?? [], found["items"]?.array ?? [])
            guard !ops.isEmpty else { return ["board": found["board"] ?? .null] }
            do {
                return try await apply(
                    ops, to: board, expectedRev: found["board"]?["rev"], context)
            } catch let error as ToolError
                where error.details?["reason"]?.string == "stale_rev"
            {
                guard !waits.isEmpty else { throw ToolError.boardBusy }
                await context.configuration.sleep(waits.removeFirst())
            }
        }
    }

    /// Refuses a place past the edge of what a board can hold, naming what was sent.
    private static func checkRoom(_ boxes: [BoardPlaces.Box], _ what: String, path: String) throws {
        let edge = API.Limits.boardCoordMax
        guard boxes.contains(where: { abs($0.x) > edge || abs($0.y) > edge }) else { return }
        throw ToolError.noRoom(what, path: path)
    }

    private static func side(_ args: Arguments) -> BoardPlaces.Side {
        args.string("side").flatMap(BoardPlaces.Side.init) ?? .below
    }

    /// The thing `of` names; nil when it names none, which means everything on the board.
    private static func anchor(_ args: Arguments, _ places: BoardPlaces, _ path: String) throws
        -> BoardPlaces.Thing?
    {
        guard let id = args.string("of") else { return nil }
        guard let thing = places.thing(id) else {
            throw ToolError.notFound("Nothing on the board has the id in \(path).")
        }
        return thing
    }

    private static func checkWords(_ entries: [JSON]) throws {
        for (index, entry) in entries.enumerated() {
            let path = "$.words[\(index)]"
            if entry["nodeId"] == nil {
                if entry["text"] == nil {
                    throw ToolError.invalid("required for new words", path: "\(path).text")
                }
                if entry["color"]?.isNull == true {
                    throw ToolError.invalid("leave it out for new words", path: "\(path).color")
                }
            } else if let key = ["side", "of"].first(where: { entry[$0] != nil }) {
                throw ToolError.invalid(
                    "words that are there keep their place; use move", path: "\(path).\(key)")
            } else if !(["text"] + style).contains(where: { entry[$0] != nil }) {
                throw ToolError.invalid("name what to change", path: path)
            }
        }
    }

    private static func write(_ entries: [JSON], among found: BoardPlaces) throws -> [JSON] {
        var places = found
        var ops: [JSON] = []
        for (index, entry) in entries.enumerated() {
            let args = Arguments(json: entry)
            let text = JSON.object(args.pick(["text"] + style))
            if let id = entry["nodeId"] {
                ops.append(["op": "set", "id": id, "set": ["text": text]])
                continue
            }
            let anchor = try anchor(args, places, "words[\(index)].of")
            let side = side(args)
            let size = args.string("size") ?? "m"
            let room = BoardWords.room(
                size, side, of: anchor?.box ?? places.bounds, everything: anchor == nil)
            var (w, h) = BoardWords.box(
                args.string("text") ?? "", size: size, mono: args.string("face") == "mono",
                bold: args.bool("bold") == true, room: room)
            // Words set to the middle or the right are so within the whole width of a line, and that
            // stands at the middle or the right of what they go with.
            let along = args.string("align").flatMap(BoardPlaces.Along.init) ?? .left
            if along != .left { w = room }
            h = max(h, 1)
            let (box, frame) = places.place(w: w, h: h, side, of: anchor, along: along)
            try checkRoom([box], "words[\(index)]", path: "$.words[\(index)]")
            places.add(box, frame: frame)
            ops.append(add(box, frame, "text", text))
        }
        return ops
    }

    private static func color(_ args: Arguments, among places: BoardPlaces) throws -> [JSON] {
        let anchor = try anchor(args, places, "of")
        let side = side(args)
        let colors = args["colors"]?.array ?? []
        // As the app lays a picture's own colors under it (`swatchBoxes` in packages/canvas): 74 by
        // 102, narrower where the thing they belong to is.
        let gap = BoardPlaces.gap
        let count = Double(colors.count)
        var w = 74.0
        if let anchor, side == .below || side == .above {
            w = min(w, max(24, (anchor.box.w - gap * (count - 1)) / count))
        }
        let (row, frame) = places.place(
            w: count * (w + gap) - gap, h: 102, side, of: anchor)
        let boxes = colors.indices.map {
            BoardPlaces.Box(x: row.x + Double($0) * (w + gap), y: row.y, w: w, h: row.h)
        }
        try checkRoom(boxes, "these colors", path: "$.colors")
        return zip(colors, boxes).map { add($1, frame, "color", ["color": $0]) }
    }

    private static func add(
        _ box: BoardPlaces.Box, _ frame: String?, _ kind: String, _ what: JSON
    ) -> JSON {
        var node: [String: JSON] = [
            "x": .double(box.x), "y": .double(box.y), "w": .double(box.w), "h": .double(box.h),
            kind: what,
        ]
        if let frame { node["frameId"] = .string(frame) }
        return ["op": "add", "node": .object(node)]
    }

    private static func move(
        _ args: Arguments, among places: BoardPlaces, from first: BoardPlaces
    ) throws -> [JSON] {
        let named = Set(args.strings("nodeIds"))
        let here = Set(places.things.map(\.id))
        guard named.isSubset(of: here) else {
            throw ToolError.notFound("Something in nodeIds is not on the board.")
        }
        // A frame takes along what it holds.
        let moving = places.things.filter {
            named.contains($0.id) || $0.frame.map(named.contains) == true
        }
        let ids = Set(moving.map(\.id))
        var others = places
        others.things.removeAll { ids.contains($0.id) }
        if let of = args.string("of"), ids.contains(of) {
            throw ToolError.invalid("it is one of the things to move", path: "$.of")
        }
        let anchor = try anchor(args, others, "of")
        // With nothing else on the board there is nothing to be beside.
        guard let block = BoardPlaces.Box.around(moving.map(\.box)), !others.things.isEmpty else {
            return []
        }
        let (box, frame) = others.place(
            w: block.w, h: block.h, side(args), of: anchor,
            mayJoinFrame: !moving.contains(where: \.isFrame))
        let (dx, dy) = (box.x - block.x, box.y - block.y)
        try checkRoom(
            moving.map {
                BoardPlaces.Box(x: $0.box.x + dx, y: $0.box.y + dy, w: $0.box.w, h: $0.box.h)
            }, "these things", path: "$.nodeIds")
        return moving.map { thing in
            var set: [String: JSON] = [
                "x": .double(thing.box.x + dx), "y": .double(thing.box.y + dy),
            ]
            if !thing.isFrame, thing.frame.map(ids.contains) != true, thing.frame != frame {
                set["frameId"] = frame.map(JSON.string) ?? .null
            }
            let was = first.thing(thing.id)?.box ?? thing.box
            return [
                "op": "set", "id": .string(thing.id), "set": .object(set),
                "expect": ["x": .double(was.x), "y": .double(was.y)],
            ]
        }
    }
}
