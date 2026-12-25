import Foundation
import GRDB
import SquurlModels

// A link can carry a picture of its page (API 1.1.0). It lies in `originals/`, named by the link's
// `original_path`, so ingest, analysis, the Trash and deletion treat it as they treat any original.
// What differs is here: it is given to a link that is there already, taken away again, and leaves
// its file behind while an undo can bring it back.

/// The picture sent with a link, once its bytes were looked at.
public enum NewLinkPicture: Sendable, Hashable {
    case picture(Data, LinkPictureFacts)
    /// Not a picture a link can carry.
    case unreadable
    /// Not looked at in time, so nothing is known of it.
    case failed
}

/// What a picture's own header says of it.
public struct LinkPictureFacts: Sendable, Hashable {
    public var mime: String
    public var fileExtension: String
    public var width: Int
    public var height: Int

    public init(mime: String, fileExtension: String, width: Int, height: Int) {
        self.mime = mime
        self.fileExtension = fileExtension
        self.width = width
        self.height = height
    }
}

/// A link that is there, as a visit to its page needs it.
public struct LinkTarget: Sendable, Hashable {
    public var id: ItemID
    public var url: String
    /// It carries a picture whose file is there.
    public var hasPicture: Bool
    public var isTrashed: Bool
}

/// What `give` did.
public struct GivenPicture: Sendable, Hashable {
    /// Nil when none was given.
    public var picture: API.AddPicture?
    public var titled: Bool
    public var activity: ActivityID?
}

/// A link's picture on its way into the library.
enum PreparedPicture: Sendable {
    /// Written, for the link its file's name ends with. `columns` is what its row then holds.
    case written(for: ItemID, file: IncomingFile, columns: SQLRow)
    /// Not written: the link has one already.
    case notNeeded
    case unreadable
    case failed
}

extension LibraryStore {
    /// The columns a link's picture fills, as they are on a link without one.
    static let noPicture: SQLRow = [
        "original_path": .null, "ext": .null, "mime": .null, "byte_size": .null,
        "width": .int(0), "height": .int(0), "placeholder": .null,
        "ingest_state": .text(IngestState.pending.rawValue),
    ]

    /// Whether a row is a link that carries a picture. A link kept as a file (an internet
    /// shortcut) has an original too, and no key of its address: that file is the item itself.
    static func carriesPicture(_ row: SQLRow) -> Bool {
        guard case .text(let kind)? = row["kind"], case .text? = row["original_path"],
            case .text? = row["content_key"]
        else { return false }
        return isLink(kind)
    }

    static func isLink(_ kind: String?) -> Bool {
        kind == ItemKind.url.rawValue || kind == ItemKind.post.rawValue
    }

    /// Whether a row is a link matched by its address, so that a file it names is its picture. Of a
    /// link kept as a file it is the item itself.
    static func isAddress(_ row: Row) -> Bool {
        isLink(row["kind"]) && row["content_key"] as String? != nil
    }

    /// Whether nothing lies where a row says its picture is. One that cannot be read is there.
    static func isGone(_ path: String, _ package: LibraryPackage) -> Bool {
        guard let url = insidePackage(path, package),
            case .failure(let error) = SourceFile.openInPlace(url.path)
        else { return false }
        return error.code == .ENOENT
    }

    // MARK: Giving one

    /// The link with this id, wherever it is; nil for an item that is none, or that was kept as a file.
    public func link(_ id: ItemID) async throws -> LinkTarget? {
        let found = try await pool.read { db -> (url: String?, path: String?, isTrashed: Bool)? in
            guard
                let row = try Row.fetchOne(
                    db,
                    sql: """
                        SELECT kind, url, content_key, original_path, trashed_at FROM items
                        WHERE id = ?
                        """, arguments: [id.rawValue])
            else { return nil }
            return (
                Self.isAddress(row) ? row["url"] : nil, row["original_path"],
                row["trashed_at"] as Int64? != nil
            )
        }
        guard let found else { throw StoreError.notFound(id.rawValue) }
        guard let url = found.url else { return nil }
        let package = self.package
        var hasPicture = false
        if let path = found.path {
            hasPicture = try await !Self.fileWork { Self.isGone(path, package) }
        }
        return LinkTarget(
            id: id, url: url, hasPicture: hasPicture, isTrashed: found.isTrashed)
    }

