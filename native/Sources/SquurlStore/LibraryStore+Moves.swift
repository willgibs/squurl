import Foundation
import GRDB
import SquurlModels

// Folders a person brings in (packages/api README, "Bringing in folders"), and a collection saved as
// one file. The core reads them and says what comes; here a group of it becomes items, whole or not at
// all, and in the same transaction the move's note says how far it is. So the count is right after any
// end.

/// A file of a move, or a link or a note out of a collection file, and where it goes.
public struct MovedFile: Sendable {
    public enum Content: Sendable {
        /// Where it was found. It is not read there when a part of the path has become a link since.
        case found(URL)
        /// An original out of a collection file, and what it was called at the sender's.
        case sent(URL, name: String?)
        case link(String, picture: NewLinkPicture?)
        case note(String)
    }
    public var content: Content
    /// The older of its two dates.
    public var date: Date?
    /// Its place among the others of its move, by their dates.
    public var addedAt: Date
    /// None for a file that was given by itself.
    public var places: [MovePlace]
    /// What is said of it, for an item that is new.
    public var details: ItemDetails
    /// Its tags, the person's own. One that is there already gets them as well, but not from a
    /// collection file.
    public var tags: [String]
    /// Parts of its picture somebody pointed at, for an item that is new.
    public var parts: [Part] = []
    /// What its picture shows, for an item that is new.
    public var description: SentDescription?
    /// Which of its places it is the cover of.
    public var covers: Set<Int> = []
    /// `0xRRGGBB`: stands in its picture's place until that is made, for an item that is new. Only a library
    /// that is made to look around in a file has one (`OpenedCollection`): a sender's word is not kept.
    public var standIn: UInt32?

    public struct Part: Sendable, Hashable {
        public var place: DetailPlace
        public var words: String?

        public init(place: DetailPlace, words: String?) {
            self.place = place
            self.words = words
        }
    }

    public init(
        _ content: Content, date: Date? = nil, addedAt: Date, places: [MovePlace],
        details: ItemDetails = ItemDetails(), tags: [String] = []
    ) {
        self.content = content
        self.date = date
        self.addedAt = addedAt
        self.places = places
        self.details = details
        self.details.capturedAt = date
        self.tags = tags
    }

    /// A file found in a folder.
    public init(
        url: URL, date: Date?, addedAt: Date, places: [MovePlace],
        details: ItemDetails = ItemDetails(), tags: [String] = []
    ) {
        self.init(
            .found(url), date: date, addedAt: addedAt, places: places, details: details, tags: tags)
    }

    /// Whether it was found in a folder, and not in a collection file.
    var isFound: Bool { if case .found = content { true } else { false } }

    var input: NewItem {
        switch content {
        case .found(let url):
            var input = NewItem(.file(url), details: details)
            input.isFound = true
            return input
        case .sent(let url, let name):
            var input = NewItem(.file(url), details: details, isFromElsewhere: true)
            input.isFound = true
            input.fileName = .some(name)
            return input
        case .link(let address, let picture):
            return NewItem(
                .url(address), details: details, picture: picture, isFromElsewhere: true)
        case .note(let words): return NewItem(.note(words), details: details)
        }
    }
}

/// A collection by its names, the outer one first, below the one the move goes into, if any.
public struct MovePlace: Sendable, Hashable {
    public struct Step: Sendable, Hashable {
        public var name: String
        /// Where it stands among those the move makes beside it, from 0.
        public var rank: Int
        /// What it gets when the move makes it.
        public var color: String?
        /// What an earlier version called it: a collection of that name is it as well.
        public var former: String?

        public init(name: String, rank: Int, color: String? = nil, former: String? = nil) {
            self.name = name
            self.rank = rank
            self.color = color
            self.former = former
        }
    }
    public var steps: [Step]
    /// Of a collection file: which of its collections this is, from 0. The move's note keeps what each
    /// became, so that one that is renamed meanwhile stays the same.
    public var number: Int?

    public init(steps: [Step], number: Int? = nil) {
        self.steps = steps
        self.number = number
    }
}

public enum MovedOutcome: Sendable, Hashable {
    case added(ItemID)
    /// The library had it. `own`: this move had brought it in before it was cut short. `restored`: it was
    /// in the Trash, and this move took it out.
    case there(ItemID, own: Bool, restored: Bool = false)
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
    /// Of a collection file.
    public var sent: Sent?

    /// What a move that goes on after a quit has to know of its collection file.
    public struct Sent: Codable, Sendable, Hashable {
        /// Of what the file says it holds: another file may lie at its path by then.
        public var digest: String
        /// What the collection is called here.
        public var name: String
        /// What its collections became, by their numbers.
        public var made: [Int: CollectionID] = [:]

