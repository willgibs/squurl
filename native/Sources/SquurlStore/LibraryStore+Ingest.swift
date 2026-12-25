import Foundation
import GRDB
import SquurlModels

/// Where an item is in ingest.
public enum IngestState: String, Sendable, Hashable {
    /// Added; thumbnails and colours not made yet.
    case pending
    /// The first thumbnail exists.
    case ready
    /// Stored as is; there is nothing to preview (an archive, a text file).
    case noPreview = "no_preview"
    /// The file could not be read or decoded. It is kept; the interface shows a plain tile.
    case failed
}

extension LibraryStore {
    /// Where an item is in ingest, as it is told: `pending` for as long as its picture is still to come.
    /// The row of one that had no time says `failed` all the while: a Squurl that does not know of
    /// waiting then shows it as it always did.
    static let ingestState = """
        (CASE WHEN ingest_state = 'failed' AND \(isComing) THEN 'pending' ELSE ingest_state END)
        """
}

/// What ingest needs to know about an item to work on it.
public struct IngestTarget: Sendable, Hashable {
    public var id: ItemID
    public var kind: ItemKind
    /// The stored original, nil for items without a file.
    public var originalURL: URL?
    /// The path the row names it by: what a result is stored against, since a link's picture can
    /// be another one, or none, by the time one is ready.
    public var originalPath: String?
    public var fileExtension: String?
    /// As it is told (`LibraryStore.ingestState`).
    public var state: IngestState
    /// Whether its row says that ingest gave up on it, which `state` does not while it is tried again.
    public var isGivenUpOn: Bool
    /// How often other content had taken the original's place: a result is stored only while it is
    /// still so.
    public var turn: Int
    /// Whether a first preview was made of what the original holds.
    public var isShown: Bool

    /// Whether previews that are there may be of something the original held before.
    public var mayShowEarlier: Bool { turn > 0 || !isShown }

    /// Whether the item names the same file as in `earlier`, with the same content.
    public func isStill(_ earlier: IngestTarget) -> Bool {
        originalPath == earlier.originalPath && turn == earlier.turn
    }
}

/// What an item's original is called, and what it is.
public struct OriginalNames: Sendable, Hashable {
    public var title: String?
    /// The name of the file it was saved from.
    public var fileName: String?
    /// By the file's bytes once ingest has read them, whatever its name says.
    public var mime: String?

    public init(title: String? = nil, fileName: String? = nil, mime: String? = nil) {
        self.title = title
        self.fileName = fileName
        self.mime = mime
    }
}

/// Facts read from the file itself.
public struct MediaFacts: Sendable, Hashable {
    public var kind: ItemKind?
    public var mime: String?
    public var byteSize: Int64?
    public var width: Int
    public var height: Int
    public var duration: Double?

    public init(
        kind: ItemKind? = nil, mime: String?, byteSize: Int64?, width: Int, height: Int,
        duration: Double?
    ) {
        self.kind = kind
        self.mime = mime
        self.byteSize = byteSize
        self.width = width
        self.height = height
        self.duration = duration
    }
}

/// One palette entry: sRGB hex plus CIE LAB (D65), with the share of the image it covers.
public struct PaletteColor: Sendable, Hashable {
    public var hex: String
    public var l: Double
    public var a: Double
    public var b: Double
    public var weight: Double

    public init(hex: String, l: Double, a: Double, b: Double, weight: Double) {
        self.hex = hex
        self.l = l
        self.a = a
        self.b = b
        self.weight = weight
    }
}

extension LibraryStore {
    /// The item as ingest sees it, or nil if it no longer exists.
    public func ingestTarget(_ id: ItemID) async throws -> IngestTarget? {
        let package = self.package
        return try await pool.read { db in
            guard
                let row = try Row.fetchOne(
                    db,
                    sql: """
                        SELECT kind, original_path, ext, \(Self.ingestState) AS told,
                               ingest_state = 'failed' AS given_up, \(Self.turn) AS turn,
                               placeholder IS NOT NULL AS shown
                        FROM items WHERE id = ?
                        """,
                    arguments: [id.rawValue])
            else { return nil }
            return IngestTarget(
                id: id, kind: ItemKind(rawValue: row["kind"]) ?? .file,
                originalURL: Self.insidePackage(row["original_path"], package),
                originalPath: row["original_path"], fileExtension: row["ext"],
                state: IngestState(rawValue: row["told"]) ?? .pending,
                isGivenUpOn: row["given_up"], turn: row["turn"],
                isShown: row["shown"])
        }
    }

