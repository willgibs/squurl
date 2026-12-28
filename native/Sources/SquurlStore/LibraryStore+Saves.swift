import Foundation
import GRDB
import SquurlModels

/// What an add says of one input beside its outcome.
public struct SaveFacts: Sendable, Hashable {
    /// It was in the library, and this call put it into the collection that takes new saves.
    public var filed = false
    /// The note of something that was in the library.
    public var note: String?
    /// The item as this save left it; nil when the input failed.
    public var mark: SaveMark?
}

/// A saved item as its save left it. What a person touched since is theirs, so an amendment looks at
/// this first (`amendSave`).
public struct SaveMark: Sendable, Hashable {
    /// Every collection it was in, with the revision of its place there: one that was left and taken
    /// again has another.
    public var places: [CollectionID: Int64] = [:]
    /// The one of them that the save made. None when it went to the Inbox, or was in there before.
    public var made: CollectionID?
    /// The activity in which the save wrote something for this item; nil when it wrote nothing.
    public var activity: ActivityID?

    public init(
        places: [CollectionID: Int64] = [:], made: CollectionID? = nil, activity: ActivityID? = nil
    ) {
        self.places = places
        self.made = made
        self.activity = activity
    }
}

/// What is said of a save after it: why, and where it goes.
public struct SaveAmendment: Sendable, Hashable {
    /// The note as it stood when the new one was written, and the new one.
    public struct Note: Sendable, Hashable {
        public var was: String?
        public var now: String?

        public init(was: String?, now: String?) {
            self.was = was
            self.now = now
        }
    }

    public var note: Note?
    /// The collection the save goes to instead, or nil for the Inbox.
    public var collection: Edit<CollectionID?>

    public init(note: Note? = nil, collection: Edit<CollectionID?> = .keep) {
        self.note = note
        self.collection = collection
    }
}

extension LibraryStore {
    /// The row of `settings` that names the collection new saves go to. It is written as everything
    /// a person changes is, so it is undone, listed and told of in the same way. The name of a
    /// collection that was deleted stays in it: such a one takes nothing, and does again once its
    /// deletion is undone.
    static let savesKey = "saves.collection"

    /// An agent does not hear of one out of sight: what it saves goes to the Inbox then.
    static func savesTo(_ db: Database, for seer: Seer = .person) throws -> API.CollectionRef? {
        let to = try Row.fetchOne(
            db,
            sql: """
                SELECT c.id, c.name FROM settings s JOIN collections c ON c.id = s.value
                WHERE s.key = ?
                """, arguments: [savesKey]
        ).map { API.CollectionRef(id: CollectionID(unchecked: $0["id"]), name: $0["name"]) }
        if seer == .agent, let to, try OutOfSight.hidesCollection(db, to.id.rawValue) { return nil }
        return to
    }

    /// The collection that takes a save which names no place; nil is the Inbox.
    public func savesTo() async throws -> API.CollectionRef? {
        try await pool.read { db in try Self.savesTo(db) }
    }

    /// New saves go to this collection from now on, or with nil to the Inbox.
    public func saveHere(_ id: CollectionID?, context: MutationContext? = nil) async throws -> (
        to: API.CollectionRef?, activity: ActivityID?
    ) {
        let (to, activity) = try await recordedWrite("collections.saveHere", context) {
            tx -> API.CollectionRef? in
            let to = try id.map { try Self.reference(tx, $0) }
            tx.summary = ActivitySentence.savesTo(to?.name)
            let key: SQLRow = ["key": .text(Self.savesKey)]
            // What was set, also when that collection is deleted: said now, the Inbox holds after
            // its deletion is undone.
            let set = try tx.fetchRow("settings", key: key)
            let isSet = set != nil
            guard (set?["value"] ?? .null) != .of(to?.id.rawValue) else { return to }
            if let to {
                let value: SQLRow = ["value": .text(to.id.rawValue)]
                if isSet {
                    try tx.update("settings", key: key, set: value)
                } else {
                    try tx.insert("settings", key.merging(value) { $1 })
                }
            } else if isSet {
                try tx.delete("settings", key: key)
            }
            return to
        }
        return (to, activity)
    }