        public init(digest: String, name: String) {
            self.digest = digest
            self.name = name
        }
    }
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
        let context = MutationContext(
            client: note.client, batch: note.batch,
            clientKind: note.clientKind.flatMap(ClientKind.init(rawValue:)),
            clientName: note.clientName)
        var prepared: [Result<PreparedItem, StoreError>] = []
        for file in files {
            if isStopped() { break }
            let one = await prepare(
                file.input, isStopped: isStopped, for: context.seer)
            if case .failure(.stopped) = one { break }
            prepared.append(one)
        }
        let ready = try await placeFiles(of: prepared, measure: measure)
        do {
            let ((outcomes, kept), activity) = try await recordedWrite(Self.moveKind, context) {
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
                    case .success(var prepared):
                        if let color = file.standIn {
                            prepared.row["placeholder"] = .int(Int64(color))
                        }
                        item = prepared
                    }
                    let outcome: MovedOutcome
                    var there = try Self.existing(tx.db, item, for: context.seer)
                    if there == nil, case .note(let words) = file.content {
                        there = try Self.note(tx.db, saying: words, for: context.seer)
                    }
                    if case .duplicate(let id, let isTrashed, _, _)? = there {
                        if let putBack = item.putBack, putBack.id == id,
                            case .failed = putBack.result
                        {
                            outcomes.append(.failed)
                            continue
                        }
                        let own = try Self.isOwn(tx.db, id, of: note, file)
                        // What a person adds comes back from the Trash, and what lies in a folder of
                        // theirs does not. Nor does what they threw away since this move had it.
                        let comesBack =
                            try isTrashed && !file.isFound && own == .no
                            && !Self.wasFiled(tx.db, id, by: note.batch)
                        if comesBack {
                            try tx.update(
                                "items", key: ["id": .text(id.rawValue)],
                                set: Self.stateColumns("trashed_at", false, tx, context))
                        }
                        outcome = .there(
                            id, own: own == .brought, restored: comesBack || own == .restored)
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
                    var (isNew, isBack) = (false, false)
                    switch outcome {
                    case .added(let new): (id, isNew) = (new, true)
                    case .there(let known, _, let restored): (id, isBack) = (known, restored)
                    case .failed, .noRoom: continue
                    }
                    var isChanged = isNew || isBack
                    // Without a place of its own it goes where the move goes.
                    for place in file.places.isEmpty ? [nil] : file.places.map(Optional.some) {
                        guard let collection = try collections.id(of: place, &tx, &note) else {
                            continue
                        }
                        // It was there before the move was cut short: it is, or somebody took it out.
                        if !isNew,
                            try Self.wasWritten(
                                tx.db, by: note.batch.rawValue, "collection_items",
                                "\(collection.rawValue)/\(id.rawValue)")
                        {
                            continue
                        }
                        if try LibraryStore.collect(&tx, id, into: collection) { isChanged = true }
                        if let number = place?.number, file.covers.contains(number) {
                            let isMade = collections.made.contains(collection)
                            try Self.cover(&tx, collection, isMade: isMade, with: id, of: note)
                        }
                    }
                    if isNew || file.isFound,
                        try tags.give(file.tags, to: id, &tx, since: isNew ? nil : note.batch)
                    {
                        isChanged = true
                    }
                    if isNew {
                        try Self.point(&tx, at: file.parts, of: id, context)
                        if let said = file.description {
                            try Self.describe(&tx, id, as: said, context)
                        }
                    }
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

    private enum Own { case brought, restored, no }

    /// Whether the move itself brought the item in, before it was cut short or in this group, or took
    /// it out of the Trash.
    private static func isOwn(
        _ db: Database, _ id: ItemID, of note: MoveNote, _ file: MovedFile
    ) throws -> Own {
        guard try wasWritten(db, by: note.batch.rawValue, "items", id.rawValue) else { return .no }
        guard !file.isFound else { return .brought }
        // Its first line in the change feed is of whoever added it.
        let first = try String.fetchOne(
            db.cachedStatement(
                sql: """
                    SELECT a.batch_id FROM changes c LEFT JOIN activity a ON a.id = c.activity_id
                    WHERE c.entity = 'items' AND c.entity_id = ? ORDER BY c.seq LIMIT 1
                    """), arguments: [id.rawValue])
        return first == note.batch.rawValue ? .brought : .restored
    }

    /// Whether the item stands where an activity of `batch` put it.
    private static func wasFiled(_ db: Database, _ id: ItemID, by batch: BatchID) throws -> Bool {
        try Bool.fetchOne(
            db.cachedStatement(
                sql: """
                    SELECT EXISTS (
                        SELECT 1 FROM collection_items ci JOIN changes c ON c.seq = ci.rev
                        JOIN activity a ON a.id = c.activity_id
                        WHERE ci.item_id = ? AND a.batch_id = ?)
                    """), arguments: [id.rawValue, batch.rawValue]) ?? false
    }

    /// Gives a collection that the move made the cover it had. One that was there keeps its own, as does
    /// one that a person gave a cover meanwhile.
    /// `isMade`: in this very group, which is recorded only at its end.
    private static func cover(
        _ tx: inout WriteTx, _ collection: CollectionID, isMade: Bool, with item: ItemID,
        of note: MoveNote
    ) throws {
        let key: SQLRow = ["id": .text(collection.rawValue)]
        guard
            try isMade
                || wasWritten(tx.db, by: note.batch.rawValue, "collections", collection.rawValue),
            let row = try tx.fetchRow("collections", key: key),
            (row["cover_item_id"] ?? .null) == .null
        else { return }
        try tx.update(
            "collections", key: key,
            set: ["cover_item_id": .text(item.rawValue), "updated_at": .int(tx.now)])
    }

    /// The details of a new item. One that points at no part of what the item is, at a page of a picture
    /// say, does not come.
    private static func point(
        _ tx: inout WriteTx, at parts: [MovedFile.Part], of item: ItemID, _ context: MutationContext
    ) throws {
        guard !parts.isEmpty else { return }
        let writer = try writer(tx.db, context)
        for (at, part) in parts.enumerated() {
            var row: SQLRow
            do { row = try placed(tx, item, part.place) } catch let error as StoreError {
                switch error {
                case .placeRefused, .noPicture: continue
                default: throw error
                }
            }
            row["id"] = .text(DetailID.generate(at: Date(millis: tx.now)).rawValue)
            row["item_id"] = .text(item.rawValue)
            row["words"] = .of(clean(part.words))
            row["made_by"] = .text(context.client.rawValue)
            row["made_by_name"] = .of(writer.name)
            row["made_by_kind"] = .of(writer.kind)
            // They are shown in the order they were made in.
            row["created_at"] = .int(tx.now - Int64(parts.count - 1 - at))
            row["updated_at"] = row["created_at"]
            try tx.insert("item_details", row)
        }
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

    /// False when the item had all of them. One it has from an agent stays the agent's. One that `batch`
    /// gave it before, and that it has no more, was taken from it since.
    mutating func give(
        _ names: [String], to item: ItemID, _ tx: inout WriteTx, since batch: BatchID?
    ) throws -> Bool {
        var isGiven = false
        for name in names {
            guard let name = LibraryStore.clean(name) else { continue }
            let id = try self.id(of: name, &tx)
            let key: SQLRow = ["item_id": .text(item.rawValue), "tag_id": .text(id)]
            guard try tx.fetchRow("item_tags", key: key) == nil else { continue }
            if let batch,
                try LibraryStore.wasWritten(
                    tx.db, by: batch.rawValue, "item_tags", "\(item.rawValue)/\(id)")
            {
                continue
            }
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
    private(set) var made = Set<CollectionID>()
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
        guard let place, !place.steps.isEmpty else {
            if let number = place?.number { note.sent?.made[number] = into }
            return into
        }
        if let id = known[place] { return id }
        if let number = place.number, let made = note.sent?.made[number],
            try tx.fetchRow("collections", key: ["id": .text(made.rawValue)]) != nil
        {
            known[place] = made
            return made
        }
        var parent = into
        if let number = place.number, number > 0, place.steps.count > 1 {
            // Within the one that the file's own became, whatever it is called by now.
            parent = try id(
                of: MovePlace(steps: Array(place.steps.dropLast()), number: 0), &tx, &note)
        } else {
            for step in place.steps.dropLast() { parent = try find(step, in: parent, &tx, &note) }
        }
        if let step = place.steps.last { parent = try find(step, in: parent, &tx, &note) }
        known[place] = parent
        if let number = place.number { note.sent?.made[number] = parent }
        return parent
    }

    private mutating func find(
        _ step: MovePlace.Step, in parent: CollectionID?, _ tx: inout WriteTx,
        _ note: inout MoveNote
    ) throws -> CollectionID {
        // Somebody put it into another while the move went: what lies there holds none itself.
        if let parent,
            let row = try tx.fetchRow("collections", key: ["id": .text(parent.rawValue)]),
            (row["parent_id"] ?? .null) != .null
        {
            return parent
        }
        let siblings = try inside[parent] ?? Self.read(tx.db, in: parent)
        inside[parent] = siblings
        for name in [step.name, step.former].compactMap(\.self) {
            if let same = siblings.byName[Self.folded(name)] { return same }
        }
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
                "cover_item_id": .null, "color": .of(step.color), "created_at": .int(tx.now),
                "updated_at": .int(tx.now),
            ])
        inside[parent]?.byName[Self.folded(step.name)] = id
        made.insert(id)
        return id
    }

    /// Those that lie there, by name. A hidden one is not found by its name, for a person neither, who
    /// would not see where the folder went: one in sight is made beside it. In a hidden collection that
    /// was chosen for them all are.
    private static func read(_ db: Database, in parent: CollectionID?) throws -> (
        byName: [String: CollectionID], last: Double
    ) {
        let rows = try Row.fetchAll(
            db.cachedStatement(
                sql: """
                    SELECT id, name, position, hidden_at FROM collections
                    WHERE parent_id IS ? ORDER BY position
                    """), arguments: [parent?.rawValue])
        let isHidden = try parent.map { try OutOfSight.hidesCollection(db, $0.rawValue) } ?? false
        let found = isHidden ? rows : rows.filter { $0["hidden_at"] as Int64? == nil }
        return (
            Dictionary(
                found.map { (folded($0["name"]), CollectionID(unchecked: $0["id"])) },
                uniquingKeysWith: { first, _ in first }),
            rows.last?["position"] ?? 0
        )
    }

    private static func folded(_ name: String) -> String { LibraryStore.foldedCollection(name) }
}
