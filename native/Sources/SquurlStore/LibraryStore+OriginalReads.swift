import Foundation
import GRDB
import SquurlModels
import Synchronization

// An original is the person's to edit, in any app and at any time. What Squurl knows of it (its words,
// what it shows, its colors, its likeness, its previews) was read from one state of the file, and
// `original_reads` holds the size and date the file had just before. A file that still has them was
// not written since; one that does not is read, and only when it holds something else is what was
// known of it dropped and read anew. What a person wrote on the save is never touched.

/// What a closer look at an original found.
public enum OriginalCheck: Sendable, Hashable {
    /// It holds what it held when it was last read.
    case same
    /// It holds something else. What was read from it before is gone, and the item waits for ingest as
    /// a new one does.
    case replaced
    /// Nothing is at its path, or the item keeps no file.
    case missing
    /// iCloud has its contents. It was not read.
    case away
    /// It was written to while it was read.
    case changing
    case unreadable
}

/// When an original is compared.
public enum OriginalAsked: Sendable, Hashable {
    /// It was written to while the library is open, or its bytes are being added again.
    case whileOpen
    /// In the look at every original that follows a start. `doubtsWords` is for one of which nothing
    /// was noted and whose date is later than its words. They may be of earlier content, though its
    /// row names what it holds now: true lets them go, false keeps them.
    case afterStart(doubtsWords: Bool)
}

/// Originals that may hold something else than when they were last read, as their size and date say.
public struct ChangedOriginals: Sendable, Hashable {
    /// The last item looked at; nil at the library's end.
    public var last: ItemID?
    /// Another size.
    public var resized: [ItemID] = []
    /// Nothing was noted of them yet, and their date is later than the reading of their picture.
    public var laterThanWords: [ItemID] = []
    /// The same size and another date.
    public var redated: [ItemID] = []
    /// How many there were nothing noted of.
    public var unknown = 0
}

/// What the library holds of an item's original.
struct KnownOriginal: Sendable, Hashable {
    /// A line of `original_reads`.
    struct Read: Sendable, Hashable {
        var mark: FileMark
        var sha256: String?
        var moved: Int
        var turn: Int
    }

    var path: String
    var byteSize: Int64?
    var sha256: String?
    /// A link matched by its address: the file is its picture, and no save is matched by it.
    var isPicture: Bool
    var isPending: Bool
    /// When its picture was read, and when it was added.
    var wordsAt: Int64?
    var addedAt: Int64
    var read: Read?

    /// What it held when it was last read, when that is known.
    var held: String? { read.map { $0.sha256 ?? sha256 } ?? sha256 }

    static let select = """
        SELECT i.id, i.kind, i.content_key, i.original_path, i.byte_size, i.sha256, i.ingest_state,
               i.added_at, a.analyzed_at, r.byte_size AS read_size, r.modified AS read_modified,
               r.sha256 AS read_sha256, r.moved, r.turn
        FROM items i LEFT JOIN item_analysis a ON a.item_id = i.id
        LEFT JOIN original_reads r ON r.item_id = i.id
        WHERE i.original_path IS NOT NULL
        """

    init?(_ row: Row) {
        guard let path: String = row["original_path"] else { return nil }
        self.path = path
        byteSize = row["byte_size"]
        sha256 = row["sha256"]
        isPicture = LibraryStore.isAddress(row)
        isPending = row["ingest_state"] == IngestState.pending.rawValue
        wordsAt = row["analyzed_at"]
        addedAt = row["added_at"]
        if let size: Int64 = row["read_size"] {
            read = Read(
                mark: FileMark(byteSize: size, modified: row["read_modified"]),
                sha256: row["read_sha256"], moved: row["moved"], turn: row["turn"])
        }
    }

    static func of(_ id: ItemID, _ db: Database) throws -> KnownOriginal? {
        try Row.fetchOne(db, sql: select + " AND i.id = ?", arguments: [id.rawValue])
            .flatMap(KnownOriginal.init)
    }
}