    static func reference(_ tx: WriteTx, _ id: CollectionID) throws -> API.CollectionRef {
        guard let row = try tx.fetchRow("collections", key: ["id": .text(id.rawValue)]),
            case .text(let name)? = row["name"]
        else { throw StoreError.notFound(id.rawValue) }
        return API.CollectionRef(id: id, name: name)
    }

    /// The collections an item is in, with the revision of each place.
    static func places(_ db: Database, of id: ItemID) throws -> [CollectionID: Int64] {
        let rows = try Row.fetchAll(
            db, sql: "SELECT collection_id, rev FROM collection_items WHERE item_id = ?",
            arguments: [id.rawValue])
        return Dictionary(
            uniqueKeysWithValues: rows.map {
                (CollectionID(unchecked: $0["collection_id"]), $0["rev"])
            })
    }

    /// Changes the note of saved items, and where their save put them. All of it happens, or none.
    ///
    /// What a person touched since the save is theirs. So nothing is changed of an item that is in the
    /// Trash or hidden, or whose save was undone; a note only when it is the one the caller saw; and a
    /// place only while the item is in the collections the save left it in, each of them the same
    /// place still. Then it leaves the one that the save made, and no other.
    ///
    /// `mark` and `settle` read and keep the state each save left. Both are called inside the write,
    /// so that of two calls at once the second finds what the first one did; `settle` only when all of
    /// it was done.
    public func amendSave(
        _ ids: [ItemID], _ change: SaveAmendment,
        mark: @escaping @Sendable (ItemID) -> SaveMark?,
        settle: @escaping @Sendable (ItemID, SaveMark) -> Void, context: MutationContext? = nil
    ) async throws -> (to: API.CollectionRef?, activity: ActivityID?) {
        let (to, activity) = try await recordedWrite("items.amendSave", context) {
            tx -> API.CollectionRef? in
            var to: API.CollectionRef?
            if case .set(let id?) = change.collection { to = try Self.reference(tx, id) }
            var moved = 0
            var settled: [(ItemID, SaveMark)] = []
            for id in ids {
                let key: SQLRow = ["id": .text(id.rawValue)]
                guard let row = try tx.fetchRow("items", key: key) else {
                    throw StoreError.notFound(id.rawValue)
                }
                guard var mark = mark(id), (row["trashed_at"] ?? .null) == .null,
                    (row["hidden_at"] ?? .null) == .null,
                    try !Self.isUndone(tx.db, mark.activity)
                else { throw StoreError.changedSinceSave(id.rawValue) }
                if let note = change.note {
                    let (now, next) = (row["note"] ?? .null, SQLValue.of(Self.clean(note.now)))
                    if now != next {
                        guard now == .of(Self.clean(note.was)) else {
                            throw StoreError.changedSinceSave(id.rawValue)
                        }
                        try tx.update(
                            "items", key: key, set: ["note": next, "updated_at": .int(tx.now)])
                    }
                }
                guard case .set = change.collection else { continue }
                guard try Self.places(tx.db, of: id) == mark.places else {
                    throw StoreError.changedSinceSave(id.rawValue)
                }
                guard mark.made != to?.id else { continue }
                if let made = mark.made {
                    try tx.delete(
                        "collection_items",
                        key: ["collection_id": .text(made.rawValue), "item_id": .text(id.rawValue)])
                }
                let comes = try to.map { try Self.collect(&tx, id, into: $0.id) } ?? false
                if mark.made != nil || comes { moved += 1 }
                mark.made = comes ? to?.id : nil
                mark.places = try Self.places(tx.db, of: id)
                settled.append((id, mark))
            }
            tx.summary =
                moved > 0
                ? ActivitySentence.moved(moved, to: to?.name) : ActivitySentence.edited(ids.count)
            // Last, once nothing can be refused any more: a write that is taken back must leave the
            // marks as they were, and the revisions it gave are given out again.
            for (id, mark) in settled { settle(id, mark) }
            return to
        }
        return (to, activity)
    }

    private static func isUndone(_ db: Database, _ activity: ActivityID?) throws -> Bool {
        guard let activity else { return false }
        return try String.fetchOne(
            db, sql: "SELECT undone_by FROM activity WHERE id = ?", arguments: [activity.rawValue])
            != nil
    }
}