    /// The original file of an item, only if it exists and lies inside the library package.
    public func originalFileURL(for id: ItemID) async throws -> URL? {
        guard let url = try await ingestTarget(id)?.originalURL,
            FileManager.default.fileExists(atPath: url.path)
        else { return nil }
        return url
    }

    /// What the files of `ids` are called and what they are, for a file that leaves the library.
    public func originalNames(of ids: [ItemID]) async throws -> [ItemID: OriginalNames] {
        try await pool.read { db in
            var names: [ItemID: OriginalNames] = [:]
            for start in stride(from: 0, to: ids.count, by: 500) {
                let some = ids[start..<min(start + 500, ids.count)].map(\.rawValue)
                let marks = Array(repeating: "?", count: some.count).joined(separator: ", ")
                for row in try Row.fetchAll(
                    db,
                    sql: "SELECT id, title, original_name, mime FROM items WHERE id IN (\(marks))",
                    arguments: StatementArguments(some))
                {
                    names[ItemID(unchecked: row["id"])] = OriginalNames(
                        title: row["title"], fileName: row["original_name"], mime: row["mime"])
                }
            }
            return names
        }
    }

    /// Resolves a stored relative path, refusing anything that leaves the package (a tampered
    /// database row, a symlink out).
    static func insidePackage(_ relative: String?, _ package: LibraryPackage) -> URL? {
        guard let relative, !relative.isEmpty, !relative.hasPrefix("/") else { return nil }
        let url = package.url(forRelativePath: relative)
        let root = package.root.resolvingSymlinksInPath().path + "/"
        let resolved = url.resolvingSymlinksInPath().path
        return resolved.hasPrefix(root) ? url : nil
    }

    /// Ingest results are derived from the stored file, not edits: they bypass the write path,
    /// so they add no activity (undo history belongs to people and agents), leave `rev` alone
    /// (sync must not see `edited_locally` because thumbnails were made) and stay out of the
    /// change feed. Only ingest's own columns and `item_colors` are written here; palette rows
    /// carry rev 0 like other bookkeeping. Clients learn of them through the worker's events.
    @discardableResult
    func systemWrite<T: Sendable>(_ body: @escaping @Sendable (Database) throws -> T) async throws
        -> T
    {
        try await pool.write { db in try body(db) }
    }

    /// The `items` columns ingest owns: an add writes its first guess (the header probe's size,
    /// which can run out of time, the extension's type) and ingest the truth. They are facts of
    /// the stored file, never edits, so undoing the add must not refuse because ingest has
    /// filled them in (`checkUnchanged`). `sha256` is one too: `takeAnew` writes
    /// it when the file was replaced outside Squurl. Keep in step with the system writes: a new
    /// `items` column written that way is added here, or undoing an add refuses with a conflict.
    static let ingestOwnedItemColumns: Set<String> = [
        "width", "height", "mime", "byte_size", "duration", "kind", "ingest_state", "placeholder",
        "sha256",
    ]

    /// The row an undo brings an item back with, whose SHA-256 is the one it had when it went.
    /// When another item holds that one by now, the original is read: replaced outside Squurl,
    /// it differs, and the item comes back with what its file holds (with none when that is
    /// taken too). Only on such a clash, since the writer waits for the read; the same bytes on
    /// both sides are left to clash.
    static func withDigestOfItsFile(_ op: RowOp, _ db: Database, _ package: LibraryPackage) throws
        -> RowOp
    {
        guard case .insert("items", var row) = op, case .text(let digest)? = row["sha256"],
            case .text(let path)? = row["original_path"], try isTaken(db, digest),
            case .holds(let now) = original(at: path, package), now != digest
        else { return op }
        row["sha256"] = try isTaken(db, now) ? .null : .text(now)
        return .insert(table: "items", row: row)
    }

