import Foundation
import GRDB
import SquurlModels

/// A board while a command changes it: everything on it, in memory, so each step sees what the
/// ones before it did. What is different at the end is written in one go (`LibraryStore.editBoard`)
/// as one row operation for each thing, so a thing put back where it was, or added and removed
/// again, is no change.
public struct BoardDraft {
    let db: Database
    public let id: BoardID
    /// The time of the command, for new ids.
    let now: Date

    private struct Entry {
        var thing: BoardThing
        /// What it is, once it was asked for or set...
        var node: API.BoardNode?
        /// ...and what it was, for a thing that was there before.
        var original: API.BoardNode?
        let before: BoardThing?
        var isThere = true
        /// Removed and added again under the same id: another thing, in a row of its own.
        var isRemade = false
    }

    private var entries: [Entry] = []
    private var index: [NodeID: Int] = [:]
    /// Entries touched, the first touched first.
    private var order: [Int] = []
    private var touched: Set<Int> = []
    /// The highest `z` in each frame and (nil) on the board itself, kept while nothing leaves.
    private var tops: [NodeID?: Double] = [:]
    /// How many things are on the board.
    public private(set) var count = 0

    init(_ db: Database, _ id: BoardID, now: Date) throws {
        self.db = db
        self.id = id
        self.now = now
        for thing in try LibraryStore.things(db, on: id.rawValue) {
            index[thing.id] = entries.count
            entries.append(Entry(thing: thing, before: thing))
        }
        count = entries.count
    }

    // MARK: Looking

    /// A thing on the board, or nil.
    public mutating func thing(_ id: NodeID) -> API.BoardNode? {
        guard let at = index[id], entries[at].isThere else { return nil }
        if let node = entries[at].node { return node }
        let node = entries[at].thing.node()
        (entries[at].node, entries[at].original) = (node, node)
        return node
    }

    /// Where everything on the board is, in no order. To read what each thing is takes long on a full
    /// board.
    public var boxes: [BoardSpot] { entries.filter(\.isThere).map { BoardSpot($0.thing) } }

    /// The arrows and the frames, whose place says more than their box: which way an arrow points,
    /// whether a title stands above a frame. To read what everything is takes long on a full board.
    public mutating func arrowsAndFrames() -> [NodeID: API.BoardNode] {
        let kinds = [BoardThing.Kind.arrow.rawValue, BoardThing.Kind.frame.rawValue]
        var found: [NodeID: API.BoardNode] = [:]
        for id in entries.filter({ $0.isThere && kinds.contains($0.thing.kind) }).map(\.thing.id) {
            found[id] = thing(id)
        }
        return found
    }

    /// What the pictures on the board are there for, of those that say it: each has a caption under it.
    /// An empty place has none.
    public mutating func takes() -> [NodeID: API.BoardTake] {
        var found: [NodeID: API.BoardTake] = [:]
        for at in entries.indices where entries[at].isThere && entries[at].thing.item != nil {
            guard entries[at].thing.take != nil || entries[at].node != nil else { continue }
            let id = entries[at].thing.id
            if let take = thing(id)?.item?.take { found[id] = take }
        }
        return found
    }

    /// Whether an id is taken, here or on another board.
    public func isTaken(_ id: NodeID) throws -> Bool {
        if let at = index[id] { return entries[at].isThere }
        return try Bool.fetchOne(
            db.cachedStatement(sql: "SELECT EXISTS (SELECT 1 FROM board_nodes WHERE id = ?)"),
            arguments: [id.rawValue]) ?? false
    }

    /// The highest `z` among what a frame holds, or on the board itself; nil where nothing is.
    public mutating func top(in frame: NodeID?) -> Double? {
        if let known = tops[frame] { return known }
        var top: Double?
        for entry in entries where entry.isThere && entry.thing.frame == frame {
            top = max(top ?? entry.thing.z, entry.thing.z)
        }
        tops[frame] = top
        return top
    }

    /// What is needed to lay out and draw these items, those that exist.
    public func items(_ ids: [ItemID]) throws -> [ItemID: API.BoardItem] {
        try LibraryStore.boardItems(db, ids)
    }

