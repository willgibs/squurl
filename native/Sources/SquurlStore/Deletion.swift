import Foundation
import GRDB
import SquurlModels

/// Deletes items forever, in parts. A Trash can hold tens of thousands, and every other write
/// waits while one is being made: so each part is a short transaction of its own, and what others
/// have to write goes in between.
///
/// Only what was in the Trash at the first look goes. An item that comes to it later, or left it
/// and came back, was put there after the deletion was asked for, and stays.
///
/// All parts are one activity, which counts what went so far. The library is whole after each of
/// them, so a deletion that is cut short leaves a Trash with fewer items in it and nothing else.
struct Deletion {
    /// An item in the Trash, and since when.
    struct Trashed: Hashable, Sendable {
        var id: String
        var since: Int64
    }

    /// Picks what to delete, and names the ids it leaves alone.
    typealias Choice =
        @Sendable (Database) throws -> (
            items: [Trashed], notInTrash: [ItemID], missing: [ItemID]
        )

    /// How long a part goes on deleting rows. The rest of its work takes a fraction of that, and
    /// now and then SQLite moves its log into the database at the end of one.
    static let partTime = Duration.milliseconds(10)

    private let store: LibraryStore
    private let kind: String
    private let context: MutationContext
    private let activity: ActivityID
    private let now: Int64
    private let partTime: Duration
    private var left: ArraySlice<Trashed>
    private var journals: Journals
    private(set) var outcome: DeletionOutcome

    /// Looks at what there is to delete and at every journal, while others may write.
    init(
        _ store: LibraryStore, kind: String, context: MutationContext?,
        partTime: Duration = Self.partTime, _ choose: Choice
    ) throws {
        let now = store.clock()
        self.store = store
        self.kind = kind
        self.context = context ?? MutationContext(client: store.appClientID)
        self.activity = .generate(at: now)
        self.now = now.millis
        self.partTime = partTime
        let (chosen, journals) = try store.pool.read { db in
            let chosen = try choose(db)
            return (chosen, try Journals(db, naming: chosen.items.map(\.id)))
        }
        self.left = chosen.items[...]
        self.journals = journals
        self.outcome = DeletionOutcome(
            deleted: 0, notInTrash: chosen.notInTrash, missing: chosen.missing, activity: nil)
    }

    var isDone: Bool { left.isEmpty }

    /// Deletes the rows of the next items, with their files' paths remembered in
    /// `pending_removals`: whoever runs the deletion removes the files (`removalPass`).
    mutating func deletePart() throws {
        try store.pool.write { db in try deletePart(db) }
    }

    private mutating func deletePart(_ db: Database) throws {
        var tx = WriteTx(db: db, activityID: activity, client: context.client, now: now)
        let before = try Int64.fetchOne(db, sql: "SELECT MAX(seq) FROM changes") ?? 0
        let start = ContinuousClock.now
        var gone: [String] = []
        // One at least, however little time there is.
        let second = left.startIndex + 1
        while let item = left.first,
            left.startIndex < second || ContinuousClock.now - start < partTime
        {
            left.removeFirst()
            let row = try Row.fetchOne(
                db.cachedStatement(sql: "SELECT trashed_at, original_path FROM items WHERE id = ?"),
                arguments: [item.id])
            guard let row else {
                outcome.missing.append(ItemID(unchecked: item.id))
                continue
            }
            guard row["trashed_at"] as Int64? == item.since else {
                outcome.notInTrash.append(ItemID(unchecked: item.id))
                continue
            }
            try tx.delete("items", key: ["id": .text(item.id)])
            try LibraryStore.queueFiles(
                db, ofItem: item.id, originalPath: row["original_path"], since: now)
            gone.append(item.id)
        }
        guard !gone.isEmpty else { return }
        try journals.readNew(db, before: before + 1)
        try LibraryStore.markEarlierActivity(
            db, deletion: activity, at: now, after: before, naming: journals.naming(gone))
        outcome.deleted += gone.count
        tx.summary = ActivitySentence.deleted(kind, outcome.deleted)
        if outcome.activity == nil {
            try store.record(
                db, &tx, kind: kind, context: context, deletedForever: .items(gone.count))
        } else {
            try store.recordMore(db, &tx, context: context, deleted: outcome.deleted)
        }
        outcome.activity = activity
        journals.seq = tx.lastSeq
    }
}

