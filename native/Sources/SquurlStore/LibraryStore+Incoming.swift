import Darwin
import Foundation
import GRDB
import SquurlModels

// An add brings its files into `originals/` before it commits the rows that name them, so an end
// between the two (a crash, a forced quit) leaves files that nothing names. A file without a row
// proves nothing by itself: it can belong to a save made after a backup that was restored, to an
// add that was undone, or to the person. So the library notes the names in `incoming` before the
// files have them, and the commit that names a file strikes its note out. A note that is still
// there when the library opens says that the add never got as far as its commit.

/// A file an add has written into the library, for a row to name.
struct IncomingFile: Sendable, Hashable {
    /// Where the row will name it, relative to the library: an item's original.
    var path: String
    var sha256: String
    var byteSize: Int64
    /// The name it has beside its place until `place` gives it its own. Opening the library
    /// sweeps files of such names (`PartialFiles`).
    var partial: String
    /// Its size and date once it was written, which its place keeps.
    var mark: FileMark?

    func url(_ package: LibraryPackage) -> URL { package.url(forRelativePath: path) }

    func partialURL(_ package: LibraryPackage) -> URL {
        url(package).deletingLastPathComponent().appending(path: partial)
    }
}

/// A line of `incoming`: a file an add was bringing in when Squurl ended.
struct IncomingNote: Sendable, Hashable {
    var path: String
    var sha256: String
    var byteSize: Int64
    var boot: String
}

/// The places in an add where a test ends it.
enum AddStep: Sendable, CaseIterable {
    /// The files are written, under their temporary names.
    case written
    /// Their names are noted.
    case noted
    /// They have them.
    case placed
    /// The rows are written, in the transaction that is about to commit.
    case inserted
    case committed
    /// Not in an add: a file an earlier one left is read, and about to be removed.
    case read
}

extension LibraryStore {
    /// The start of this Mac and the database file, when what is written into the library now
    /// cannot be lost before the next start: nil on a volume that can go away while the Mac runs.
    ///
    /// SQLite does not wait for the disk at each commit. When the power goes, or a disk is pulled
    /// out, the last commits can be lost, though the person was told of them and the files are
    /// there; the notes the commits struck out are then back. Only while the Mac has run on, with
    /// the library on a volume it runs from, does a note mean what it says.
    ///
    /// Nor does a note say anything in another file than the one it was written into: a copy of
    /// the database, or of the whole library, made during an add has the notes and not the rows
    /// that followed. APFS gives no file the number of an earlier one.
    static func boot(_ package: LibraryPackage) -> String? {
        var (database, system) = (stat(), stat())
        guard stat(package.databaseURL.path, &database) == 0,
            stat("/private/var/tmp", &system) == 0, database.st_dev == system.st_dev
        else { return nil }
        var size = 0
        guard sysctlbyname("kern.bootsessionuuid", nil, &size, nil, 0) == 0, size > 1 else {
            return nil
        }
        var id = [UInt8](repeating: 0, count: size)
        guard sysctlbyname("kern.bootsessionuuid", &id, &size, nil, 0) == 0 else { return nil }
        return String(decoding: id.prefix { $0 != 0 }, as: UTF8.self) + " \(database.st_ino)"
    }

    // MARK: Bringing files in

    /// Writes a file beside its place, under a temporary name, with `write`.
    func bring(
        _ path: String, sha256: String, byteSize: Int64,
        _ write: @escaping @Sendable (URL) throws -> Void
    ) async throws -> IncomingFile {
        var file = IncomingFile(
            path: path, sha256: sha256, byteSize: byteSize, partial: PartialFiles.begin())
        let (package, incoming) = (self.package, file)
        do {
            file.mark = try await Self.fileWork {
                let file = incoming
                let temporary = file.partialURL(package)
                try package.makeFolder(temporary.deletingLastPathComponent())
                do { try write(temporary) } catch {
                    // A disk that filled up leaves the part that fitted.
                    unlink(temporary.path)
                    throw error
                }
                return FileLook.at(temporary.path)?.mark
            }
        } catch {
            PartialFiles.finished(file.partial)
            throw error
        }
        return file
    }

    /// Notes the names of an add's files and gives them to them, all of the add at once: one short
    /// write, however many there are. Answers those that could not have theirs, which are gone
    /// again. When it throws, all are.
    func place(_ files: [IncomingFile]) async throws -> Set<IncomingFile> {
        guard !files.isEmpty else { return [] }
        let package = self.package
        defer { for file in files { PartialFiles.finished(file.partial) } }
        do {
            addStep(.written)
            if let boot = Self.boot(package) {
                try await pool.write { db in
                    for file in files {
                        try db.cachedStatement(
                            sql: """
                                INSERT INTO incoming (path, sha256, byte_size, boot)
                                VALUES (?, ?, ?, ?)
                                """
                        ).execute(arguments: [file.path, file.sha256, file.byteSize, boot])
                    }
                }
            }
            addStep(.noted)
        } catch {
            for file in files { unlink(file.partialURL(package).path) }
            throw error
        }
        let failed = try await Self.fileWork {
            files.filter { file in
                let temporary = file.partialURL(package)
                do {
                    try FileManager.default.moveItem(at: temporary, to: file.url(package))
                    return false
                } catch {
                    unlink(temporary.path)
                    return true
                }
            }
        }
        // What has their names is not theirs.
        if !failed.isEmpty { await strikeOut(failed.map(\.path)) }
        return Set(failed)
    }

