import Foundation
import GRDB
import SquurlModels

// Folders a person brings in (packages/api README, "Bringing in folders"). The core walks them and
// says which files come; here a group of them becomes items, whole or not at all, and in the same
// transaction the move's note says how far it is. So the count is right after any end.

/// A file of a move, and where its picture goes.
public struct MovedFile: Sendable {
    /// Where it was found. It is not read there when a part of the path has become a link since.
    public var url: URL
    /// The older of its two dates.
    public var date: Date?
    /// Its place among the others of its move, by their dates.
    public var addedAt: Date
    /// None for a file that was given by itself.
    public var places: [MovePlace]
    /// What is said of it, for an item that is new.
    public var details: ItemDetails
    /// Its tags, the person's own, which one that is there already gets as well.
    public var tags: [String]

    public init(
        url: URL, date: Date?, addedAt: Date, places: [MovePlace],
        details: ItemDetails = ItemDetails(), tags: [String] = []
    ) {
        self.url = url
        self.date = date
        self.addedAt = addedAt
        self.places = places
        self.details = details
        self.details.capturedAt = date
        self.tags = tags
    }
}

/// A collection by its names, the outer one first, below the one the move goes into, if any.
public struct MovePlace: Sendable, Hashable {
    public struct Step: Sendable, Hashable {
        public var name: String
        /// Where it stands among those the move makes beside it, from 0.
        public var rank: Int

        public init(name: String, rank: Int) {
            self.name = name
            self.rank = rank
        }
    }
    public var steps: [Step]

    public init(steps: [Step]) { self.steps = steps }
}

public enum MovedOutcome: Sendable, Hashable {
    case added(ItemID)
    /// The library had it. `own`: this move had brought it in before it was cut short.
    case there(ItemID, own: Bool)
    case failed
    /// The library's disk is full.
    case noRoom
}

/// What the library keeps of a move: a row of `settings`, as the state of the daily copies is. While
/// it comes in it has the folders' paths, which no client is told. After that it has none, and says
/// what the move was called, for the day it is taken back.
public struct MoveNote: Codable, Sendable, Hashable {
    public enum State: String, Codable, Sendable {
        case comingIn, cameIn, goingBack
    }
    /// Who had it taken back, in which batch, and how far that is.
    public struct Back: Codable, Sendable, Hashable {
        public var batch: BatchID
        public var client: ClientID
        public var clientKind: String?
        public var clientName: String?
        public var force: Bool
        public var total: Int
        public var done = 0
        public var stayed = 0
        /// The epoch of the library's change feed as it began.
        var epoch: String?

        public init(_ context: MutationContext, force: Bool, total: Int) {
            batch = context.batch
            client = context.client
            clientKind = context.clientKind?.rawValue
            clientName = context.clientName
            self.force = force
            self.total = total
        }

        var context: MutationContext {
            MutationContext(
                client: client, batch: batch, clientKind: clientKind.flatMap(ClientKind.init),
                clientName: clientName)
        }
    }

    public var state = State.comingIn
    public var back: Back?
    public var id: String
    public var batch: BatchID
    public var client: ClientID
    public var clientKind: String?
    public var clientName: String?
    public var paths: [String]
    public var into: CollectionID?
    /// The stars of an Eagle library become tags.
    public var starsAsTags: Bool?
    public var startedAt: Int64
    /// The move as its clients see it, encoded by the core.
    public var move: String
    /// The last position beside each collection it made, before it made any there; by the parent's id,
    /// or "" at the top.
    public var positions: [String: Double] = [:]

    public init(
        id: String, batch: BatchID, client: ClientID, clientKind: String?, clientName: String?,
        paths: [String], into: CollectionID?, startedAt: Int64, move: String
    ) {
        self.id = id
        self.batch = batch
        self.client = client
        self.clientKind = clientKind
        self.clientName = clientName
        self.paths = paths
        self.into = into
        self.startedAt = startedAt
        self.move = move
    }

