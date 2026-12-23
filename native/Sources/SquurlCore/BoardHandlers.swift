import Foundation
import SquurlModels
import SquurlStore

/// The boards commands (packages/api/README.md, "Boards"). Each change is worked out on a draft
/// inside the store's write, so two clients never plan on what the other has just changed.
/// A layout can take a second on a full board: `boards.arrange` and `boards.addItems` are worked out
/// beside the write, which they only reach if nothing changed meanwhile (`layOut`).
enum BoardHandlers {
    // MARK: Reading

    static func list(_ call: Call, _ params: API.BoardsListParams) async throws
        -> API.BoardsListResult
    {
        // A cover is for the app's own list; what is on a board an agent reads with `boards.get`,
        // which is recorded.
        let (boards, items) = try await call.store.boards(
            holding: params.itemIds, trashed: params.trashed ?? false,
            previews: call.caller.kind == .app)
        return API.BoardsListResult(boards: boards, items: items)
    }

    static func get(_ call: Call, _ params: API.BoardsGetParams) async throws -> API.BoardsGetResult
    {
        guard let found = try await call.store.board(params.id) else {
            throw CoreError.notFound("board", params.id.rawValue)
        }
        return API.BoardsGetResult(board: found.board, nodes: found.nodes, items: found.items)
    }

    // MARK: The board itself

    static func create(_ call: Call, _ params: API.BoardsCreateParams) async throws
        -> API.BoardsCreateResult
    {
        if params.itemIds != nil, params.collectionId != nil {
            throw BoardOps.invalid(
                "$.params.collectionId", "not together with itemIds", "boards.create")
        }
        let (change, activity, missing) = try await call.store.createBoard(context: call.context) {
            draft in
            var name = params.name
            var wanted = params.itemIds ?? []
            if let id = params.collectionId {
                guard let collection = try draft.collection(id) else {
                    throw CoreError.notFound("collection", id.rawValue)
                }
                name = name ?? collection.name
                wanted = collection.items
            }
            let (things, missing) = try place(
                wanted, on: &draft, params.layout, gap: BoardLayout.gap, at: nil, frame: nil)
            for thing in things { draft.add(thing) }
            return (name ?? "Untitled", missing)
        }
        call.wrote(activity)
        guard let board = change.board else { throw CoreError(.internal, "the board is gone") }
        return API.BoardsCreateResult(
            board: board, nodes: change.nodes, items: change.items, missing: missing,
            activityId: activity)
    }

    static func update(_ call: Call, _ params: API.BoardsUpdateParams) async throws
        -> API.BoardsUpdateResult
    {
        let (board, activity) = try await onBoard(params.id) {
            try await call.store.renameBoard(params.id, to: params.name, context: call.context)
        }
        call.wrote(activity)
        return API.BoardsUpdateResult(board: board, activityId: activity)
    }

    static func trash(_ call: Call, _ params: API.BoardIDsParams) async throws
        -> API.BoardsStateResult
    {
        try await state(call, params, trashed: true)
    }

    static func restore(_ call: Call, _ params: API.BoardIDsParams) async throws
        -> API.BoardsStateResult
    {
        try await state(call, params, trashed: false)
    }

    private static func state(_ call: Call, _ params: API.BoardIDsParams, trashed: Bool)
        async throws -> API.BoardsStateResult
    {
        let change = try await call.store.setBoards(
            params.ids, trashed: trashed, context: call.context)
        call.wrote(change.activity)
        return API.BoardsStateResult(
            changed: change.changed.count, unchanged: change.unchanged, missing: change.missing,
            activityId: change.activity)
    }

    static func deleteForever(_ call: Call, _ params: API.BoardIDsParams) async throws
        -> API.BoardsDeleteForeverResult
    {
        let outcome = try await call.store.deleteBoardsForever(params.ids, context: call.context)
        call.wrote(outcome.activity)
        return API.BoardsDeleteForeverResult(
            deleted: outcome.deleted, notInTrash: outcome.notInTrash, missing: outcome.missing,
            activityId: outcome.activity)
    }