    /// Removes the files of an add that no row took, and the notes of them after that.
    func discard(_ files: [IncomingFile]) async {
        guard !files.isEmpty else { return }
        let package = self.package
        let gone = try? await Self.fileWork {
            files.map(\.path).filter { path in
                unlink(package.url(forRelativePath: path).path) == 0 || errno == ENOENT
            }
        }
        await strikeOut(gone ?? [])
    }

    /// Strikes notes out. One that stays is looked at when the library opens next.
    private func strikeOut(_ paths: [String]) async {
        _ = try? await pool.write { db in for path in paths { try Self.strikeOut(db, path) } }
    }

    /// The row of `id` names `file` now, in this transaction: its note goes, and what it is stays.
    static func named(_ db: Database, _ file: IncomingFile, by id: ItemID) throws {
        try strikeOut(db, file.path)
        try keep(db, id, file)
    }

    /// Strikes the note of a file out, in the transaction that names it.
    static func strikeOut(_ db: Database, _ path: String) throws {
        try db.cachedStatement(sql: "DELETE FROM incoming WHERE path = ?")
            .execute(arguments: [path])
    }

    // MARK: After an end in the middle

    /// The notes that are there. A line this cannot read is no note: it must not keep the library
    /// from opening.
    static func incomingNotes(_ db: Database) throws -> [IncomingNote] {
        try Row.fetchAll(
            db,
            sql: """
                SELECT path, sha256, byte_size, boot FROM incoming
                WHERE typeof(path) = 'text' AND typeof(sha256) = 'text'
                    AND typeof(byte_size) = 'integer' AND typeof(boot) = 'text'
                """
        ).map {
            IncomingNote(
                path: $0["path"], sha256: $0["sha256"], byteSize: $0["byte_size"],
                boot: $0["boot"])
        }
    }

    /// Removes the files that adds were bringing in when Squurl ended, as the notes found at
    /// opening name them. Returns how many went. It reads each file whole, so it is not for the
    /// opening itself: the core runs it behind everything else.
    ///
    /// A file goes only when everything speaks for it: the Mac has not started since, the file
    /// holds the very bytes the add wrote and nobody touched it since they were read, no previews
    /// were ever made for it, and no row names it.
    /// Otherwise it stays, and nothing asks for it again.
    @discardableResult
    public func removeUnfinishedAdds() async -> Int {
        // Which files no row names is for a whole database to say.
        guard isLookedThrough else { return 0 }
        let notes = unfinishedAdds.withLock { notes in
            defer { notes = [] }
            return notes
        }
        guard !notes.isEmpty else { return 0 }
        return (try? await Self.fileWork { notes.count { self.removeUnfinished($0) } }) ?? 0
    }

    /// Whether the file of a note went. One that is there and cannot be read or removed just now
    /// keeps its note.
    private func removeUnfinished(_ note: IncomingNote) -> Bool {
        let boot = Self.boot(package)
        guard note.boot == boot, case .original(let id)? = Self.ownFile(note.path),
            let url = Self.insidePackage(note.path, package)
        else { return strikeOutNow(note) }
        let looked: SourceFile.State?
        switch SourceFile.openInPlace(url.path) {
        case .failure(let error) where error.code == .ENOENT: return strikeOutNow(note)
        case .failure(let error) where error.code != .EFTYPE: return false
        case .failure: return strikeOutNow(note)
        case .success(let file):
            let previews = package.url(forRelativePath: Self.derivedFolder(of: id))
            guard file.size == note.byteSize,
                !FileManager.default.fileExists(atPath: previews.path)
            else { return strikeOutNow(note) }
            looked = file.state
            guard let sha256 = try? file.sha256() else { return false }
            guard sha256 == note.sha256 else { return strikeOutNow(note) }
        }
        addStep(.read)
        let removal = try? pool.write { db -> FileRemoval in
            let isNamed = try Bool.fetchOne(
                db,
                sql: """
                    SELECT EXISTS (SELECT 1 FROM items WHERE id = ?1 AND original_path = ?2)
                        OR EXISTS (SELECT 1 FROM left_pictures WHERE path = ?2)
                    """, arguments: [id, note.path])
            let removal: FileRemoval =
                isNamed == false && looked != nil && SourceFile.state(at: url.path) == looked
                ? Self.removeInsideLibrary(note.path, package, accepts: .original(id: id))
                : .refused
            if removal != .waits { try Self.strikeOut(db, note.path) }
            return removal
        }
        return removal == .gone
    }

    private func strikeOutNow(_ note: IncomingNote) -> Bool {
        try? pool.write { db in try Self.strikeOut(db, note.path) }
        return false
    }
}
