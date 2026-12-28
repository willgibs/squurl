import Foundation
import GRDB
import SquurlModels

// Boards (packages/api/README.md, "Boards"). What is on one is changed through a `BoardDraft`.

/// A board with everything on it.
public struct BoardContents: Sendable {
    public var board: API.Board
    /// In paint order.
    public var nodes: [API.BoardNode]
    /// What is needed to draw each item they name.
    public var items: [API.BoardItem]
}

/// What moving boards to the trash, or bringing them back, did.
public struct BoardStateChange: Sendable, Hashable {
    public var changed: [BoardID] = []
    /// Already in the requested state.
    public var unchanged: [BoardID] = []
    public var missing: [BoardID] = []
    public var activity: ActivityID?
}

/// What deleting boards forever did.
public struct BoardDeletionOutcome: Sendable, Hashable {
    public var deleted: Int
    /// Ids that exist but are not in the trash: left alone.
    public var notInTrash: [BoardID]
    public var missing: [BoardID]
    /// The activity recording it (it cannot be undone); nil when nothing was deleted.
    public var activity: ActivityID?
}

extension LibraryStore {
    // MARK: Reading

    /// The boards in the trash or, without `trashed`, the others, the one changed last first; with
    /// `holding`, only those that hold one of these items. With `previews` each has the things its
    /// cover shows, and what those need to be drawn is in `items`.
    public func boards(holding: [ItemID]? = nil, trashed: Bool = false, previews: Bool)
        async throws -> (boards: [API.Board], items: [API.BoardItem])
    {
        try await pool.read { db in
            var sql = "SELECT * FROM boards WHERE trashed_at IS \(trashed ? "NOT NULL" : "NULL")"
            var arguments = StatementArguments()
            if let holding {
                sql += """
                     AND id IN (SELECT board_id FROM board_nodes
                                WHERE item_id IN (SELECT value FROM json_each(?)))
                    """
                arguments += [try Self.jsonList(holding.map(\.rawValue))]
            }
            let rows = try Row.fetchAll(
                db, sql: sql + " ORDER BY updated_at DESC, id DESC", arguments: arguments)
            guard previews else {
                return (
                    try rows.map { Self.boardView($0, extent: try Self.extent(db, $0["id"])) }, []
                )
            }
            var boards: [API.Board] = []
            var shown: [API.BoardNode] = []
            for row in rows {
                let things = try Self.things(db, on: row["id"], leavingLongWords: true)
                var board = Self.boardView(row, extent: Self.extent(things))
                let preview = try Self.preview(things, within: board.bounds) {
                    try Self.data(db, of: $0)
                }
                shown += preview
                board.preview = preview
                boards.append(board)
            }
            return (boards, try Self.boardItems(db, shownBy: shown))
        }
    }

    /// The boards out of the Trash that hold one of these items, the one changed last first, each with
    /// those of them that are on it. One query, whatever their number.
    public func boardsHolding(_ ids: [ItemID]) async throws -> [API.HoldingBoard] {
        let found = try await pool.read { db in
            try Row.fetchAll(
                db,
                sql: """
                    SELECT DISTINCT boards.id, boards.name, boards.updated_at, n.item_id
                    FROM board_nodes n JOIN boards ON boards.id = n.board_id
                    WHERE n.item_id IN (SELECT value FROM json_each(?)) AND boards.trashed_at IS NULL
                    ORDER BY boards.updated_at DESC, boards.id DESC
                    """, arguments: [try Self.jsonList(ids.map(\.rawValue))]
            ).map { row in
                API.HoldingBoard(
                    id: BoardID(unchecked: row["id"]), name: row["name"],
                    itemIds: [ItemID(unchecked: row["item_id"])])
            }
        }
        var boards: [API.HoldingBoard] = []
        for one in found {
            if boards.last?.id == one.id {
                boards[boards.count - 1].itemIds += one.itemIds
            } else {
                boards.append(one)
            }
        }
        guard ids.count > 1 else { return boards }
        // In the order they were asked for.
        let place = Dictionary(ids.enumerated().map { ($1, $0) }, uniquingKeysWith: min)
        for at in boards.indices {
            boards[at].itemIds.sort { place[$0, default: 0] < place[$1, default: 0] }
        }
        return boards
    }