    // MARK: What is on it

    static func applyOps(_ call: Call, _ params: API.BoardsApplyOpsParams) async throws
        -> API.BoardChangeResult
    {
        let issues = BoardOps.issues(params.ops)
        guard issues.isEmpty else {
            throw CoreError.invalid("\(BoardOps.command): invalid request", issues: issues)
        }
        return try await edit(call, params.id, expectedRev: params.expectedRev) { draft in
            try BoardOps.apply(params.ops, to: &draft)
        }.result
    }

    static func addItems(_ call: Call, _ params: API.BoardsAddItemsParams) async throws
        -> API.BoardsAddItemsResult
    {
        let (laid, activity, missing) = try await onBoard(params.id) {
            // Unlike `boards.arrange` it is never refused because the board keeps changing.
            try await call.store.layOut(
                params.id, command: call.command, context: call.context, patience: nil
            ) { draft in
                try place(
                    params.itemIds, on: &draft, params.layout, gap: params.gap ?? BoardLayout.gap,
                    at: params.at, frame: params.frameId)
            }
        }
        let change = try answer(call, laid, activity)
        return API.BoardsAddItemsResult(
            board: change.board, previousRev: change.previousRev, nodes: change.nodes,
            removedIds: change.removedIds, items: change.items, activityId: change.activityId,
            missing: missing)
    }

    static func arrange(_ call: Call, _ params: API.BoardsArrangeParams) async throws
        -> API.BoardChangeResult
    {
        let (change, activity) = try await onBoard(params.id) {
            try await call.store.moveOnBoard(
                params.id, command: call.command, context: call.context
            ) { draft in try arrange(params, &draft) }
        }
        return try answer(call, change, activity)
    }

    /// Changes what is on a board, and answers with it.
    private static func edit<T: Sendable>(
        _ call: Call, _ id: BoardID, expectedRev: Int? = nil,
        _ body: @escaping @Sendable (inout BoardDraft) throws -> T
    ) async throws -> (result: API.BoardChangeResult, T) {
        let (change, activity, value) = try await onBoard(id) {
            try await call.store.editBoard(
                id, command: call.command, expectedRev: expectedRev.map(Int64.init),
                context: call.context, body)
        }
        return (try answer(call, change, activity), value)
    }

    private static func answer(_ call: Call, _ change: BoardChange, _ activity: ActivityID?) throws
        -> API.BoardChangeResult
    {
        call.wrote(activity)
        guard let board = change.board else { throw CoreError(.internal, "the board is gone") }
        return API.BoardChangeResult(
            board: board, previousRev: Int(change.previousRev), nodes: change.nodes,
            removedIds: change.removed, items: change.items, activityId: activity)
    }

    /// Names the board when it is the board that is missing.
    private static func onBoard<T>(_ id: BoardID, _ body: () async throws -> T) async throws -> T {
        do { return try await body() } catch StoreError.notFound {
            throw CoreError.notFound("board", id.rawValue)
        }
    }

    // MARK: Places