    /// The note of a move of which nothing more comes.
    public func ended(_ move: String) -> MoveNote {
        var note = self
        (note.state, note.move, note.paths, note.positions) = (.cameIn, move, [], [:])
        return note
    }
}

extension LibraryStore {
    static let movePrefix = "move."
    /// The command whose activities brought files in.
    static let moveKind = "moves.start"
    public static var moveCommand: String { moveKind }

    /// The notes of moves, the newest first. One that cannot be read is no note: it must not keep the
    /// library from opening.
    public func moveNotes() async throws -> [MoveNote] {
        try await pool.read { db in try Self.moveNotes(db) }
    }

    static func moveNotes(_ db: Database) throws -> [MoveNote] {
        try String.fetchAll(
            db,
            sql: """
                SELECT value FROM settings
                WHERE key >= 'move.' AND key < 'move/' AND typeof(value) = 'text' ORDER BY key DESC
                """
        ).compactMap { try? JSONDecoder().decode(MoveNote.self, from: Data($0.utf8)) }
            .map { note -> MoveNote in
                // The library was put back since, to a copy made while the move went: what the copy
                // still has is what the person wanted back.
                guard note.state == .goingBack, try note.back?.epoch != feedEpoch(db) else {
                    return note
                }
                var note = note
                (note.state, note.back) = (.cameIn, nil)
                return note
            }
    }

    public func keep(_ note: MoveNote) async throws {
        try await systemWrite { db in try Self.keep(db, note) }
    }

    public func forgetMove(_ id: String) async throws {
        try await systemWrite { db in try Self.forgetMove(db, id) }
    }

    static func keep(_ db: Database, _ note: MoveNote) throws {
        let value = String(decoding: try JSONEncoder().encode(note), as: UTF8.self)
        try db.cachedStatement(
            sql: "INSERT OR REPLACE INTO settings (key, value, rev) VALUES (?, ?, 0)"
        ).execute(arguments: [movePrefix + note.id, value])
    }

    static func forgetMove(_ db: Database, _ id: String) throws {
        try db.execute(sql: "DELETE FROM settings WHERE key = ?", arguments: [movePrefix + id])
    }

    static func forgetMove(_ db: Database, of batch: BatchID) throws {
        for note in try moveNotes(db) where note.batch == batch { try forgetMove(db, note.id) }
    }