extension LibraryStore {
    /// After so many looks in a row that found another date on the same content, the dates of this
    /// file say nothing (a volume whose dates never settle), and only its size is asked.
    static let movedMax = 3

    // MARK: Looking, with nothing opened

    /// Looks at the size and date of `limit` originals after `after`, by their items' ids. One of
    /// which nothing was noted, and that nothing speaks against, is noted as it is. A file that is
    /// not there, and one that iCloud has taken off the Mac, are left as they are.
    public func lookAtOriginals(after: ItemID?, limit: Int = 500) async throws -> ChangedOriginals {
        let package = self.package
        let rows = try await pool.read { db in
            try Row.fetchAll(
                db, sql: KnownOriginal.select + " AND i.id > ? ORDER BY i.id LIMIT ?",
                arguments: [after?.rawValue ?? "", limit]
            ).compactMap { row in
                KnownOriginal(row).map { (ItemID(unchecked: row["id"]), $0) }
            }
        }
        let isAway = self.isAway
        let looks = await Self.quietFileWork {
            withoutDownloading {
                rows.map { _, known in
                    Self.insidePackage(known.path, package).flatMap { url in
                        FileLook.at(url.path).map { isAway(url.path, $0) }
                    }
                }
            }
        }
        var found = ChangedOriginals(last: rows.count == limit ? rows.last?.0 : nil)
        var fresh: [(ItemID, KnownOriginal, FileMark)] = []
        for ((id, known), look) in zip(rows, looks) {
            guard let look else { continue }
            if let read = known.read {
                guard !look.isAway, !read.mark.isStill(look.mark) else { continue }
                if look.mark.byteSize != read.mark.byteSize {
                    found.resized.append(id)
                } else if read.moved < Self.movedMax {
                    found.redated.append(id)
                }
                continue
            }
            // Ingest is about to read it.
            guard !known.isPending else { continue }
            found.unknown += 1
            if let size = known.byteSize, size != look.mark.byteSize {
                if !look.isAway { found.resized.append(id) }
            } else if look.mark.modified > known.wordsAt ?? known.addedAt {
                guard !look.isAway else { continue }
                if known.wordsAt == nil {
                    found.redated.append(id)
                } else {
                    found.laterThanWords.append(id)
                }
            } else if !look.isAway, look.changed > known.wordsAt ?? known.addedAt {
                // Written before its picture was read, and touched since: a file with an older date
                // may have been put in its place. (iCloud touches those it takes and brings.)
                found.redated.append(id)
            } else {
                fresh.append((id, known, look.mark))
            }
        }
        if !fresh.isEmpty {
            let rows = fresh
            try await systemWrite { db in
                for (id, known, mark) in rows {
                    try Self.note(db, id, mark, sha256: known.sha256, at: known.path)
                }
            }
        }
        return found
    }

    /// Notes what an original is, for an item that still names it by `path` and has no line yet.
    private static func note(
        _ db: Database, _ id: ItemID, _ mark: FileMark, sha256: String?, at path: String
    ) throws {
        try db.cachedStatement(
            sql: """
                INSERT OR IGNORE INTO original_reads (item_id, byte_size, modified, sha256)
                SELECT id, ?, ?, ? FROM items WHERE id = ? AND original_path = ?
                """
        ).execute(arguments: [mark.byteSize, mark.modified, sha256, id.rawValue, path])
    }

    /// Whether an original may hold something else than when it was last read, as its size and date
    /// say; false for one that is not there or is away.
    public func mayHaveChanged(_ id: ItemID) async throws -> Bool {
        let package = self.package
        guard let known = try await pool.read({ try KnownOriginal.of(id, $0) }),
            let url = Self.insidePackage(known.path, package),
            let look = withoutDownloading({ FileLook.at(url.path) }).map({ isAway(url.path, $0) }),
            !look.isAway
        else { return false }
        if let read = known.read { return !read.mark.isStill(look.mark) }
        return known.byteSize != look.mark.byteSize
            || look.mark.modified > known.wordsAt ?? known.addedAt
    }

