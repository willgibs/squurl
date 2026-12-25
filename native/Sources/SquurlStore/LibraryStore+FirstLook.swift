import Darwin
import Foundation
import GRDB
import SQLite3
import SquurlModels

// A library that a person chooses can come from somebody else: on a disk, out of an archive, from a
// shared folder. Whoever made it chose every file in it, every row of its database, and what the
// database does by itself when Squurl writes to it. So it is looked at before the first write
// (`OpenOptions.firstLook`), and what Squurl did not make keeps it closed. Nothing in it is changed,
// and nothing that was found is taken away.
//
// Nothing the library says of itself counts here, such as that it was checked an hour ago. What
// should be in its database is not listed by hand either: our own migrations say it, run anew.

// MARK: Its files

extension LibraryPackage {
    /// What Squurl opens directly in the package, which is never a link: a database keeps what belongs
    /// to it beside the file a link leads to, where nobody looks.
    private var ownFiles: [URL] {
        let databases = [databaseURL, restoredURL, restoringURL].flatMap { url in
            [url] + DatabaseFiles.sidecars.map { URL(filePath: url.path + $0) }
        }
        return databases + [
            manifestURL, lockURL, cleanCloseURL, damagedURL,
            root.appending(path: "tmp", directoryHint: .notDirectory),
        ]
    }

    /// Looks at everything in the package: files and folders, and no link that leads out of it. The
    /// lock and the manifest are files in it too, so this comes before either is touched.
    func checkNothingLeadsOut() throws {
        guard let base = Self.real(root) else {
            throw StoreError.notALibrary(root.lastPathComponent)
        }
        // Asked for by the names they are opened by: most disks answer with `Squurl.db` as well.
        for file in ownFiles {
            var info = stat()
            if lstat(file.path(percentEncoded: false), &info) == 0, info.st_mode & S_IFMT == S_IFLNK
            {
                throw StoreError.leadsOut(file.lastPathComponent)
            }
        }
        // Each below `base`, and ending in "/" except the first.
        var folders = [""]
        while let below = folders.popLast() {
            try Self.each(in: base + "/" + below, called: below) { name, kind in
                let entry = below + name
                switch kind {
                case S_IFREG: break
                case S_IFDIR: folders.append(entry + "/")
                case S_IFLNK:
                    let target = Self.real(URL(filePath: base + "/" + entry))
                    let staysInside = target.map { $0.hasPrefix(base + "/") } ?? false
                    guard staysInside else { throw StoreError.leadsOut(entry) }
                // A pipe keeps whoever opens it waiting.
                default: throw StoreError.notOurs("neither a file nor a folder at \(entry)")
                }
            }
        }
    }

    /// Tells the name and the kind (`S_IFMT`) of each entry of a folder.
    private static func each(
        in path: String, called below: String, _ hear: (String, mode_t) throws -> Void
    ) throws {
        let file = Darwin.open(path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW_ANY | O_CLOEXEC)
        guard file >= 0, let folder = fdopendir(file) else {
            let code = errno
            if file >= 0 { Darwin.close(file) }
            // Deeper than a path can say. No folder of ours lies four deep.
            if code == ENAMETOOLONG { throw StoreError.notOurs("folders too deep") }
            throw POSIXError(POSIXErrorCode(rawValue: code) ?? .EIO)
        }
        defer { closedir(folder) }
        while true {
            errno = 0
            guard let entry = readdir(folder) else {
                guard errno == 0 else { throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO) }
                return
            }
            let length = Int(entry.pointee.d_namlen)
            let name = withUnsafeBytes(of: &entry.pointee.d_name) { bytes in
                String(validating: bytes.prefix(length), as: UTF8.self)
            }
            guard let name else { throw StoreError.notOurs("a name that is no text in \(below)") }
            guard name != ".", name != ".." else { continue }
            var kind = mode_t(entry.pointee.d_type) << 12
            if entry.pointee.d_type == UInt8(DT_UNKNOWN) {
                var info = stat()
                guard fstatat(dirfd(folder), name, &info, AT_SYMLINK_NOFOLLOW) == 0 else {
                    continue
                }
                kind = info.st_mode & S_IFMT
            }
            try hear(name, kind)
        }
    }
}