    /// Items as one block on the board, each once, in front of what is there; with them the frame
    /// they are in, when it has to grow, and what makes room for it. Then the items that do not
    /// exist.
    private static func place(
        _ wanted: [ItemID], on draft: inout BoardDraft, _ layout: API.BoardLayout?, gap: Double,
        at: API.BoardPoint?, frame id: NodeID?
    ) throws -> (things: [API.BoardNode], result: [ItemID]) {
        var frame: API.BoardNode?
        if let id {
            guard let found = draft.thing(id) else {
                throw CoreError.notFound("frame", id.rawValue)
            }
            guard found.frame != nil else {
                throw BoardOps.invalid(
                    "$.params.frameId", "\(id.rawValue) is not a frame", "boards.addItems")
            }
            frame = found
        }
        var seen = Set<ItemID>()
        let ids = wanted.filter { seen.insert($0).inserted }
        let items = try draft.items(ids)
        let found = ids.compactMap { items[$0] }
        let missing = ids.filter { items[$0] == nil }
        guard draft.count + found.count <= API.Limits.boardNodesMax else { throw BoardOps.full() }
        guard !found.isEmpty else { return ([], missing) }

        let there = draft.boxes
        let placed = BoardLayout.placeNew(
            BoardLayout.Name(layout), found.map { BoardLayout.Thing($0) }, gap: gap,
            at: at.map { (BoardLayout.hundredth($0.x), BoardLayout.hundredth($0.y)) },
            bounds: BoardLayout.bounds(there.map(BoardLayout.Box.init)),
            frame: frame.map(BoardLayout.Box.init),
            held: id.flatMap { id in
                BoardLayout.bounds(there.filter { $0.frameId == id }.map(BoardLayout.Box.init))
            })
        try check(placed)
        var top = draft.top(in: id)
        let new = zip(found, placed.boxes).map { item, box -> API.BoardNode in
            let z = BoardOps.inFront(of: top)
            top = z
            return API.BoardNode(
                id: draft.newID(), x: box.x, y: box.y, w: box.w, h: box.h, z: z, frameId: id,
                item: API.BoardNodeItem(itemId: item.id))
        }
        return (new + (try grow(frame, to: placed.frameHeight, gap, on: &draft)), missing)
    }

    /// The things as `boards.arrange` puts them: those laid out, the words that go with them, and
    /// the frame, which may have to grow, with what makes room for it.
    private static func arrange(_ params: API.BoardsArrangeParams, _ draft: inout BoardDraft) throws
        -> [API.BoardNode]
    {
        var picked: [API.BoardNode] = []
        if let ids = params.nodeIds {
            var seen = Set<NodeID>()
            for id in ids where seen.insert(id).inserted {
                guard let node = draft.thing(id) else {
                    throw CoreError.notFound("thing", id.rawValue)
                }
                picked.append(node)
            }
        } else {
            for box in draft.boxes.paintOrder() where box.frameId == nil {
                if let node = draft.thing(box.id) { picked.append(node) }
            }
        }
        guard Set(picked.map(\.frameId)).count <= 1 else {
            throw BoardOps.invalid(
                "$.params.nodeIds", "all on the board itself, or in one frame", "boards.arrange")
        }
        let loose = picked.filter { $0.item != nil || $0.color != nil }
        guard let first = loose.first else { return [] }
        let layout = BoardLayout.Name(params.layout)
        func read(_ some: [API.BoardNode], _ layout: BoardLayout.Name) -> [API.BoardNode] {
            params.order == .given
                ? some
                : BoardLayout.readingOrder(layout, some.map(BoardLayout.Box.init)).map { some[$0] }
        }
        let pictures = loose.filter { $0.item != nil }
        let isMixed = !pictures.isEmpty && pictures.count < loose.count
        let things = read(isMixed ? pictures : loose, layout)
        let colors = isMixed ? read(loose.filter { $0.item == nil }, .rows) : []
        let items = try draft.items(things.compactMap { $0.item?.itemId })
        let frame = first.frameId.flatMap { draft.thing($0) }
        let laid = things + colors
        let around = around(laid, on: &draft)
        let gap = params.gap ?? BoardLayout.gap
        var top = draft.top(in: first.frameId)
        let placed = BoardLayout.placeAgain(
            layout,
            things.map { BoardLayout.Thing($0, item: $0.item?.itemId.flatMap { items[$0] }) },
            now: things.map(BoardLayout.Box.init), gap: gap,
            frame: frame.map(BoardLayout.Box.init),
            stays: around.stays, colors: colors.map(BoardLayout.Box.init), beside: around.beside)
        try check(placed)
        let boxes = placed.boxes + placed.strip
        var out = laid
        for (i, box) in boxes.enumerated() {
            (out[i].x, out[i].y, out[i].w, out[i].h) = (box.x, box.y, box.w, box.h)
        }
        // The words on a thing go with it, and nothing comes to lie in front of what was in front.
        let painted = zip(laid, boxes).enumerated().map {
            Painted(index: $0, z: $1.0.z, id: $1.0.id, box: $1.1)
        }
        for (var node, on) in around.over {
            var box = BoardLayout.Box(node)
            if let on {
                box = BoardLayout.carried(
                    box, from: BoardLayout.Box(laid[on]), to: boxes[on],
                    edge: node.text.flatMap { .init(rawValue: $0.align.rawValue) } ?? .left)
            }
            (node.x, node.y) = (box.x, box.y)
            if painted.contains(where: { BoardLayout.covers(box, $0.box) && !$0.isBehind(node) }) {
                top = BoardOps.inFront(of: top)
                node.z = top ?? node.z
            }
            try BoardOps.checkFits([node.x, node.y])
            out.append(node)
        }
        return out + (try grow(frame, to: placed.frameHeight, gap, on: &draft))
    }