    /// Gives a link that is there the picture and the title its page offers, as one change: the
    /// picture unless it has one by now, the title only when it has none. `isStopped` is asked last,
    /// when all is written and about to be committed: nothing of it is kept then, and this throws
    /// `stopped`.
    public func give(
        _ id: ItemID, picture sent: NewLinkPicture?, title: String?,
        isStopped: @escaping @Sendable () -> Bool = { false }, context: MutationContext? = nil
    ) async throws -> GivenPicture {
        guard let link = try await link(id) else { throw StoreError.notFound(id.rawValue) }
        let title = Self.clean(title)
        var picture: PreparedPicture?
        if let sent {
            // An id of no item's, so that the file's name is not that of a picture it had before.
            picture = await preparePicture(
                sent, key: "url:" + link.url, new: .generate(), earlier: nil, title: title,
                at: clock(), isFromElsewhere: true)
        }
        if case .written(_, let file, _)? = picture {
            do {
                if try await place([file]).contains(file) { picture = .failed }
            } catch {
                await discard([file])
                throw error
            }
        }
        let (ready, package) = (picture, self.package)
        do {
            let (given, activity) = try await recordedWrite("items.fetchPicture", context) {
                tx -> GivenPicture in
                let key: SQLRow = ["id": .text(id.rawValue)]
                guard let row = try tx.fetchRow("items", key: key) else {
                    throw StoreError.notFound(id.rawValue)
                }
                let became = try Self.givePicture(&tx, to: id, ready, allowed: true, package)
                var titled = false
                if let title, (row["title"] ?? .null) == .null {
                    try tx.update(
                        "items", key: key,
                        set: ["title": .text(title), "updated_at": .int(tx.now)])
                    titled = true
                }
                tx.summary =
                    became == .added
                    ? ActivitySentence.added(0, pictures: 1, to: nil) : ActivitySentence.editedItem
                self.addStep(.inserted)
                if isStopped() { throw StoreError.stopped }
                return GivenPicture(picture: became, titled: titled)
            }
            if case .written(_, let file, _)? = ready, given.picture != .added {
                await discard([file])
            }
            return GivenPicture(
                picture: given.picture, titled: given.titled, activity: activity)
        } catch {
            if case .written(_, let file, _)? = ready { await discard([file]) }
            throw error
        }
    }

    /// Writes the picture of the link with this key where the link's row will name it. `new` is the
    /// id the link gets if it is not there yet, `earlier` the one it gets from an input before this
    /// one. Never throws: a link is saved without its picture.
    func preparePicture(
        _ sent: NewLinkPicture, key: String, new: ItemID, earlier: ItemID?, title: String?,
        at now: Date, isFromElsewhere: Bool = false
    ) async -> PreparedPicture {
        guard case .picture(let bytes, let facts) = sent else {
            return sent == .failed ? .failed : .unreadable
        }
        do {
            let there = try await pool.read { db in
                try Row.fetchOne(
                    db, sql: "SELECT id, original_path FROM items WHERE content_key = ?",
                    arguments: [key]
                ).map { (id: $0["id"] as String, path: $0["original_path"] as String?) }
            }
            let package = self.package
            if let path = there?.path,
                try await !Self.fileWork({ Self.isGone(path, package) })
            {
                return .notNeeded
            }
            let link = there.map { ItemID(unchecked: $0.id) } ?? earlier ?? new
            var name = Self.slug(title ?? URL(string: String(key.dropFirst(4)))?.host() ?? "page")
            // Another picture of the same link can lie there, for an undo or from the same save.
            if link != new {
                name += "-" + String(ActivityID.generate().rawValue.suffix(8)).lowercased()
            }
            let path = Self.originalPath(for: link, slug: name, ext: facts.fileExtension, date: now)
            let file = try await bring(
                path, sha256: Self.sha256(bytes), byteSize: Int64(bytes.count)
            ) {
                try bytes.write(to: $0, options: .withoutOverwriting)
                if isFromElsewhere { FromElsewhere.note($0.path) }
            }
            return .written(
                for: link, file: file,
                columns: [
                    "original_path": .text(path), "ext": .text(facts.fileExtension),
                    "mime": .text(facts.mime), "byte_size": .int(Int64(bytes.count)),
                    "width": .int(Int64(facts.width)), "height": .int(Int64(facts.height)),
                    "placeholder": .null, "ingest_state": .text(IngestState.pending.rawValue),
                ])
        } catch {
            return .failed
        }
    }