// MARK: Its database

/// A table, an index, a trigger or a view, as the database's own list has it.
struct SchemaObject: Hashable {
    var type: String
    var name: String
    var table: String
    /// The statement that made it, in its words. None for an index that comes with a table.
    var words: [String]

    /// Every one in a database. No statement of the database's own runs for it.
    static func all(in db: Database) throws -> [SchemaObject] {
        // As text, whatever somebody stored there.
        try Row.fetchAll(
            db,
            sql: """
                SELECT CAST(type AS TEXT) AS type, CAST(name AS TEXT) AS name,
                    CAST(tbl_name AS TEXT) AS tbl, CAST(sql AS TEXT) AS sql
                FROM sqlite_master
                """
        ).map { row in
            SchemaObject(
                type: row["type"] ?? "", name: row["name"] ?? "", table: row["tbl"] ?? "",
                words: words(of: row["sql"] ?? ""))
        }
    }

    /// What SQLite makes by itself: what `ANALYZE` counted, and where `.recover` puts the rows whose
    /// table it could not tell.
    var isOfSQLite: Bool {
        guard type == "table", name == table else { return false }
        switch name {
        case "sqlite_stat1":
            return words == Self.words(of: "CREATE TABLE sqlite_stat1(tbl,idx,stat)")
        case "sqlite_stat4":
            return words
                == Self.words(of: "CREATE TABLE sqlite_stat4(tbl,idx,neq,nlt,ndlt,sample)")
        default: break
        }
        guard name.hasPrefix("lost_and_found"),
            name.dropFirst("lost_and_found".count).allSatisfy({ $0 == "_" || $0.isASCIIDigit })
        else { return false }
        let start = Self.words(
            of: "CREATE TABLE \(name)(rootpgno INTEGER, pgno INTEGER, nfield INTEGER, id INTEGER")
        guard words.starts(with: start), words.last == ")" else { return false }
        // Then ", c0, c1" and so on.
        let rest = words.dropFirst(start.count).dropLast()
        return rest.count.isMultiple(of: 2)
            && rest.enumerated().allSatisfy { at, word in
                at.isMultiple(of: 2) ? word == "," : word == "c\(at / 2)"
            }
    }

    /// A statement as SQLite reads it: without comments and white space, names and keywords in small
    /// letters. A name in quotes is the name, unless without them it would be something else. What is
    /// not ASCII is written as its number: Swift holds some characters for equal, a Greek question
    /// mark and a semicolon among them, which are not the same to SQLite.
    static func words(of sql: String) -> [String] {
        var out: [String] = []
        var rest = Array(sql.unicodeScalars)[...]
        func isPartOfName(_ scalar: Unicode.Scalar) -> Bool {
            scalar.value >= 0x80 || scalar == "_" || scalar == "$"
                || ("0"..."9").contains(scalar)
                || ("a"..."z").contains(scalar) || ("A"..."Z").contains(scalar)
        }
        func exact(_ scalars: some Sequence<Unicode.Scalar>) -> String {
            scalars.reduce(into: "") { text, scalar in
                text += scalar.isASCII ? String(scalar) : "\\u{\(String(scalar.value, radix: 16))}"
            }
        }
        // As SQLite folds case: ASCII letters alone.
        func text(_ scalars: some Sequence<Unicode.Scalar>) -> String {
            exact(
                scalars.map {
                    ("A"..."Z").contains($0) ? Unicode.Scalar($0.value + 32)! : $0
                })
        }
        /// What stands before the closing `end`, which is doubled where it is meant.
        func quoted(_ end: Unicode.Scalar) -> [Unicode.Scalar] {
            var inside: [Unicode.Scalar] = []
            rest.removeFirst()
            while let next = rest.popFirst() {
                if next == end {
                    guard end != "]", rest.first == end else { break }
                    rest.removeFirst()
                }
                inside.append(next)
            }
            return inside
        }
        while let next = rest.first {
            switch next {
            case " ", "\t", "\n", "\r", "\u{0C}": rest.removeFirst()
            case "-" where rest.dropFirst().first == "-":
                rest = rest.drop { $0 != "\n" }
            case "/" where rest.dropFirst().first == "*":
                rest = rest.dropFirst(2)
                while let one = rest.popFirst() {
                    if one == "*", rest.first == "/" {
                        rest.removeFirst()
                        break
                    }
                }
            case "'": out.append("'" + exact(quoted("'")))
            case "\"", "`", "[":
                let inside = quoted(next == "[" ? "]" : next)
                let name = text(inside)
                let isPlain =
                    inside.first.map { !("0"..."9").contains($0) } == true
                    && inside.allSatisfy(isPartOfName)
                    // No keywords to SQLite, and yet values without the quotes.
                    && name != "true" && name != "false"
                    && sqlite3_keyword_check(name, Int32(name.utf8.count)) == 0
                out.append(isPlain ? name : "\"" + name)
            case _ where isPartOfName(next):
                let name = rest.prefix(while: isPartOfName)
                rest = rest.dropFirst(name.count)
                out.append(text(name))
            default:
                out.append(String(next))
                rest.removeFirst()
            }
        }
        return out
    }
}