    /// A board and everything on it, or nil.
    public func board(_ id: BoardID) async throws -> BoardContents? {
        try await pool.read { db in
            guard
                let row = try Row.fetchOne(
                    db, sql: "SELECT * FROM boards WHERE id = ?", arguments: [id.rawValue])
            else { return nil }
            let things = try Self.things(db, on: id.rawValue)
            let nodes = inPaintOrder(things, id: \.id, z: \.z, frame: \.frame).map { $0.node() }
            return BoardContents(
                board: Self.boardView(row, extent: Self.extent(things)), nodes: nodes,
                items: try Self.boardItems(db, shownBy: nodes))
        }
    }

    /// Everything on a board, in no order. Leaving long words, a text that would take pages to read
    /// comes without them (`isLong`): a board holds thousands of texts and its cover shows sixty.
    static func things(_ db: Database, on board: String, leavingLongWords: Bool = false) throws
        -> [BoardThing]
    {
        let columns = leavingLongWords ? BoardThing.columnsWithoutLongWords : BoardThing.columns
        let rows = try Row.fetchCursor(
            db.cachedStatement(sql: "SELECT \(columns) FROM board_nodes WHERE board_id = ?"),
            arguments: [board])
        var things: [BoardThing] = []
        while let row = try rows.next() { things.append(BoardThing(row)) }
        return things
    }

    /// What a thing is, whole.
    private static func data(_ db: Database, of id: NodeID) throws -> String? {
        try String.fetchOne(
            db.cachedStatement(sql: "SELECT data FROM board_nodes WHERE id = ?"),
            arguments: [id.rawValue])
    }

    /// How many things are on a board, and the box around them.
    struct Extent {
        var count = 0
        var bounds: API.BoardBounds?

        init(count: Int, left: Double, top: Double, right: Double, bottom: Double) {
            self.count = count
            guard count > 0 else { return }
            func hundredth(_ v: Double) -> Double { (v * 100 + 0.5).rounded(.down) / 100 }
            bounds = API.BoardBounds(
                x: left, y: top, w: hundredth(right - left), h: hundredth(bottom - top))
        }
    }

    static func extent(_ things: [BoardThing]) -> Extent {
        var (left, top) = (Double.infinity, Double.infinity)
        var (right, bottom) = (-Double.infinity, -Double.infinity)
        for thing in things {
            (left, top) = (min(left, thing.x), min(top, thing.y))
            (right, bottom) = (max(right, thing.x + thing.w), max(bottom, thing.y + thing.h))
        }
        return Extent(count: things.count, left: left, top: top, right: right, bottom: bottom)
    }

    static func extent(_ db: Database, _ board: String) throws -> Extent {
        let row = try Row.fetchOne(
            db.cachedStatement(
                sql: """
                    SELECT COUNT(*), coalesce(MIN(x), 0), coalesce(MIN(y), 0),
                        coalesce(MAX(x + w), 0), coalesce(MAX(y + h), 0)
                    FROM board_nodes WHERE board_id = ?
                    """), arguments: [board])
        guard let row else { return Extent(count: 0, left: 0, top: 0, right: 0, bottom: 0) }
        return Extent(count: row[0], left: row[1], top: row[2], right: row[3], bottom: row[4])
    }

    static func boardView(_ row: Row, extent: Extent) -> API.Board {
        API.Board(
            id: BoardID(unchecked: row["id"]), name: row["name"], nodeCount: extent.count,
            bounds: extent.bounds, createdAt: Date(millis: row["created_at"]),
            updatedAt: Date(millis: row["updated_at"]),
            trashedAt: (row["trashed_at"] as Int64?).map(Date.init(millis:)),
            trashedBy: stamp(row, "trashed_by"), rev: Int(row["rev"] as Int64))
    }

    /// The most code points of a text that a preview shows.
    static let previewWords = 500