    /// A collection's name and what it lists, newest first; nil when there is none.
    public func collection(_ id: CollectionID) throws -> (name: String, items: [ItemID])? {
        guard
            let name = try String.fetchOne(
                db, sql: "SELECT name FROM collections WHERE id = ?", arguments: [id.rawValue])
        else { return nil }
        let matching = try LibraryStore.matching(
            db, ItemFilter(scope: .library, collections: [id]))
        let items = try String.fetchAll(
            db,
            sql: """
                SELECT id FROM \(matching.source) WHERE \(matching.clause)
                ORDER BY added_at DESC, id DESC
                """, arguments: matching.arguments)
        return (name, items.map(ItemID.init(unchecked:)))
    }

    // MARK: Changing

    public func newID() -> NodeID { .generate(at: now) }

    /// Puts a new thing on the board. Its id must be free (`isTaken`).
    public mutating func add(_ node: API.BoardNode) {
        let kind = BoardThing.Kind(of: node)?.rawValue ?? ""
        let thing = BoardThing(node, kind: kind)
        if let at = index[node.id] {
            entries[at].isThere = true
            entries[at].isRemade = entries[at].before != nil
            (entries[at].thing, entries[at].node) = (thing, node)
            touch(at)
        } else {
            index[node.id] = entries.count
            touch(entries.count)
            entries.append(Entry(thing: thing, node: node, before: nil))
        }
        count += 1
        if let top = tops[node.frameId] { tops[node.frameId] = max(top, node.z) }
    }

    /// Changes a thing, of the kind it was, to all that the node says: also what it is.
    public mutating func put(_ node: API.BoardNode) {
        // Read first, so that there is something to compare with.
        guard thing(node.id) != nil, let at = index[node.id] else { return }
        move(BoardSpot(node))
        entries[at].node = node
    }

    /// Moves a thing: its box, its order and its frame, and nothing of what it is.
    public mutating func move(_ spot: BoardSpot) {
        guard let at = index[spot.id], entries[at].isThere else { return }
        let was = entries[at].thing
        if was.z != spot.z || was.frame != spot.frameId {
            tops[was.frame] = nil
            tops[spot.frameId] = nil
        }
        entries[at].thing.stand(at: spot)
        entries[at].node?.stand(at: spot)
        touch(at)
    }

    /// Moves and changes the things that are there and adds the others. False, with nothing done, when
    /// an item to add no longer exists.
    mutating func put(all puts: [BoardPut]) throws -> Bool {
        func isThere(_ id: NodeID) -> Bool { index[id].map { entries[$0].isThere } ?? false }
        let wanted = Set(
            puts.compactMap { put -> ItemID? in
                guard case .thing(let node) = put, !isThere(node.id) else { return nil }
                return node.item?.itemId
            })
        guard try items(Array(wanted)).count == wanted.count else { return false }
        for one in puts {
            switch one {
            case .spot(let spot): move(spot)
            case .thing(let node): if isThere(node.id) { put(node) } else { add(node) }
            }
        }
        return true
    }

    /// Takes a thing off the board. What it held, when it is a frame, stands on the board itself
    /// from then on.
    public mutating func remove(_ id: NodeID) {
        guard let at = index[id], entries[at].isThere else { return }
        entries[at].isThere = false
        count -= 1
        tops[entries[at].thing.frame] = nil
        touch(at)
        guard entries[at].thing.isFrame else { return }
        let held = entries.indices.filter {
            entries[$0].isThere && entries[$0].thing.frame == id
        }.sorted {
            let (a, b) = (entries[$0].thing, entries[$1].thing)
            return a.z != b.z ? a.z < b.z : a.id < b.id
        }
        for child in held {
            entries[child].thing.frame = nil
            entries[child].node?.frameId = nil
            touch(child)
        }
        tops[id] = nil
        if !held.isEmpty { tops[nil] = nil }
    }

    private mutating func touch(_ at: Int) {
        if touched.insert(at).inserted { order.append(at) }
    }

    // MARK: Writing