extension Character {
    fileprivate var isASCIIDigit: Bool { ("0"..."9").contains(self) }
}

extension LibraryStore {
    /// What a database has that our migrations do not make, up to the last one it has seen. Throws
    /// `newerFormat` for one that a newer Squurl migrated: what that made is not known here.
    static func strangeObjects(
        _ db: Database, extraMigrations: [(String, @Sendable (Database) throws -> Void)] = []
    ) throws -> [SchemaObject] {
        let migrator = Schema.migrator(extra: extraMigrations)
        guard try !migrator.hasBeenSuperseded(db) else {
            throw StoreError.newerFormat(
                found: Schema.formatVersion + 1, supported: Schema.formatVersion)
        }
        let applied = try migrator.appliedMigrations(db)
        guard applied == Array(migrator.migrations.prefix(applied.count)) else {
            throw StoreError.notOurs("migrations out of order")
        }
        var ours = Set(
            try applied.last.map {
                try made(by: migrator, upTo: $0, read: SchemaObject.all)
            } ?? [])
        // Each of ours is there once.
        return try SchemaObject.all(in: db).filter { ours.remove($0) == nil && !$0.isOfSQLite }
    }

    /// Looks at the database that is about to be opened, and writes nothing: it holds what our own
    /// migrations make and nothing else, and it is whole. With the lock held. Tells which of its
    /// search indexes are to be made again.
    static func checkIsOurs(_ package: LibraryPackage, _ options: OpenOptions) throws -> Soundness {
        // A restore that was cut short puts another in its place, and that one alone.
        let isWaiting = isRestoreWaiting(package)
        if !isWaiting {
            // What was begun in it would be taken back at the first opening, after this look.
            var info = stat()
            if lstat(package.databaseURL.path + "-journal", &info) == 0, info.st_size > 0 {
                throw StoreError.integrityCheckFailed(["a change to the database was cut short"])
            }
        }
        return try reading(
            isWaiting ? package.restoredURL : package.databaseURL, isAlone: isWaiting
        ) { db in
            // First, since the check runs what tables say of their columns.
            try checkHoldsOnlyOurs(db, extraMigrations: options.extraMigrations)
            let sound = try check(db)
            // In a person's own these are mended. What somebody else made stays as it is, but for one
            // thing: a row that names nothing goes in a copy, where a migration is due (`mendInACopy`).
            // None ends while there is one, and the library would never open.
            let mixed = options.firstLook == .stranger ? try tablesOfMixedValues(db) : []
            guard mixed.isEmpty else {
                throw StoreError.integrityCheckFailed(
                    mixed.map { "values of another type in \($0)" })
            }
            if options.firstLook == .stranger, !sound.missing.isEmpty {
                throw StoreError.integrityCheckFailed(
                    sound.missing.map { "\($0.object.type) \($0.object.name) is missing" })
            }
            return sound
        }
    }