    /// What became of the picture sent with a link that was just inserted.
    static func pictureOutcome(ofNew item: PreparedItem) -> API.AddPicture? {
        switch item.picture {
        case nil: nil
        case .written(let link, _, _)?: link == item.id ? .added : .failed
        case .unreadable?: .unreadable
        // The link that had one went in between.
        case .notNeeded?, .failed?: .failed
        }
    }

    /// Gives a link that is there the picture that came with its address, unless it has one. One
    /// whose file is gone (a copy of the database from before it was removed was restored, or
    /// somebody deleted it) has none. `allowed`: this client may change what is there.
    static func givePicture(
        _ tx: inout WriteTx, to id: ItemID, _ picture: PreparedPicture?, allowed: Bool,
        _ package: LibraryPackage
    ) throws -> API.AddPicture? {
        guard let picture else { return nil }
        let key: SQLRow = ["id": .text(id.rawValue)]
        guard let row = try tx.fetchRow("items", key: key) else { return .failed }
        if case .text(let path)? = row["original_path"], !isGone(path, package) { return .kept }
        guard allowed else { return .notAllowed }
        switch picture {
        case .unreadable: return .unreadable
        case .failed, .notNeeded: return .failed
        case .written(let link, let file, var columns):
            guard link == id else { return .failed }
            columns["updated_at"] = .int(tx.now)
            try tx.update("items", key: key, set: columns)
            try named(tx.db, file, by: id)
            return .added
        }
    }

    // MARK: The files of pictures that were taken away

    /// Removes the previews of links whose picture just went. Where that fails now it is tried
    /// again as every queued file is.
    func removeWhatLeft() async {
        _ = try? await Self.fileWork { self.removalPass() }
    }

    /// Whether a queued path is a link's, which is there and has no use for it: the folder of its
    /// previews while it carries no picture, or a picture it no longer names (the pass has looked
    /// at every path a row names).
    static func isLeft(_ own: OwnFile, by row: Row) -> Bool {
        guard isAddress(row) else { return false }
        return switch own {
        case .derived: row["original_path"] as String? == nil
        case .original: true
        }
    }

    /// Removes what a link that is there left, and its line in the queue, while nothing else can be
    /// written: its picture could come back between the look and the removal, and one that is given
    /// and taken away again queues the same folder anew.
    static func removeLeft(_ path: String, _ own: OwnFile, _ package: LibraryPackage, db: Database)
        throws -> FileRemoval
    {
        // A picture that came back meanwhile has struck it out.
        let queued = try Bool.fetchOne(
            db, sql: "SELECT EXISTS (SELECT 1 FROM pending_removals WHERE path = ?)",
            arguments: [path])
        guard queued == true else { return .waits }
        // A step at work on the link writes into the folder. An undo can bring the same picture back
        // before it ends: its result is taken then, and the previews it wrote must still be there.
        // Of a picture that stays away, the step clears the folder itself.
        if case .derived(let id) = own {
            let atWork = try Bool.fetchOne(
                db,
                sql: """
                    SELECT EXISTS (SELECT 1 FROM jobs WHERE item_id = ? AND state = 'running'
                        AND kind LIKE 'ingest.%')
                    """, arguments: [id])
            guard atWork != true else { return .waits }
        }
        let row = try Row.fetchOne(
            db, sql: "SELECT kind, original_path, content_key FROM items WHERE id = ?",
            arguments: [own.id])
        let named: String? = row?["original_path"]
        let unused = row.map { isLeft(own, by: $0) } ?? true
        let result: FileRemoval =
            unused && named.map(comparable) != comparable(path)
            ? removeInsideLibrary(path, package, accepts: own) : .refused
        if result != .waits {
            try db.execute(sql: "DELETE FROM pending_removals WHERE path = ?", arguments: [path])
        }
        return result
    }