    /// Writes what is different and returns how many things are new. What leaves goes first, held
    /// things before their frames; then new frames, so that nothing names one before it is there.
    func write(_ tx: inout WriteTx) throws -> Int {
        func key(_ at: Int) -> SQLRow { ["id": .text(entries[at].thing.id.rawValue)] }
        var leaving = order.filter {
            entries[$0].before != nil && (!entries[$0].isThere || entries[$0].isRemade)
        }
        leaving =
            leaving.filter { !entries[$0].before!.isFrame }
            + leaving.filter { entries[$0].before!.isFrame }
        let gone = Set(leaving.map { entries[$0].thing.id })
        // The answer lists things in the order the command touched them, not in this one.
        for at in order where entries[at].isThere || entries[at].before != nil {
            guard try !isSame(at) else { continue }
            try tx.expectThing(
                entries[at].thing.id.rawValue, on: id.rawValue, existed: entries[at].before != nil)
        }
        for at in leaving { try tx.delete("board_nodes", key: key(at)) }

        let new = order.filter {
            entries[$0].isThere && (entries[$0].before == nil || entries[$0].isRemade)
        }
        for at in new.filter({ entries[$0].thing.isFrame })
            + new.filter({ !entries[$0].thing.isFrame })
        {
            let thing = entries[at].thing
            var row: SQLRow = [
                "id": .text(thing.id.rawValue), "board_id": .text(id.rawValue),
                "kind": .text(thing.kind), "x": .real(thing.x), "y": .real(thing.y),
                "w": .real(thing.w), "h": .real(thing.h), "z": .real(thing.z),
                "created_at": .int(tx.now), "updated_at": .int(tx.now),
            ]
            if let frame = thing.frame { row["parent_id"] = .text(frame.rawValue) }
            if let item = thing.item { row["item_id"] = .text(item.rawValue) }
            if let node = entries[at].node, let data = try BoardThing.content(of: node)?.data {
                row["data"] = .text(data)
            }
            if let node = entries[at].node, let take = try BoardThing.take(of: node) {
                row["take"] = .text(take)
            }
            try tx.insert("board_nodes", row)
        }

        for at in order where entries[at].isThere && !entries[at].isRemade {
            guard var before = entries[at].before else { continue }
            // Its frame has just gone, and let go of it.
            if let frame = before.frame, gone.contains(frame) { before.frame = nil }
            let set = try changes(at, from: before)
            if !set.isEmpty { try tx.update("board_nodes", key: key(at), set: set) }
        }
        return new.count
    }

    /// The columns in which a thing differs from its row, each apart, so that an undo takes back
    /// only what this changed.
    private func changes(_ at: Int, from before: BoardThing) throws -> SQLRow {
        let now = entries[at].thing
        var set = SQLRow()
        if now.x != before.x { set["x"] = .real(now.x) }
        if now.y != before.y { set["y"] = .real(now.y) }
        if now.w != before.w { set["w"] = .real(now.w) }
        if now.h != before.h { set["h"] = .real(now.h) }
        if now.z != before.z { set["z"] = .real(now.z) }
        if now.frame != before.frame { set["parent_id"] = .of(now.frame?.rawValue) }
        // What it is: compared as it reads, so a row this build could not read is left as it was.
        if let node = entries[at].node, let was = entries[at].original,
            node.item?.crop != was.item?.crop || node.item?.lift != was.item?.lift
                || node.text != was.text || node.color != was.color || node.arrow != was.arrow
                || node.frame != was.frame
        {
            set["data"] = .of(try BoardThing.content(of: node)?.data)
        }
        if let node = entries[at].node, let was = entries[at].original,
            node.item?.take != was.item?.take
        {
            set["take"] = .of(try BoardThing.take(of: node))
        }
        return set
    }

    /// Whether a touched thing ended as it began.
    private func isSame(_ at: Int) throws -> Bool {
        let entry = entries[at]
        guard let before = entry.before else { return !entry.isThere }
        guard entry.isThere, !entry.isRemade else { return false }
        return try changes(at, from: before).isEmpty
    }
}

extension BoardThing {
    fileprivate mutating func stand(at spot: BoardSpot) {
        (x, y, w, h, z, frame) = (spot.x, spot.y, spot.w, spot.h, spot.z, spot.frameId)
    }
}

extension API.BoardNode {
    fileprivate mutating func stand(at spot: BoardSpot) {
        (x, y, w, h, z, frameId) = (spot.x, spot.y, spot.w, spot.h, spot.z, spot.frameId)
    }
}

extension BoardThing.Kind {
    init?(of node: API.BoardNode) {
        if node.item != nil {
            self = .item
        } else if node.text != nil {
            self = .text
        } else if node.color != nil {
            self = .color
        } else if node.arrow != nil {
            self = .arrow
        } else if node.frame != nil {
            self = .frame
        } else {
            return nil
        }
    }
}