    /// An undo that brings items back (undoing their delete, or redoing their add) restores
    /// each row as it was, `ready` included, but not the ingest jobs the removal dropped (the
    /// large thumbnails, say) nor derived files removed since. A `ready` item goes back to
    /// `pending`, so the worker's reconciler runs its chain again, which skips what exists.
    /// A system write in the undo's transaction: `ingest_state` is ingest's own column.
    static func requeueRestoredItems(_ db: Database, inverse: [RowOp]) throws {
        for op in inverse {
            // An item put back, or a link's picture.
            let row: SQLRow
            switch op {
            case .insert("items", let item): row = item
            case .update("items", let key, let set, _) where set["original_path"] != nil: row = key
            default: continue
            }
            guard case .text(let id)? = row["id"] else { continue }
            try db.execute(
                sql: """
                    UPDATE items SET ingest_state = ?
                    WHERE id = ? AND ingest_state = ? AND original_path IS NOT NULL
                    """,
                arguments: [IngestState.pending.rawValue, id, IngestState.ready.rawValue])
        }
    }

    /// Tables only ingest and picture analysis write (`recordAppearance`, `recordAnalysis`;
    /// `item_text` has no other writer yet). Their rows enter history only as part
    /// of an item's delete or restore, and ingest may rewrite them afterwards (a regenerate),
    /// so undoing a restore never compares them either. A new table that ingest or analysis
    /// writes is added here, or undoing a restore refuses with a conflict.
    static let ingestOwnedTables: Set<String> = [
        "item_colors", "item_text", "item_analysis", "embeddings",
    ]

    /// Records what the file turned out to be. A system write (see `systemWrite`). False, and nothing
    /// stored, when the item names another file than `path` by now, or none, or other content has
    /// taken its place since `turn`; so for every result below.
    @discardableResult
    public func recordMediaFacts(
        _ id: ItemID, _ facts: MediaFacts, state: IngestState? = nil, of path: String? = nil,
        turn: Int? = nil
    ) async throws -> Bool {
        try await systemWrite { db in
            try db.execute(
                sql: """
                    UPDATE items SET width = ?1, height = ?2, mime = ?3, byte_size = ?4, duration = ?5,
                        kind = COALESCE(?6, kind), ingest_state = COALESCE(?7, ingest_state)
                    WHERE id = ?8 AND (?9 IS NULL OR original_path = ?9)
                      AND (?10 IS NULL OR \(Self.turn) = ?10)
                    """,
                arguments: [
                    facts.width, facts.height, facts.mime, facts.byteSize, facts.duration,
                    facts.kind?.rawValue, state?.rawValue, id.rawValue, path, turn,
                ])
            guard db.changesCount > 0 else { return false }
            // Another file may stand in a PDF's place by now: its pages are not to be found any more.
            if facts.mime != "application/pdf" {
                for table in ["page_text", "item_pages"] {
                    try db.execute(
                        sql: "DELETE FROM \(table) WHERE item_id = ?", arguments: [id.rawValue])
                }
            }
            // Nothing will be read of it that could take the place of the earlier words.
            if state == .noPreview, try Self.wasReplaced(db, id) {
                try Self.forgetWhatWasRead(db, id.rawValue)
            }
            return true
        }
    }

    /// A system write (see `systemWrite`).
    @discardableResult
    public func setIngestState(_ id: ItemID, _ state: IngestState, turn: Int? = nil) async throws
        -> Bool
    {
        try await systemWrite { db in
            try db.execute(
                sql: """
                    UPDATE items SET ingest_state = ?1
                    WHERE id = ?2 AND (?3 IS NULL OR \(Self.turn) = ?3)
                    """,
                arguments: [state.rawValue, id.rawValue, turn])
            return db.changesCount > 0
        }
    }