    /// What stands around things that are laid out, on the board itself or in the frame they are in.
    private struct Around {
        /// Not to be covered: everything that is not laid out, a frame's title too.
        var stays: [BoardLayout.Box] = []
        /// Words in front of the things that only touch them: not to be covered either.
        var beside: [BoardLayout.Box] = []
        /// What lies in front of the things and stays there, back to front: words with the thing
        /// they go with, as its place among those laid out.
        var over: [(node: API.BoardNode, on: Int?)] = []
    }

    /// An item or a color, without what is on it: each thing beside those laid out is compared with
    /// all of them, and copying whole nodes for that takes seconds on a full board.
    private struct Painted {
        /// Its place among those laid out, if it is one.
        var index: Int?
        var z: Double
        var id: NodeID
        var box: BoardLayout.Box

        func isBehind(_ node: API.BoardNode) -> Bool {
            z != node.z ? z < node.z : id < node.id
        }
    }

    /// `things` in the order they are laid out in.
    private static func around(_ things: [API.BoardNode], on draft: inout BoardDraft) -> Around {
        var out = Around()
        guard let first = things.first else { return out }
        let laid = Dictionary(
            zip(things.map(\.id), things.indices), uniquingKeysWith: { first, _ in first })
        let nodes = draft.boxes.paintOrder().filter { $0.frameId == first.frameId }
            .compactMap { draft.thing($0.id) }
        let painted = nodes.filter { $0.item != nil || $0.color != nil }.map {
            Painted(index: laid[$0.id], z: $0.z, id: $0.id, box: BoardLayout.Box($0))
        }
        for node in nodes where laid[node.id] == nil {
            let box = BoardLayout.Box(node)
            let under =
                node.text != nil || node.arrow != nil
                ? painted.filter { BoardLayout.covers(box, $0.box) && $0.isBehind(node) } : []
            let mine = under.filter { $0.index != nil }
            if mine.isEmpty {
                let titled = node.frame.map { !$0.title.isEmpty } ?? false
                let title = titled ? BoardLayout.titleRoom : 0
                out.stays.append(
                    BoardLayout.Box(x: box.x, y: box.y - title, w: box.w, h: box.h + title))
            } else if node.arrow != nil {
                out.over.append((node, nil))
            } else {
                switch BoardLayout.lying(box, on: under.map(\.box)) {
                case .on(let at):
                    // What they are the caption of may be one that stays: then they stay as it does.
                    if let index = under[at].index {
                        out.over.append((node, index))
                    } else {
                        out.beside.append(box)
                    }
                case .across, .beside:
                    if BoardLayout.lying(box, on: mine.map(\.box)) == .across {
                        out.over.append((node, nil))
                    } else {
                        out.beside.append(box)
                    }
                }
            }
        }
        return out
    }

    private static func check(_ placed: BoardLayout.Placed) throws {
        try BoardOps.checkFits(
            (placed.boxes + placed.strip).flatMap { [$0.x, $0.y, $0.w, $0.h] })
        try BoardOps.checkFits([placed.frameHeight ?? 0])
    }