extension BoardThing {
    /// The row of a thing. `data` and `take` are only what its row held before: `BoardDraft` writes
    /// what `node` says.
    init(_ node: API.BoardNode, kind: String, data: String? = nil, take: String? = nil) {
        id = node.id
        frame = node.frameId
        self.kind = kind
        item = node.item?.itemId
        (x, y, w, h, z) = (node.x, node.y, node.w, node.h, node.z)
        self.data = data
        self.take = take
    }
}

extension LibraryStore {
    /// Makes a board: `body` fills an empty draft and returns the board's name. Everything is one
    /// activity.
    public func createBoard<T: Sendable>(
        context: MutationContext? = nil,
        _ body: @escaping @Sendable (inout BoardDraft) throws -> (name: String, T)
    ) async throws -> (change: BoardChange, activity: ActivityID, result: T) {
        let now = clock()
        let id = BoardID.generate(at: now)
        let done = try await changeBoard("boards.create", context, now: now) { tx in
            var draft = try BoardDraft(tx.db, id, now: now)
            let (given, result) = try body(&draft)
            guard let name = Self.clean(given) else {
                throw StoreError.invalid("board name is empty")
            }
            try tx.insert(
                "boards",
                [
                    "id": .text(id.rawValue), "name": .text(name), "created_at": .int(tx.now),
                    "updated_at": .int(tx.now),
                ])
            tx.summary = ActivitySentence.createdBoard(name, with: try draft.write(&tx))
            return result
        }
        guard let change = done.changes.first, let activity = done.activity else {
            throw StoreError.notFound(id.rawValue)
        }
        return (change, activity, done.result)
    }

    /// Renames a board. There is no activity when it had that name.
    public func renameBoard(_ id: BoardID, to name: String?, context: MutationContext? = nil)
        async throws -> (board: API.Board, activity: ActivityID?)
    {
        let name = try name.map { name -> String in
            guard let name = Self.clean(name) else {
                throw StoreError.invalid("board name is empty")
            }
            return name
        }
        let done = try await changeBoard("boards.update", context, now: clock()) { tx in
            let row = try Self.editable(tx, id)
            let was = Self.nameColumn(row)
            if let name, name != was {
                try tx.update("boards", key: ["id": .text(id.rawValue)], set: ["name": .text(name)])
                tx.summary = ActivitySentence.renamedBoard(was, to: name)
            }
        }
        if let board = done.changes.first?.board { return (board, done.activity) }
        guard let board = try await board(id)?.board else { throw StoreError.notFound(id.rawValue) }
        return (board, nil)
    }

    /// Changes what is on a board: `body` changes a draft of it, and what is different at the end
    /// is written as one activity. A board in the trash is refused. With nothing different there is
    /// no activity, and the change is the board as it is.
    public func editBoard<T: Sendable>(
        _ id: BoardID, command: String, expectedRev: Int64? = nil,
        context: MutationContext? = nil,
        _ body: @escaping @Sendable (inout BoardDraft) throws -> T
    ) async throws -> (change: BoardChange, activity: ActivityID?, result: T) {
        let now = clock()
        let done = try await changeBoard(command, context, now: now) { tx -> (T, API.Board) in
            let row = try Self.editable(tx, id)
            if let expectedRev, case .int(let rev)? = row["rev"], rev != expectedRev {
                throw StoreError.staleRevision(rev)
            }
            var draft = try BoardDraft(tx.db, id, now: now)
            let result = try body(&draft)
            let new = try draft.write(&tx)
            let name = Self.nameColumn(row)
            tx.summary =
                switch command {
                case "boards.addItems": ActivitySentence.added(new, toBoard: name)
                case "boards.arrange": ActivitySentence.arrangedBoard(name)
                default: ActivitySentence.editedBoard(name)
                }
            guard
                let now = try Row.fetchOne(
                    tx.db.cachedStatement(sql: "SELECT * FROM boards WHERE id = ?"),
                    arguments: [id.rawValue])
            else { throw StoreError.notFound(id.rawValue) }
            return (result, Self.boardView(now, extent: try Self.extent(tx.db, id.rawValue)))
        }
        if let change = done.changes.first { return (change, done.activity, done.result.0) }
        let board = done.result.1
        let same = BoardChange(
            id: id, board: board, rev: Int64(board.rev), previousRev: Int64(board.rev), nodes: [],
            removed: [], items: [])
        return (same, nil, done.result.0)
    }