    /// Whether a copy of the database holds what our own migrations make and nothing else. To be asked
    /// before a copy of a chosen library takes the database's place, which writes to it. Says nothing
    /// of whether it is whole (`snapshotPassesCheck`).
    public static func holdsOnlyOurs(_ snapshot: Snapshot) -> Bool {
        do {
            try reading(snapshot.url, isAlone: false) { db in try checkHoldsOnlyOurs(db) }
            return true
        } catch { return false }
    }

    static func checkHoldsOnlyOurs(
        _ db: Database, extraMigrations: [(String, @Sendable (Database) throws -> Void)] = []
    ) throws {
        try checkMigrationsCanBeRead(db)
        if let first = try strangeObjects(db, extraMigrations: extraMigrations).first {
            throw StoreError.notOurs("\(first.type) \(first.name)")
        }
    }

    /// Reads a database that nobody has looked at yet, in no transaction (`check`), and leaves nothing
    /// beside it. `isAlone`: whatever lies beside the file does not belong to it.
    private static func reading<T>(
        _ database: URL, isAlone: Bool, _ body: (Database) throws -> T
    ) throws -> T {
        var configuration = Configuration()
        configuration.registerSearchWords()
        configuration.readonly = true
        configuration.busyMode = .timeout(5)
        configuration.label = "squurl.first-look"
        configuration.prepareDatabase { db in
            // Whatever the database says, and before any of it is read.
            try db.execute(sql: "PRAGMA trusted_schema = OFF; PRAGMA cell_size_check = ON")
        }
        // As in `refuseNewerDatabase`: with nothing in a WAL the file is read as it stands. With
        // something in it SQLite wants its `-shm`, which goes again if it was not there.
        var info = stat()
        let hasWAL =
            !isAlone && lstat(database.path + "-wal", &info) == 0 && info.st_size > 0
        let shared = database.path + "-shm"
        let hadShared = lstat(shared, &info) == 0
        defer { if hasWAL, !hadShared { unlink(shared) } }
        do {
            let queue = try DatabaseQueue(
                path: hasWAL ? database.path : database.absoluteString + "?immutable=1",
                configuration: configuration)
            defer { try? queue.close() }
            return try queue.inDatabase(body)
        } catch let error as DatabaseError {
            throw damaged(error) ?? error
        }
    }

    /// Makes every index again from its table. SQLite's quick check does not compare the two, and a
    /// query can be answered from the index alone, or find nothing through it.
    static func makeIndexesAgain(_ db: Database) throws {
        do { try db.execute(sql: "REINDEX") } catch let error as DatabaseError
            where error.resultCode == .SQLITE_CONSTRAINT
        {
            throw StoreError.integrityCheckFailed(["two rows where there can be one"])
        }
    }

    // MARK: In a library that is open

    private static let comparedKey = "schema.compared"

    /// How many things the open library's database has that Squurl did not make, by their kind, once
    /// for each version of its schema: nil when that was counted before. For the log alone. A library
    /// that is a person's own is opened whatever this finds, and nothing in it is changed.
    public func countStrangeObjects() async throws -> [String: Int]? {
        let version = Schema.migrator().migrations.last ?? ""
        let found = try await pool.read { db -> [SchemaObject]? in
            let compared = try String.fetchOne(
                db, sql: "SELECT value FROM settings WHERE key = ?", arguments: [Self.comparedKey])
            return compared == version ? nil : try Self.strangeObjects(db)
        }
        guard let found else { return nil }
        // Bookkeeping, not a synced change: written directly with rev 0.
        try await pool.write { db in
            try db.execute(
                sql: "INSERT OR REPLACE INTO settings (key, value, rev) VALUES (?, ?, 0)",
                arguments: [Self.comparedKey, version])
        }
        return Dictionary(grouping: found) { object in
            ["table", "index", "trigger", "view"].contains(object.type) ? object.type : "other"
        }.mapValues(\.count)
    }
}