    /// Whether iCloud has taken the contents of an item's original off the Mac.
    public func isAway(_ file: URL) -> Bool {
        withoutDownloading { FileLook.at(file.path) }.map { isAway(file.path, $0).isAway } ?? false
    }

    // MARK: Reading

    /// What the file at an original's path holds, with its mark from just before it was read.
    enum HeldNow: Sendable {
        case holds(String, FileMark)
        case missing, away, changing, unreadable
    }

    /// Reads an original whole. Never through a link, never outside the package. `downloads`: one
    /// that iCloud took off the Mac is brought back for it, else it is not read.
    static func held(
        at path: String, _ package: LibraryPackage, downloads: Bool,
        isAway: (String, FileLook) -> FileLook, isStopped: () -> Bool = { false }
    ) -> HeldNow {
        guard let url = insidePackage(path, package) else { return .unreadable }
        func read() -> HeldNow {
            switch SourceFile.openInPlace(url.path) {
            case .failure(let error) where error.code == .ENOENT: return .missing
            case .failure: return .unreadable
            case .success(let file):
                guard let before = file.look else { return .unreadable }
                if !downloads, isAway(url.path, before).isAway { return .away }
                guard let digest = try? file.sha256(isStopped: isStopped) else {
                    return .unreadable
                }
                return file.look?.mark == before.mark ? .holds(digest, before.mark) : .changing
            }
        }
        return downloads ? read() : withoutDownloading(read)
    }

    /// Reads an original and settles what the library knows of it: its new date is noted when it
    /// holds what it held, and what was read from it goes when it holds something else.
    /// Cancelled, it ends soon and changes nothing.
    public func checkOriginal(_ id: ItemID, _ asked: OriginalAsked) async throws -> OriginalCheck {
        let (package, isAway) = (self.package, self.isAway)
        guard let known = try await pool.read({ try KnownOriginal.of(id, $0) }) else {
            return .missing
        }
        let stopped = Stopped()
        let held = await withTaskCancellationHandler {
            await Self.quietFileWork {
                Self.held(
                    at: known.path, package, downloads: false, isAway: isAway,
                    isStopped: { stopped.isSet })
            }
        } onCancel: {
            stopped.set()
        }
        return try await settle(id, known, held, asked)
    }

    /// Writes what a reading of an original found. A system write (see `systemWrite`), in one
    /// transaction. `changing` when the row is no longer what the file was compared with.
    func settle(
        _ id: ItemID, _ known: KnownOriginal, _ held: HeldNow, _ asked: OriginalAsked
    ) async throws -> OriginalCheck {
        let (digest, mark): (String, FileMark)
        switch held {
        case .holds(let now, let before): (digest, mark) = (now, before)
        case .missing: return .missing
        case .away: return .away
        case .changing: return .changing
        case .unreadable: return .unreadable
        }
        let isNewer = known.read == nil && known.wordsAt.map { mark.modified > $0 } ?? false
        // Where nothing says what it held, its size does.
        let holdsTheSame =
            known.held.map { $0 == digest }
            ?? ((known.read?.mark.byteSize ?? known.byteSize) == mark.byteSize)
        // Whether its words are of what it holds is for the look after a start to say.
        if holdsTheSame, isNewer, asked == .whileOpen { return .same }
        let isSame = holdsTheSame && !(isNewer && asked == .afterStart(doubtsWords: true))
        return try await systemWrite { db in
            guard let row = try KnownOriginal.of(id, db), row.path == known.path,
                row.read == known.read
            else { return .changing }
            var read = known.read ?? .init(mark: mark, sha256: nil, moved: 0, turn: 0)
            if !isSame || read.mark.isStill(mark) {
                read.moved = 0
            } else if asked != .whileOpen {
                read.moved += 1
            }
            (read.mark, read.sha256) = (mark, digest)
            if !isSame {
                read.turn += 1
                try Self.takeAnew(
                    db, id, holding: digest, mark.byteSize, isPicture: known.isPicture)
            }
            try Self.keep(db, id, read)
            return isSame ? .same : .replaced
        }
    }