/// Which activities name each of some items in their journals: a tag or a membership an item lost,
/// or a cover it was, is named nowhere else. Read once before a deletion, since it means every
/// journal that can still be undone. A journal does not change once it is written, so after that
/// only those written since are left to read.
struct Journals {
    private let items: Set<String>
    private var activities: [String] = []
    /// For each item, the places in `activities` of those that name it.
    private var named: [String: [Int]] = [:]
    /// The feed's newest entry at the last look: an activity past it was not looked at.
    var seq: Int64

    init(_ db: Database, naming items: [String]) throws {
        self.items = Set(items)
        seq = try Int64.fetchOne(db, sql: "SELECT MAX(seq) FROM changes") ?? 0
        guard !items.isEmpty else { return }
        // Moving things on a large board writes long journals that name no item: SQLite passes
        // over those.
        try read(
            db,
            sql: """
                SELECT id, forward || inverse AS journal FROM activity
                WHERE cannot_undo IS NULL AND (instr(forward, 'itm_') OR instr(inverse, 'itm_'))
                """)
    }

    /// Reads the journals written since the last look, up to the feed's entry `before`.
    mutating func readNew(_ db: Database, before: Int64) throws {
        try read(
            db,
            sql: """
                SELECT id, forward || inverse AS journal FROM activity
                WHERE cannot_undo IS NULL
                    AND id IN (SELECT activity_id FROM changes WHERE seq > ? AND seq < ?)
                """, [seq, before])
    }

    /// The activities that name one of `ids`, which must be among the items asked for at first.
    func naming(_ ids: [String]) -> [String] {
        Set(ids.flatMap { named[$0] ?? [] }).sorted().map { activities[$0] }
    }

    private mutating func read(
        _ db: Database, sql: String, _ arguments: StatementArguments = []
    ) throws {
        let rows = try Row.fetchCursor(db, sql: sql, arguments: arguments)
        while let row = try rows.next() {
            let place = activities.count
            var names = false
            Self.names(in: row["journal"] as String? ?? "", of: items) { id in
                names = true
                if named[id]?.last != place { named[id, default: []].append(place) }
                return true
            }
            if names { activities.append(row["id"]) }
        }
    }

    /// Whether `journal` holds one of `ids` (item ids: `itm_` and 26 characters).
    static func namesAny(of ids: Set<String>, _ journal: String) -> Bool {
        var found = false
        names(in: journal, of: ids) { _ in
            found = true
            return false
        }
        return found
    }

    /// Calls `body` with each of `ids` that `journal` holds, as often as it does, until `body`
    /// says to stop.
    private static func names(in journal: String, of ids: Set<String>, _ body: (String) -> Bool) {
        guard !ids.isEmpty else { return }
        // Byte by byte: a journal can be megabytes long, and every one kept is looked through.
        var journal = journal
        journal.withUTF8 { bytes in
            var rest = UnsafeRawBufferPointer(bytes)
            while let start = rest.baseAddress, let found = memmem(start, rest.count, "itm_", 4) {
                rest = UnsafeRawBufferPointer(rebasing: rest[(UnsafeRawPointer(found) - start)...])
                if rest.count >= 30 {
                    let id = String(decoding: rest.prefix(30), as: UTF8.self)
                    if ids.contains(id), !body(id) { return }
                }
                rest = UnsafeRawBufferPointer(rebasing: rest.dropFirst(4))
            }
        }
    }
}