    /// The pictures that left their links before `cutoff`: no undo that is still kept brings them
    /// back. One a link names again is not on the list. With them the files `leaveFiles` put there.
    static func leftPictures(_ db: Database, before cutoff: Int64) throws -> [LeftFile] {
        try Row.fetchAll(
            db, sql: "SELECT path, item_id FROM left_pictures WHERE \(isPast("since"))",
            arguments: [cutoff]
        ).map { LeftFile(path: $0["path"], item: $0["item_id"]) }
    }

    struct LeftFile: Sendable {
        var path: String
        var item: String
    }

    /// A link's previews are of the picture it had last in the library a restore replaces, which
    /// can be another than the restored one names, or none: they are made again. The copy is as it
    /// was, not migrated yet: one from before links had pictures has none to make ready, and may
    /// lack the columns.
    static func makePicturesReadyAgain(_ db: Database) throws {
        guard try db.tableExists("left_pictures") else { return }
        try db.execute(
            sql: """
                UPDATE items SET ingest_state = ? WHERE ingest_state = ? AND kind IN ('url', 'post')
                    AND content_key IS NOT NULL AND original_path IS NOT NULL
                """, arguments: [IngestState.pending.rawValue, IngestState.ready.rawValue])
    }

    /// Queues those of `files` that are still on the list.
    static func queueLeftPictures(
        _ db: Database, _ files: [LeftFile], before cutoff: Int64, since now: Int64
    ) throws {
        for path in files.map(\.path) {
            try db.execute(
                sql: "DELETE FROM left_pictures WHERE path = ? AND since < ?",
                arguments: [path, cutoff])
            guard db.changesCount > 0 else { continue }
            try db.execute(
                sql: "INSERT OR IGNORE INTO pending_removals (path, since) VALUES (?, ?)",
                arguments: [path, now])
        }
    }
}

extension WriteTx {
    /// Sees to what hangs on a link's picture whenever its row names another one or none, whoever
    /// changed it and also in an undo. What was read from the picture that left is derived from it
    /// and goes, outside the journal: an undo makes it again. Its file stays for the undo.
    /// `set` is what the change says of the row: what it leaves unsaid of the picture ingest found
    /// out about the old one, which the journal does not know.
    func pictureChanged(
        _ item: SQLValue, from old: SQLValue, to new: SQLValue, set: SQLRow
    ) throws {
        guard case .text(let id) = item else { return }
        for column in ["placeholder", "ingest_state"] where set[column] == nil {
            try db.execute(
                sql: "UPDATE items SET \(column) = ? WHERE id = ?",
                arguments: [(LibraryStore.noPicture[column] ?? .null).databaseValue, id])
        }
        try LibraryStore.forgetWhatWasRead(db, id)
        try LibraryStore.forgetSteps(db, id)
        try db.execute(sql: "DELETE FROM original_reads WHERE item_id = ?", arguments: [id])
        if case .text(let path) = old {
            try db.execute(
                sql: "INSERT OR REPLACE INTO left_pictures (path, item_id, since) VALUES (?, ?, ?)",
                arguments: [path, id, now])
        }
        let derived = LibraryStore.derivedFolder(of: id)
        if case .text(let path) = new {
            try db.execute(sql: "DELETE FROM left_pictures WHERE path = ?", arguments: [path])
            try db.execute(
                sql: "DELETE FROM pending_removals WHERE path IN (?, ?)",
                arguments: [path, derived])
        } else {
            try db.execute(
                sql: "INSERT OR IGNORE INTO pending_removals (path, since) VALUES (?, ?)",
                arguments: [derived, now])
        }
    }
}

extension RowOp {
    /// Whether this takes a link's picture away.
    var takesPicture: Bool {
        if case .update("items", _, let set, _) = self {
            set["original_path"] == .null
        } else {
            false
        }
    }
}