    /// Writes a line of `original_reads`.
    static func keep(_ db: Database, _ id: ItemID, _ read: KnownOriginal.Read) throws {
        try db.cachedStatement(
            sql: """
                INSERT OR REPLACE INTO original_reads
                    (item_id, byte_size, modified, sha256, moved, turn) VALUES (?, ?, ?, ?, ?, ?)
                """
        ).execute(arguments: [
            id.rawValue, read.mark.byteSize, read.mark.modified, read.sha256, read.moved, read.turn,
        ])
    }

    /// Notes a file the library has just written as an item's original, once the row names it.
    static func keep(_ db: Database, _ id: ItemID, _ file: IncomingFile) throws {
        guard let mark = file.mark else { return }
        try keep(db, id, .init(mark: mark, sha256: file.sha256, moved: 0, turn: 0))
    }

    /// Other content lies in an original's place: the row names it, what was read from the earlier
    /// one goes, and the item waits for ingest, whose results replace the previews.
    private static func takeAnew(
        _ db: Database, _ id: ItemID, holding digest: String, _ size: Int64, isPicture: Bool
    ) throws {
        // `sha256` is unique: a save of bytes another one already answers for has none.
        let isTaken =
            try Bool.fetchOne(
                db, sql: "SELECT EXISTS (SELECT 1 FROM items WHERE sha256 = ? AND id <> ?)",
                arguments: [digest, id.rawValue]) ?? false
        try db.execute(
            sql: "UPDATE items SET sha256 = ?, byte_size = ?, ingest_state = ? WHERE id = ?",
            arguments: [
                isPicture || isTaken ? nil : digest, size, IngestState.pending.rawValue,
                id.rawValue,
            ])
        try forgetWhatWasRead(db, id.rawValue)
        // Another PDF, or none: its pages are counted and read as those of a new one.
        for table in ["page_text", "item_pages"] {
            try db.execute(sql: "DELETE FROM \(table) WHERE item_id = ?", arguments: [id.rawValue])
        }
    }

    /// Drops what was read from the picture an item had: its colors, words, labels and vector, and the
    /// ingest steps that wait for it. Not the line of a step that is at work on the old one: it is what
    /// a next start takes up when Squurl ends before that step has cleared away what it wrote.
    static func forgetWhatWasRead(_ db: Database, _ id: String) throws {
        for sql in [
            "DELETE FROM item_colors WHERE item_id = ?",
            "DELETE FROM item_text WHERE item_id = ? AND source IN ('ocr', 'ai')",
            "DELETE FROM item_analysis WHERE item_id = ?",
            "DELETE FROM embeddings WHERE item_id = ?",
            "DELETE FROM jobs WHERE item_id = ? AND kind LIKE 'ingest.%' AND state != 'running'",
        ] { try db.execute(sql: sql, arguments: [id]) }
    }

    // MARK: Whether a result is still of what lies there

    /// How often other content had taken the place of an item's original: what a step or a reading was
    /// begun with, and its result is kept only while it is still so.
    static let turn = "COALESCE((SELECT turn FROM original_reads o WHERE o.item_id = items.id), 0)"

    /// Whether a reading that nobody waits for any more is to end.
    private final class Stopped: Sendable {
        private let flag = Mutex(false)
        var isSet: Bool { flag.withLock { $0 } }
        func set() { flag.withLock { $0 = true } }
    }

    /// `fileWork` for what nobody waits for.
    static func quietFileWork<T: Sendable>(_ body: @escaping @Sendable () -> T) async -> T {
        await withCheckedContinuation { continuation in
            fileQueue.async(qos: .utility, flags: .enforceQoS) {
                continuation.resume(returning: body())
            }
        }
    }

    /// The look, or what a test says instead of iCloud.
    var isAway: @Sendable (String, FileLook) -> FileLook {
        let given = givenAway.withLock { $0 }
        return { path, look in
            guard let given else { return look }
            var look = look
            look.isAway = given(path)
            return look
        }
    }
}