    /// Stores the placeholder colour and the palette (replacing any earlier one) and marks the
    /// item ready. A system write (see `systemWrite`).
    @discardableResult
    public func recordAppearance(
        _ id: ItemID, placeholder: UInt32, palette: [PaletteColor], of path: String? = nil,
        turn: Int? = nil
    ) async throws -> Bool {
        try await systemWrite { db in
            let failed =
                try Bool.fetchOne(
                    db, sql: "SELECT ingest_state = 'failed' FROM items WHERE id = ?",
                    arguments: [id.rawValue]) ?? false
            try db.execute(
                sql: """
                    UPDATE items SET placeholder = ?1, ingest_state = ?2
                    WHERE id = ?3 AND (?4 IS NULL OR original_path = ?4)
                      AND (?5 IS NULL OR \(Self.turn) = ?5)
                    """,
                arguments: [
                    Int64(placeholder), IngestState.ready.rawValue, id.rawValue, path, turn,
                ])
            // The item may have gone meanwhile; colours of a missing item would break the FK.
            guard db.changesCount > 0 else { return false }
            // What could not be read while nothing could be made of the file can be now.
            if failed {
                try db.execute(
                    sql: "DELETE FROM item_analysis WHERE item_id = ? AND state = 'failed'",
                    arguments: [id.rawValue])
            }
            try Self.setColors(palette, of: id, db)
            return true
        }
    }

    /// Up to eight colors of an item, in the place of those it had.
    static func setColors(_ palette: [PaletteColor], of id: ItemID, _ db: Database) throws {
        try db.execute(sql: "DELETE FROM item_colors WHERE item_id = ?", arguments: [id.rawValue])
        for (index, color) in palette.prefix(8).enumerated() {
            try db.execute(
                sql: """
                    INSERT INTO item_colors (item_id, idx, hex, l, a, b, weight, rev)
                    VALUES (?, ?, ?, ?, ?, ?, ?, 0)
                    """,
                arguments: [
                    id.rawValue, index, color.hex, color.l, color.a, color.b, color.weight,
                ])
        }
    }

    /// The stored palette, strongest first.
    public func palette(of id: ItemID) async throws -> [PaletteColor] {
        try await pool.read { db in
            try Row.fetchAll(
                db,
                sql: "SELECT hex, l, a, b, weight FROM item_colors WHERE item_id = ? ORDER BY idx",
                arguments: [id.rawValue]
            ).map {
                PaletteColor(
                    hex: $0["hex"], l: $0["l"], a: $0["a"], b: $0["b"], weight: $0["weight"])
            }
        }
    }

    /// Items with a file that ingest has not finished with and that have no live job (for
    /// example the app quit between adding the item and queueing its jobs). `among`: only of these.
    public func itemsAwaitingIngest(among: [ItemID]? = nil, limit: Int = 500) async throws
        -> [ItemID]
    {
        try await pool.read { db in
            try String.fetchAll(
                db,
                sql: """
                    SELECT id FROM items
                    WHERE ingest_state = 'pending' AND original_path IS NOT NULL
                      AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.item_id = items.id
                                      AND j.kind LIKE 'ingest.%')
                      AND (?1 IS NULL OR id IN (SELECT value FROM json_each(?1)))
                    ORDER BY rid LIMIT ?2
                    """,
                arguments: [try among.map { try Self.jsonList($0.map(\.rawValue)) }, limit]
            ).map(ItemID.init(unchecked:))
        }
    }

    /// The SVGs that were kept as files without a picture, as they were before Squurl drew them.
    public func undrawnSVGs() async throws -> [ItemID] {
        try await pool.read { db in
            try String.fetchAll(
                db,
                sql: """
                    SELECT id FROM items WHERE mime = 'image/svg+xml' AND ingest_state = 'no_preview'
                      AND original_path LIKE '%.svg'
                      AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.item_id = items.id
                                      AND j.kind LIKE 'ingest.%')
                    ORDER BY rid
                    """
            ).map(ItemID.init(unchecked:))
        }
    }

    /// Every item the library shows, so none that is hidden or in the Trash, the oldest first.
    public func shownItemIDs() async throws -> [ItemID] {
        try await pool.read { db in
            try String.fetchAll(
                db,
                sql: """
                    SELECT id FROM items WHERE trashed_at IS NULL AND hidden_at IS NULL ORDER BY id
                    """
            ).map(ItemID.init(unchecked:))
        }
    }

    /// Item ids that have a file, for regenerating derived data library-wide.
    public func itemIDsWithFiles(after: ItemID? = nil, limit: Int = 1000) async throws -> [ItemID] {
        try await pool.read { db in
            try String.fetchAll(
                db,
                sql: """
                    SELECT id FROM items WHERE original_path IS NOT NULL AND id > ?
                    ORDER BY id LIMIT ?
                    """, arguments: [after?.rawValue ?? "", limit]
            ).map(ItemID.init(unchecked:))
        }
    }
}