    /// Moves things on a board to places that take long to work out (`layOut`).
    public func moveOnBoard(
        _ id: BoardID, command: String, context: MutationContext? = nil,
        patience: Duration = .milliseconds(250),
        _ places: @escaping @Sendable (inout BoardDraft) throws -> [BoardPut]
    ) async throws -> (change: BoardChange, activity: ActivityID?) {
        let done = try await layOut(id, command: command, context: context, patience: patience) {
            (try places(&$0), true)
        }
        return (done.change, done.activity)
    }

    /// Puts things on a board, and moves what is there, to places that can take long to work out,
    /// without holding up whoever writes meanwhile. `places` looks at a draft and answers with the
    /// things as they are to be: it changes nothing. They are written if the board is still as
    /// `places` saw it, and the items of new things still exist. When not, they are worked out
    /// again, and the third time while nobody else can write: but only if it took less than
    /// `patience` before, since everyone waits for it then (nil: however long it took). Otherwise
    /// nothing changes, and it is refused as made on an old revision.
    public func layOut<T: Sendable>(
        _ id: BoardID, command: String, context: MutationContext? = nil, patience: Duration?,
        _ places:
            @escaping @Sendable (inout BoardDraft) throws -> (things: [BoardPut], result: T)
    ) async throws -> (change: BoardChange, activity: ActivityID?, result: T) {
        let now = clock()
        var longest = Duration.zero
        var seen: Int64 = 0
        for _ in 0..<2 {
            let (rev, laid, took) = try await pool.read {
                db -> (Int64, (things: [BoardPut], result: T), Duration) in
                let row = try Row.fetchOne(
                    db, sql: "SELECT rev, trashed_at FROM boards WHERE id = ?",
                    arguments: [id.rawValue])
                guard let row else { throw StoreError.notFound(id.rawValue) }
                guard (row["trashed_at"] as Int64?) == nil else {
                    throw StoreError.boardInTrash(id.rawValue)
                }
                var draft = try BoardDraft(db, id, now: now)
                let start = ContinuousClock.now
                let laid = try places(&draft)
                return (row["rev"], laid, ContinuousClock.now - start)
            }
            longest = max(longest, took)
            do {
                let done = try await editBoard(
                    id, command: command, expectedRev: rev, context: context
                ) { draft in
                    guard try draft.put(all: laid.things) else {
                        throw StoreError.staleRevision(rev)
                    }
                }
                return (done.change, done.activity, laid.result)
            } catch StoreError.staleRevision(let rev) { seen = rev }
        }
        if let patience, longest >= patience { throw StoreError.staleRevision(seen) }
        return try await editBoard(id, command: command, context: context) { draft in
            let laid = try places(&draft)
            _ = try draft.put(all: laid.things)
            return laid.result
        }
    }

    /// The board's row, when it may be changed.
    private static func editable(_ tx: WriteTx, _ id: BoardID) throws -> SQLRow {
        guard let row = try tx.fetchRow("boards", key: ["id": .text(id.rawValue)]) else {
            throw StoreError.notFound(id.rawValue)
        }
        guard (row["trashed_at"] ?? .null) == .null else {
            throw StoreError.boardInTrash(id.rawValue)
        }
        return row
    }

    /// One write that answers with what it did to its board.
    private func changeBoard<T: Sendable>(
        _ kind: String, _ context: MutationContext?, now: Date,
        _ body: @escaping @Sendable (inout WriteTx) throws -> T
    ) async throws -> (result: T, changes: [BoardChange], activity: ActivityID?) {
        let context = context ?? MutationContext(client: appClientID)
        do {
            return try await pool.write { [self] db in
                var tx = WriteTx(
                    db: db, activityID: .generate(at: now), client: context.client,
                    now: now.millis)
                tx.answersWithBoards = true
                let result = try body(&tx)
                for track in tx.boards.all {
                    try Self.checkRoom(db, track.grown, on: track.id)
                }
                try record(db, &tx, kind: kind, context: context)
                return (result, tx.boardChanges, tx.isEmpty ? nil : tx.activityID)
            }
        } catch let error as DatabaseError {
            throw Self.translate(error)
        }
    }
}