    /// What a board's cover is drawn from, in paint order. `data` reads what `things` left out.
    static func preview(
        _ things: [BoardThing], within bounds: API.BoardBounds?, data: (NodeID) throws -> String?
    ) rethrows -> [API.BoardNode] {
        try shownOnCover(things, within: bounds).map { shown in
            var thing = shown
            if thing.isLong { thing.data = try data(thing.id) }
            var node = thing.node()
            if let text = node.text?.text, text.unicodeScalars.count > previewWords {
                node.text?.text = String(
                    String.UnicodeScalarView(text.unicodeScalars.prefix(previewWords)))
            }
            return node
        }
    }

    /// Everything or, past `boardPreviewMax`, one unbroken part of the board: what fits in the
    /// smallest opening of 3 to 2 from the top left corner of its bounds.
    private static func shownOnCover(_ things: [BoardThing], within bounds: API.BoardBounds?)
        -> [BoardThing]
    {
        func painted(_ some: [BoardThing]) -> [BoardThing] {
            inPaintOrder(some, id: \.id, z: \.z, frame: \.frame)
        }
        let most = API.Limits.boardPreviewMax
        guard let bounds, things.count > most else { return painted(things) }
        let reach = things.map {
            max(($0.x + $0.w - bounds.x) / 3, ($0.y + $0.h - bounds.y) / 2)
        }
        let nearest = things.indices.sorted {
            reach[$0] != reach[$1] ? reach[$0] < reach[$1] : things[$0].id < things[$1].id
        }.prefix(most)
        let shown = Set(nearest.map { things[$0].id })
        // What a frame holds is painted where the frame lies, also when the frame is not shown.
        let frames = Set(nearest.compactMap { things[$0].frame })
        return painted(things.filter { shown.contains($0.id) || frames.contains($0.id) })
            .filter { shown.contains($0.id) }
    }

    /// What is needed to draw the items `nodes` name, each once, in the order they are named.
    static func boardItems(_ db: Database, shownBy nodes: [API.BoardNode]) throws
        -> [API.BoardItem]
    {
        var seen = Set<ItemID>()
        let ids = nodes.compactMap { $0.item?.itemId }.filter { seen.insert($0).inserted }
        let found = try boardItems(db, ids)
        return ids.compactMap { found[$0] }
    }

    static func boardItems(_ db: Database, _ ids: [ItemID]) throws -> [ItemID: API.BoardItem] {
        guard !ids.isEmpty else { return [:] }
        let rows = try Row.fetchCursor(
            db.cachedStatement(
                sql: """
                    SELECT id, kind, \(layoutSize), placeholder, trashed_at FROM items
                    WHERE id IN (SELECT value FROM json_each(?))
                    """), arguments: [try jsonList(ids.map(\.rawValue))])
        var items: [ItemID: API.BoardItem] = [:]
        while let row = try rows.next() {
            let id = ItemID(unchecked: row[0])
            items[id] = API.BoardItem(
                id: id, kind: API.ItemKind(rawValue: row[1]) ?? .file, width: row[2],
                height: row[3],
                color: (row[4] as Int64?).map { Int(UInt32(truncatingIfNeeded: $0)) },
                trashedAt: (row[5] as Int64?).map(Date.init(millis:)))
        }
        return items
    }

    /// Ids as one argument, for `json_each`: a list can be longer than SQLite takes arguments.
    static func jsonList(_ ids: [String]) throws -> String {
        String(decoding: try JSONEncoder().encode(ids), as: UTF8.self)
    }

    // MARK: What a write did