    /// Brings a group of files in as one activity: new items, those the library had filed as well, and
    /// the collections both need. `noted` says what the move's note is once these are in, or nil for
    /// none; it is written with them. Stopped, it brings in what it has read by then.
    public func bringIn(
        _ files: [MovedFile], of note: MoveNote, measure: MediaMeasure? = nil,
        isStopped: @escaping @Sendable () -> Bool = { false },
        noted: @escaping @Sendable (MoveNote, [MovedOutcome]) -> MoveNote?
    ) async throws -> (
        outcomes: [MovedOutcome], note: MoveNote, activity: ActivityID?,
        putBacks: [(id: ItemID, result: PutBack)]
    ) {
        var prepared: [Result<PreparedItem, StoreError>] = []
        for file in files {
            if isStopped() { break }
            var input = NewItem(.file(file.url), details: file.details)
            input.isFound = true
            let one = await prepare(input, isStopped: isStopped)
            if case .failure(.stopped) = one { break }
            prepared.append(one)
        }
        let ready = try await placeFiles(of: prepared, measure: measure)
        let context = MutationContext(
            client: note.client, batch: note.batch,
            clientKind: note.clientKind.flatMap(ClientKind.init(rawValue:)),
            clientName: note.clientName)
        do {
            let ((outcomes, kept), activity) = try await recordedWrite("moves.start", context) {
                tx -> ([MovedOutcome], MoveNote) in
                var note = note
                var collections = MovedCollections(into: note.into)
                var tags = MovedTags()
                var outcomes: [MovedOutcome] = []
                var changed = 0
                for (file, entry) in zip(files, ready) {
                    let item: PreparedItem
                    switch entry {
                    case .failure(let error):
                        outcomes.append(error == .diskFull ? .noRoom : .failed)
                        continue
                    case .success(let prepared): item = prepared
                    }
                    let outcome: MovedOutcome
                    if case .duplicate(let id, _, _, _)? = try Self.existing(tx.db, item) {
                        if let putBack = item.putBack, putBack.id == id,
                            case .failed = putBack.result
                        {
                            outcomes.append(.failed)
                            continue
                        }
                        outcome = .there(id, own: try Self.isOwn(tx.db, id, of: note))
                    } else if item.skippedCopy {
                        // It was there while it was read, and went since.
                        outcomes.append(.failed)
                        continue
                    } else {
                        try Self.insert(
                            &tx, item, collection: nil, addedAt: file.addedAt.millis)
                        outcome = .added(item.id)
                    }
                    let id: ItemID
                    var isNew = false
                    switch outcome {
                    case .added(let new): (id, isNew) = (new, true)
                    case .there(let known, _): id = known
                    case .failed, .noRoom: continue
                    }
                    var isChanged = isNew
                    // Without a place of its own it goes where the move goes.
                    for place in file.places.isEmpty ? [nil] : file.places.map(Optional.some) {
                        guard let collection = try collections.id(of: place, &tx, &note) else {
                            continue
                        }
                        if try collections.file(id, into: collection, &tx) { isChanged = true }
                    }
                    if try tags.give(file.tags, to: id, &tx) { isChanged = true }
                    if isChanged { changed += 1 }
                    outcomes.append(outcome)
                }
                tx.summary = ActivitySentence.broughtIn(changed)
                if let kept = noted(note, outcomes) {
                    note = kept
                    try Self.keep(tx.db, note)
                } else {
                    try Self.forgetMove(tx.db, note.id)
                }
                self.addStep(.inserted)
                return (outcomes, note)
            }
            addStep(.committed)
            await discard(
                zip(ready, outcomes).flatMap { entry, became -> [IncomingFile] in
                    guard case .success(let item) = entry else { return [] }
                    if case .added = became { return [] }
                    return item.files
                })
            return (outcomes, kept, activity, ready.compactMap { try? $0.get().putBack })
        } catch {
            await discard(ready.flatMap { (try? $0.get())?.files ?? [] })
            throw error
        }
    }

    /// Whether the move itself brought the item in, before it was cut short or in this group.
    private static func isOwn(_ db: Database, _ id: ItemID, of note: MoveNote) throws -> Bool {
        try wasWritten(db, by: note.batch.rawValue, "items", id.rawValue)
    }

    /// Whether an activity of `batch` ever wrote the row.
    static func wasWritten(_ db: Database, by batch: String, _ table: String, _ id: String) throws
        -> Bool
    {
        try Bool.fetchOne(
            db.cachedStatement(
                sql: """
                    SELECT EXISTS (
                        SELECT 1 FROM changes c JOIN activity a ON a.id = c.activity_id
                        WHERE c.entity = ? AND c.entity_id = ? AND a.batch_id = ?)
                    """), arguments: [table, id, batch]) ?? false
    }
}

/// The tags a group of files has, found by their names or made.
private struct MovedTags {
    private var known: [String: String] = [:]

    /// False when the item had all of them. One it has from an agent stays the agent's.
    mutating func give(_ names: [String], to item: ItemID, _ tx: inout WriteTx) throws -> Bool {
        var isGiven = false
        for name in names {
            guard let name = LibraryStore.clean(name) else { continue }
            let id = try self.id(of: name, &tx)
            let key: SQLRow = ["item_id": .text(item.rawValue), "tag_id": .text(id)]
            guard try tx.fetchRow("item_tags", key: key) == nil else { continue }
            var row = key
            row["origin"] = .text(TagOrigin.user.rawValue)
            row["confidence"] = .null
            row["added_at"] = .int(tx.now)
            try tx.insert("item_tags", row)
            isGiven = true
        }
        return isGiven
    }