    /// A frame as high as what is laid out in it needs, and what makes room for it below: the
    /// things as they are to be, of all but the frame no more than their box, order and frame.
    private static func grow(
        _ frame: API.BoardNode?, to height: Double?, _ gap: Double, on draft: inout BoardDraft
    ) throws -> [API.BoardNode] {
        guard var frame, let height, height != frame.h else { return [] }
        let all = draft.boxes.paintOrder()
        let told = draft.arrowsAndFrames()
        var held: [NodeID: [API.BoardNode]] = [:]
        for node in all { if let id = node.frameId { held[id, default: []].append(node) } }
        let others = all.filter { $0.frameId == nil && $0.id != frame.id }
        let by = BoardLayout.room(
            under: BoardLayout.Box(frame), grownTo: height,
            others.map { node in
                let box = BoardLayout.Box(node)
                var standing = BoardLayout.Standing(boxes: [box])
                if let title = told[node.id]?.frame?.title, !title.isEmpty {
                    let room = BoardLayout.titleRoom
                    standing.boxes.append(
                        BoardLayout.Box(x: box.x, y: box.y - room, w: box.w, h: room))
                }
                for own in (held[node.id] ?? []).map(BoardLayout.Box.init) where !own.isIn(box) {
                    standing.boxes.append(own)
                }
                if let start = told[node.id]?.arrow?.start {
                    let isLeft = start == .topLeft || start == .bottomLeft
                    let isTop = start == .topLeft || start == .topRight
                    func corner(_ left: Bool, _ top: Bool) -> (x: Double, y: Double) {
                        (left ? box.x : box.x + box.w, top ? box.y : box.y + box.h)
                    }
                    standing.ends = [corner(isLeft, isTop), corner(!isLeft, !isTop)]
                }
                return standing
            }, gap: gap)
        frame.h = height
        var out = [frame]
        for (node, far) in zip(others, by) where far > 0 {
            for var one in [node] + (held[node.id] ?? []) {
                one.y = BoardLayout.hundredth(one.y + far)
                try BoardOps.checkFits([one.y])
                out.append(one)
            }
        }
        return out
    }
}

extension BoardLayout.Name {
    init(_ layout: API.BoardLayout?) {
        switch layout {
        case .rows?, nil: self = .rows
        case .columns?: self = .columns
        case .grid?: self = .grid
        }
    }
}

extension BoardLayout.Box {
    init(_ node: API.BoardNode) { self.init(x: node.x, y: node.y, w: node.w, h: node.h) }

    func isIn(_ b: Self) -> Bool {
        x >= b.x && y >= b.y && x + w <= b.x + b.w && y + h <= b.y + b.h
    }
}

extension API.BoardItem {
    /// A link that carries a picture of its page (one without is 0 by 0).
    var isPage: Bool { (kind == .url || kind == .post) && width > 0 && height > 0 }
}

extension BoardLayout.Thing {
    /// An item as it arrives: its picture's shape, or its crop's. A page's card is never cropped.
    init(_ item: API.BoardItem, crop: API.BoardCrop? = nil) {
        guard !item.isPage else {
            self = .page(width: Double(item.width), height: Double(item.height))
            return
        }
        self = .new(
            width: Double(item.width) * (crop?.w ?? 1), height: Double(item.height) * (crop?.h ?? 1)
        )
    }

    /// A thing as it stands: an item gets its picture's shape again, anything else keeps its box's.
    init(_ node: API.BoardNode, item: API.BoardItem?) {
        let ratio: Double
        if let item, item.isPage {
            ratio = BoardLayout.Thing(item).ratio
        } else if let item, item.width > 0, item.height > 0 {
            let crop = node.item?.crop
            ratio =
                (Double(item.width) * (crop?.w ?? 1)) / (Double(item.height) * (crop?.h ?? 1))
        } else {
            // As it stands, also when a layout made a very narrow thing less than 1 wide: a
            // hundredth is the least a box keeps.
            ratio = max(node.w, 0.01) / max(node.h, 0.01)
        }
        self.init(ratio: ratio, area: node.w * node.h)
    }
}