    /// What a write did to one board, read inside its transaction. Unless `whole`, nothing is read
    /// that an event would leave out.
    static func boardChange(_ db: Database, _ track: BoardTracks.Track, whole: Bool) throws
        -> BoardChange
    {
        let id = BoardID(unchecked: track.id)
        var change = BoardChange(
            id: id, rev: track.rev, previousRev: track.previousRev, nodes: [], removed: [],
            items: [])
        if !track.isGone,
            let row = try Row.fetchOne(
                db.cachedStatement(sql: "SELECT * FROM boards WHERE id = ?"),
                arguments: [track.id])
        {
            change.board = boardView(row, extent: try extent(db, track.id))
        }
        let there = try things(db, on: track.id, among: track.things)
        change.removed = track.things.filter { there[$0] == nil && track.existed.contains($0) }
            .map(NodeID.init(unchecked:))
        change.truncated =
            !whole && max(there.count, change.removed.count) > API.Limits.boardEventNodesMax
        guard !change.truncated else {
            change.removed = []
            return change
        }
        change.nodes = track.things.compactMap { there[$0]?.node() }
        change.items = try boardItems(db, shownBy: change.nodes)
        return change
    }

    /// Those of `ids` that are on the board.
    private static func things(_ db: Database, on board: String, among ids: [String]) throws
        -> [String: BoardThing]
    {
        var found: [String: BoardThing] = [:]
        if ids.count > 200 {
            let wanted = Set(ids)
            for thing in try things(db, on: board) where wanted.contains(thing.id.rawValue) {
                found[thing.id.rawValue] = thing
            }
            return found
        }
        let one = try db.cachedStatement(
            sql: "SELECT \(BoardThing.columns) FROM board_nodes WHERE id = ? AND board_id = ?")
        for id in ids {
            if let row = try Row.fetchOne(one, arguments: [id, board]) {
                found[id] = BoardThing(row)
            }
        }
        return found
    }

    /// What an activity did to each board it touched, once: for the core to announce it. Nil when
    /// it touched none, or is no longer remembered.
    public func takeBoardChanges(of activity: ActivityID, upTo seq: Int64 = .max) -> [BoardChange]?
    {
        boardNews.take(activity, upTo: seq)
    }

    /// The same for an activity no longer remembered: each board as it is now, and `truncated`.
    public func boardsTouched(by activity: ActivityID) async throws -> [BoardChange] {
        try await pool.read { db in
            let rows = try Row.fetchAll(
                db,
                sql: """
                    SELECT entity_id, MAX(seq) AS rev FROM changes
                    WHERE activity_id = ? AND entity = 'boards' GROUP BY entity_id ORDER BY rev
                    """, arguments: [activity.rawValue])
            return try rows.map { row in
                let id: String = row["entity_id"]
                let now = try Row.fetchOne(
                    db, sql: "SELECT * FROM boards WHERE id = ?", arguments: [id])
                return BoardChange(
                    id: BoardID(unchecked: id),
                    board: try now.map { Self.boardView($0, extent: try Self.extent(db, id)) },
                    rev: row["rev"], previousRev: 0, nodes: [], removed: [], items: [],
                    truncated: true)
            }
        }
    }

    /// Refuses a change that would leave more on a board than it holds. A board can have more
    /// already, from another version: a change that adds nothing to it is never refused.
    static func checkRoom(_ db: Database, _ grown: BoardGrowth, on board: String) throws {
        if grown.things > 0 {
            let count = try Int.fetchOne(
                db.cachedStatement(sql: "SELECT COUNT(*) FROM board_nodes WHERE board_id = ?"),
                arguments: [board])
            if let count, count > API.Limits.boardNodesMax {
                throw StoreError.boardFull(API.Limits.boardNodesMax)
            }
        }
        if grown.words > 0, try !hasRoomForWords(db, on: board) {
            throw StoreError.boardFullOfWords(API.Limits.boardWordsMax)
        }
    }

    /// Whether the texts of a board have no more characters together than it holds.
    private static func hasRoomForWords(_ db: Database, on board: String) throws -> Bool {
        let most = API.Limits.boardWordsMax
        // No text has more characters than bytes, and SQLite knows the bytes without reading them:
        // nearly every board ends here.
        let bytes = try Int.fetchOne(
            db.cachedStatement(
                sql: """
                    SELECT coalesce(sum(octet_length(data)), 0) FROM board_nodes
                    WHERE board_id = ? AND kind = 'text'
                    """), arguments: [board])
        if let bytes, bytes <= most { return true }
        var words = 0
        let texts = try String.fetchCursor(
            db.cachedStatement(
                sql: """
                    SELECT data FROM board_nodes
                    WHERE board_id = ? AND kind = 'text' AND data IS NOT NULL
                    """), arguments: [board])
        while let data = try texts.next() {
            words += BoardThing.words(in: data)
            if words > most { return false }
        }
        return true
    }