    private mutating func id(of name: String, _ tx: inout WriteTx) throws -> String {
        let key = LibraryStore.tagKey(name)
        if let id = known[key] { return id }
        let there = try String.fetchOne(
            tx.db, sql: "SELECT id FROM tags WHERE name_key = ?", arguments: [key])
        let id = there ?? TagID.generate(at: Date(millis: tx.now)).rawValue
        if there == nil {
            try tx.insert(
                "tags",
                [
                    "id": .text(id), "name": .text(name), "name_key": .text(key),
                    // Named, so that a color it was given since is seen as a change.
                    "color": .null, "created_at": .int(tx.now),
                ])
        }
        known[key] = id
        return id
    }
}

/// The collections a group of files goes into, found by their names or made.
private struct MovedCollections {
    let into: CollectionID?
    private var known: [MovePlace: CollectionID] = [:]
    /// The last position in each collection. Asked for once: a folder can hold tens of thousands.
    private var last: [CollectionID: Double] = [:]
    /// The collections in one another, or at the top, by the names they are found by. Read once: a
    /// group from an Eagle library can go to a hundred places.
    private var inside: [CollectionID?: (byName: [String: CollectionID], last: Double)] = [:]

    init(into: CollectionID?) { self.into = into }

    mutating func id(of place: MovePlace?, _ tx: inout WriteTx, _ note: inout MoveNote) throws
        -> CollectionID?
    {
        if let into, known.isEmpty,
            try tx.fetchRow("collections", key: ["id": .text(into.rawValue)]) == nil
        {
            throw StoreError.notFound(into.rawValue)
        }
        guard let place, !place.steps.isEmpty else { return into }
        if let id = known[place] { return id }
        var parent = into
        for step in place.steps { parent = try find(step, in: parent, &tx, &note) }
        known[place] = parent
        return parent
    }

    /// Appends an item to a collection; false when it is already there.
    mutating func file(_ item: ItemID, into collection: CollectionID, _ tx: inout WriteTx) throws
        -> Bool
    {
        let last = try last[collection] ?? LibraryStore.lastPosition(tx.db, in: collection)
        let filed = try LibraryStore.collect(&tx, item, into: collection, after: last)
        self.last[collection] = filed ? last + 1 : last
        return filed
    }

    private mutating func find(
        _ step: MovePlace.Step, in parent: CollectionID?, _ tx: inout WriteTx,
        _ note: inout MoveNote
    ) throws -> CollectionID {
        let siblings = try inside[parent] ?? Self.read(tx.db, in: parent)
        inside[parent] = siblings
        if let same = siblings.byName[Self.folded(step.name)] { return same }
        // After those that were there, in the order of their names: they are made as their first
        // pictures come, which is another.
        let beside = parent?.rawValue ?? ""
        let last: Double =
            note.positions[beside] ?? siblings.last
        note.positions[beside] = last
        let id = CollectionID.generate(at: Date(millis: tx.now))
        try tx.insert(
            "collections",
            [
                "id": .text(id.rawValue), "name": .text(step.name),
                "parent_id": .of(parent?.rawValue), "position": .real(last + 1 + Double(step.rank)),
                // Named, so that a cover it was given since is seen as a change.
                "cover_item_id": .null, "color": .null, "created_at": .int(tx.now),
                "updated_at": .int(tx.now),
            ])
        inside[parent]?.byName[Self.folded(step.name)] = id
        return id
    }

    private static func read(_ db: Database, in parent: CollectionID?) throws -> (
        byName: [String: CollectionID], last: Double
    ) {
        let rows = try Row.fetchAll(
            db.cachedStatement(
                sql: """
                    SELECT id, name, position FROM collections WHERE parent_id IS ? ORDER BY position
                    """), arguments: [parent?.rawValue])
        return (
            Dictionary(
                rows.map { (folded($0["name"]), CollectionID(unchecked: $0["id"])) },
                uniquingKeysWith: { first, _ in first }),
            rows.last?["position"] ?? 0
        )
    }

    /// As the Finder tells names apart on a disk that does not mind capitals.
    private static func folded(_ name: String) -> String {
        name.precomposedStringWithCanonicalMapping.lowercased()
    }
}
