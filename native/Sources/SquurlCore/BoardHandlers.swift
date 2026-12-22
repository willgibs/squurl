import Foundation
import SquurlModels
import SquurlStore

/// The boards commands (packages/api/README.md, "Boards"). Each change is worked out on a draft
/// inside the store's write, so two clients never plan on what the other has just changed.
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
            let missing = try put(
                wanted, on: &draft, params.layout, gap: BoardLayout.gap, at: nil, frame: nil)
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
        let (change, missing) = try await edit(call, params.id) { draft in
            try put(
                params.itemIds, on: &draft, params.layout, gap: params.gap ?? BoardLayout.gap,
                at: params.at, frame: params.frameId)
        }
        return API.BoardsAddItemsResult(
            board: change.board, previousRev: change.previousRev, nodes: change.nodes,
            removedIds: change.removedIds, items: change.items, activityId: change.activityId,
            missing: missing)
    }

    static func arrange(_ call: Call, _ params: API.BoardsArrangeParams) async throws
        -> API.BoardChangeResult
    {
        try await edit(call, params.id) { draft in try arrange(params, &draft) }.result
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
        call.wrote(activity)
        guard let board = change.board else { throw CoreError(.internal, "the board is gone") }
        return (
            API.BoardChangeResult(
                board: board, previousRev: Int(change.previousRev), nodes: change.nodes,
                removedIds: change.removed, items: change.items, activityId: activity), value
        )
    }

    /// Names the board when it is the board that is missing.
    private static func onBoard<T>(_ id: BoardID, _ body: () async throws -> T) async throws -> T {
        do { return try await body() } catch StoreError.notFound {
            throw CoreError.notFound("board", id.rawValue)
        }
    }

    // MARK: Places

    /// Puts items on the board as one block, each once, in front of what is there. Returns those
    /// that do not exist.
    private static func put(
        _ wanted: [ItemID], on draft: inout BoardDraft, _ layout: API.BoardLayout?, gap: Double,
        at: API.BoardPoint?, frame id: NodeID?
    ) throws -> [ItemID] {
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
        guard !found.isEmpty else { return missing }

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
        for (item, box) in zip(found, placed.boxes) {
            draft.add(
                API.BoardNode(
                    id: draft.newID(), x: box.x, y: box.y, w: box.w, h: box.h,
                    z: BoardOps.inFront(of: draft.top(in: id)), frameId: id,
                    item: API.BoardNodeItem(itemId: item.id)))
        }
        grow(frame, to: placed.frameHeight, on: &draft)
        return missing
    }

    private static func arrange(_ params: API.BoardsArrangeParams, _ draft: inout BoardDraft) throws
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
        guard let first = loose.first else { return }
        let layout = BoardLayout.Name(params.layout)
        let order =
            params.order == .given
            ? Array(loose.indices)
            : BoardLayout.readingOrder(layout, loose.map(BoardLayout.Box.init))
        let things = order.map { loose[$0] }
        let items = try draft.items(things.compactMap { $0.item?.itemId })
        let frame = first.frameId.flatMap { draft.thing($0) }
        let placed = BoardLayout.placeAgain(
            layout,
            things.map { BoardLayout.Thing($0, item: $0.item?.itemId.flatMap { items[$0] }) },
            now: things.map(BoardLayout.Box.init), gap: params.gap ?? BoardLayout.gap,
            frame: frame.map(BoardLayout.Box.init))
        try check(placed)
        for (var thing, box) in zip(things, placed.boxes) {
            (thing.x, thing.y, thing.w, thing.h) = (box.x, box.y, box.w, box.h)
            draft.put(thing)
        }
        grow(frame, to: placed.frameHeight, on: &draft)
    }

    private static func check(_ placed: BoardLayout.Placed) throws {
        try BoardOps.checkFits(placed.boxes.flatMap { [$0.x, $0.y, $0.w, $0.h] })
        try BoardOps.checkFits([placed.frameHeight ?? 0])
    }

    private static func grow(
        _ frame: API.BoardNode?, to height: Double?, on draft: inout BoardDraft
    ) {
        guard var frame, let height, height != frame.h else { return }
        frame.h = height
        draft.put(frame)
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
}

extension BoardLayout.Thing {
    /// An item as it arrives: its picture's shape, or its crop's.
    init(_ item: API.BoardItem, crop: API.BoardCrop? = nil) {
        self = .new(
            width: Double(item.width) * (crop?.w ?? 1), height: Double(item.height) * (crop?.h ?? 1)
        )
    }

    /// A thing as it stands: an item gets its picture's shape again, anything else keeps its box's.
    init(_ node: API.BoardNode, item: API.BoardItem?) {
        let ratio: Double
        if let item, item.width > 0, item.height > 0 {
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