    // MARK: The board itself

    /// Moves boards to the trash (`trashed`) or brings them back. Each id is reported as changed,
    /// unchanged (already so) or missing; one named twice counts once. The boards' `updated_at`
    /// stays: nothing on them changed.
    public func setBoards(_ ids: [BoardID], trashed: Bool, context: MutationContext? = nil)
        async throws -> BoardStateChange
    {
        var seen = Set<BoardID>()
        let unique = ids.filter { seen.insert($0).inserted }
        let context = context ?? MutationContext(client: appClientID)
        var (result, activity) = try await recordedWrite(
            trashed ? "boards.trash" : "boards.restore", context
        ) { tx in
            var change = BoardStateChange()
            var names: [String] = []
            for id in unique {
                let key: SQLRow = ["id": .text(id.rawValue)]
                guard let row = try tx.fetchRow("boards", key: key) else {
                    change.missing.append(id)
                    continue
                }
                guard ((row["trashed_at"] ?? .null) != .null) != trashed else {
                    change.unchanged.append(id)
                    continue
                }
                var set = try Self.stateColumns("trashed_at", trashed, tx, context)
                set["updated_at"] = nil
                try tx.update("boards", key: key, set: set)
                change.changed.append(id)
                names.append(Self.nameColumn(row))
            }
            tx.summary = ActivitySentence.boardState(trashed, names)
            return change
        }
        result.activity = activity
        return result
    }

    /// Deletes forever the boards among `ids` that are in the trash, with what is on them. The
    /// items stay in the library. Other ids are reported and left alone.
    public func deleteBoardsForever(_ ids: [BoardID], context: MutationContext? = nil)
        async throws -> BoardDeletionOutcome
    {
        let wanted = ids.map(\.rawValue)
        let body = boardDeletion(kind: "boards.deleteForever", context) { db in
            var trashed: [String] = []
            var (notInTrash, missing): ([BoardID], [BoardID]) = ([], [])
            var seen = Set<String>()
            for id in wanted where seen.insert(id).inserted {
                let row = try Row.fetchOne(
                    db, sql: "SELECT trashed_at FROM boards WHERE id = ?", arguments: [id])
                if let row {
                    if (row["trashed_at"] as Int64?) != nil {
                        trashed.append(id)
                    } else {
                        notInTrash.append(BoardID(unchecked: id))
                    }
                } else {
                    missing.append(BoardID(unchecked: id))
                }
            }
            return (trashed, notInTrash, missing)
        }
        return try await pool.write(body)
    }

    /// One deletion's transaction: `choose` picks the trashed boards to delete (and the ids it
    /// leaves alone).
    func boardDeletion(
        kind: String, _ context: MutationContext?,
        _ choose: @escaping @Sendable (Database) throws -> ([String], [BoardID], [BoardID])
    ) -> @Sendable (Database) throws -> BoardDeletionOutcome {
        let context = context ?? MutationContext(client: appClientID)
        let now = clock()
        return { [self] db in
            let (ids, notInTrash, missing) = try choose(db)
            var outcome = BoardDeletionOutcome(
                deleted: ids.count, notInTrash: notInTrash, missing: missing)
            guard !ids.isEmpty else { return outcome }
            var tx = WriteTx(
                db: db, activityID: .generate(at: now), client: context.client, now: now.millis)
            for id in ids { try tx.delete("boards", key: ["id": .text(id)]) }
            try Self.markEarlierActivity(
                db, deletion: tx.activityID, at: tx.now, reason: "needs_deleted_board")
            tx.summary = ActivitySentence.deletedBoards(kind, ids.count)
            try record(db, &tx, kind: kind, context: context, deletedForever: .boards(ids.count))
            outcome.activity = tx.activityID
            return outcome
        }
    }
}
