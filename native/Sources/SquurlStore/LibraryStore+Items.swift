import CryptoKit
import Darwin
import Foundation
import GRDB
import SquurlModels
import Synchronization
import UniformTypeIdentifiers

extension LibraryStore {
    // MARK: Add

    /// Adds a file as a new item: hashes it (SHA-256), returns the existing item for an exact
    /// duplicate (`duplicateInTrash` when that item is in the trash), otherwise clones it into
    /// `originals/YYYY/MM/<slug>--<id>.<ext>` and inserts it. The file is opened once (links
    /// resolved, regular files only) and hashed and copied from that descriptor. `measure`
    /// reads the pixel size from the stored copy (ingest passes its header probe); without it
    /// the size is 0 x 0 until ingest has looked at the file. The source is never modified.
    public func addItem(
        fromFile url: URL, options: AddItemOptions = AddItemOptions(),
        measure: MediaMeasure? = nil, context: MutationContext? = nil
    ) async throws -> AddItemResult {
        let file = try SourceFile.open(url).get()
        let source = URL(fileURLWithPath: file.path)
        let digest = try await Self.fileWork { try file.sha256() }
        let match = try await match(digest, from: .file(file))
        if case .failed? = match.putBack?.result { throw Self.notHeld }
        if let save = match.save { return save }

        let now = clock()
        let id = ItemID.generate(at: now)
        let ext = source.pathExtension.lowercased()
        let type = UTType(filenameExtension: ext)
        let kind = options.kind ?? Self.kind(for: type, ext: ext)
        let stem = url.deletingPathExtension().lastPathComponent
        // The on-disk name keeps only a short, plain extension so it stays under 255 bytes.
        let relativePath = Self.originalPath(
            for: id, slug: Self.slug(options.title ?? stem), ext: Self.diskExtension(ext),
            date: now)
        let incoming = try await bring(relativePath, sha256: digest, byteSize: file.size) {
            try file.write(to: $0)
        }
        guard try await place([incoming]).isEmpty else {
            throw StoreError.invalid("the input could not be read")
        }
        let destination = incoming.url(package)
        var width = options.width ?? 0
        var height = options.height ?? 0
        var author = options.author
        if options.width == nil || options.height == nil, kind == .image || kind == .gif,
            let header = await measure?(destination)
        {
            width = options.width ?? header.width
            height = options.height ?? header.height
            author = author ?? Self.clean(header.author)
        }
        let byteSize = file.size

        let row: SQLRow = [
            "id": .text(id.rawValue), "kind": .text(kind.rawValue),
            "title": .of(options.title), "note": .of(options.note),
            "source_url": .of(options.sourceURL), "source_title": .of(options.sourceTitle),
            "author": .of(author), "original_path": .text(relativePath),
            "original_name": .text(url.lastPathComponent), "ext": .of(ext.isEmpty ? nil : ext),
            "mime": .of(Self.mime(for: type, ext: ext)), "byte_size": .int(Int64(byteSize)),
            "sha256": .text(digest), "width": .int(Int64(width)), "height": .int(Int64(height)),
            "duration": .of(options.duration), "captured_at": .of(options.capturedAt?.millis),
            "added_at": .int(now.millis), "updated_at": .int(now.millis),
        ]
        do {
            // Looked for again where nobody else can write: an identical add may have come first.
            let existing = try await write("items.add", context) { tx -> AddItemResult? in
                if let existing = try Self.duplicate(tx.db, ofSHA256: digest) { return existing }
                try tx.insert("items", row)
                try Self.named(tx.db, incoming, by: id)
                return nil
            }
            guard let existing else { return .added(id) }
            await discard([incoming])
            return existing
        } catch {
            await discard([incoming])
            throw error
        }
    }

    /// The existing item with these bytes, as a duplicate result (in the trash or not).
    func duplicate(ofSHA256 digest: String, for seer: Seer = .person) async throws
        -> AddItemResult?
    {
        try await pool.read { db in try Self.duplicate(db, ofSHA256: digest, for: seer) }
    }

    private static func duplicate(
        _ db: Database, ofSHA256 digest: String, for seer: Seer = .person
    ) throws -> AddItemResult? {
        guard let row = try holder(db, sha256: digest, contentKey: nil, for: seer)?.row else {
            return nil
        }
        let id = ItemID(unchecked: row["id"])
        return (row["trashed_at"] as Int64?) == nil ? .duplicate(id) : .duplicateInTrash(id)
    }

    /// Where hashing and copying run: blocking file I/O on big files must not hold one of the
    /// few cooperative-pool threads.
    static let fileQueue: DispatchQueue = {
        let queue = DispatchQueue(
            label: "squurl.store.files", qos: .userInitiated, attributes: .concurrent)
        queue.setSpecific(key: fileQueueKey, value: true)
        return queue
    }()
    private static let fileQueueKey = DispatchSpecificKey<Bool>()
    /// Test probe: set once file work has run on `fileQueue`.
    static let fileWorkRanOnFileQueue = Mutex(false)

    static func fileWork<T: Sendable>(_ body: @escaping @Sendable () throws -> T) async throws
        -> T
    {
        try await withCheckedThrowingContinuation { continuation in
            fileQueue.async {
                if DispatchQueue.getSpecific(key: fileQueueKey) == true {
                    fileWorkRanOnFileQueue.withLock { $0 = true }
                }
                continuation.resume(with: Result { try body() })
            }
        }
    }

    static func sha256(of url: URL) throws -> String {
        let handle = try FileHandle(forReadingFrom: url)
        defer { try? handle.close() }
        var hasher = SHA256()
        while let chunk = try handle.read(upToCount: 1 << 20), !chunk.isEmpty {
            hasher.update(data: chunk)
        }
        return hasher.finalize().map { String(format: "%02x", $0) }.joined()
    }

    /// The kind the system's type names; a video container the system has no movie type for
    /// is a video by its extension (`VideoContainers`).
    static func kind(for type: UTType?, ext: String) -> ItemKind {
        if VideoContainers.names(ext) { return .video }
        guard let type else { return .file }
        if type.conforms(to: .gif) { return .gif }
        if type.conforms(to: .image) { return .image }
        if type.conforms(to: .movie) || type.conforms(to: .video) { return .video }
        if type.conforms(to: .internetShortcut) || type.conforms(to: .url) { return .url }
        return .file
    }

    /// Whether a file with this ending is a video.
    public static func isVideo(ext: String) -> Bool {
        kind(for: UTType(filenameExtension: ext), ext: ext) == .video
    }

    static func mime(for type: UTType?, ext: String) -> String? {
        VideoContainers.mime(forExtension: ext, type: type)
    }

    /// A short, readable, file-system-safe name: lowercase ASCII letters, digits and dashes.
    static func slug(_ text: String) -> String {
        let folded = text.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: nil)
            .lowercased()
        var result = ""
        var pendingDash = false
        for scalar in folded.unicodeScalars {
            if scalar.isASCII, CharacterSet.alphanumerics.contains(scalar) {
                if pendingDash, !result.isEmpty { result.append("-") }
                pendingDash = false
                result.unicodeScalars.append(scalar)
            } else {
                pendingDash = true
            }
            if result.count >= 40 { break }
        }
        return result.isEmpty ? "item" : result
    }

    static func originalPath(for id: ItemID, slug: String, ext: String, date: Date) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        let parts = calendar.dateComponents([.year, .month], from: date)
        let folder = String(format: "originals/%04d/%02d", parts.year ?? 1970, parts.month ?? 1)
        let name = "\(slug)--\(id.rawValue)" + (ext.isEmpty ? "" : ".\(ext)")
        return "\(folder)/\(name)"
    }

    /// Copies a file using an APFS clone when the volume supports it (instant, no extra space).
    /// Writes to a temporary name in the destination folder and renames on success, so the
    /// final name never holds a partial copy; the temporary file is removed on failure.
    static func cloneFile(from source: URL, to destination: URL) throws {
        let files = FileManager.default
        let folder = destination.deletingLastPathComponent()
        try files.createDirectory(at: folder, withIntermediateDirectories: true)
        let partial = PartialFiles.begin()
        defer { PartialFiles.finished(partial) }
        let temporary = folder.appending(path: partial)
        do {
            let cloned = source.withUnsafeFileSystemRepresentation { from in
                temporary.withUnsafeFileSystemRepresentation { to in
                    guard let from, let to else { return false }
                    return clonefile(from, to, 0) == 0
                }
            }
            if !cloned {
                try? files.removeItem(at: temporary)
                try files.copyItem(at: source, to: temporary)
            }
            try files.moveItem(at: temporary, to: destination)
        } catch {
            try? files.removeItem(at: temporary)
            throw error
        }
    }

    /// A regular file's bytes, for a look at it that saves nothing; nil when it has more than `most`.
    /// It is opened as the file of an add is, and it may grow meanwhile. Blocking.
    public static func bytes(of file: URL, most: Int) throws -> Data? {
        let source = try SourceFile.open(file).get()
        guard source.size <= most else { return nil }
        var bytes = Data(capacity: Int(source.size))
        do {
            try source.read { chunk in
                guard bytes.count + chunk.count <= most else { throw StoreError.stopped }
                bytes.append(contentsOf: chunk)
            }
        } catch StoreError.stopped { return nil }
        return bytes
    }

    /// What `items.sha256` holds of a file with these bytes.
    public static func sha256(of bytes: Data) -> String {
        SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
    }

    // MARK: Reading a source file once

    /// A source file opened once: hashing and copying read this descriptor, so the file cannot
    /// be swapped (for a symbolic link to somewhere else) between the checks and the reads.
    final class SourceFile: Sendable {
        let descriptor: Int32
        /// Where the open file really is (symbolic links resolved, `/private` kept).
        let path: String
        let size: Int64

        private init(descriptor: Int32, path: String, size: Int64) {
            self.descriptor = descriptor
            self.path = path
            self.size = size
        }

        deinit { Darwin.close(descriptor) }

        /// Resolves symbolic links, then opens the result without following a link, and only
        /// if it is a regular file.
        static func open(_ url: URL) -> Result<SourceFile, StoreError> {
            guard let resolved = LibraryStore.realPath(url.path) else {
                return .failure(.notFound("no file at \(url.path)"))
            }
            // Non-blocking, so a FIFO cannot stall the open; it is refused just below.
            let fd = Darwin.open(resolved, O_RDONLY | O_NOFOLLOW | O_CLOEXEC | O_NONBLOCK)
            guard fd >= 0 else {
                return switch errno {
                case ENOENT: .failure(.notFound("no file at \(url.path)"))
                case EACCES, EPERM: .failure(.invalid("the file cannot be read"))
                default: .failure(.invalid("the input is not a regular file"))
                }
            }
            var info = stat()
            guard fstat(fd, &info) == 0, info.st_mode & S_IFMT == S_IFREG else {
                Darwin.close(fd)
                return .failure(.invalid("the input is not a regular file"))
            }
            var buffer = [CChar](repeating: 0, count: Int(MAXPATHLEN))
            guard fcntl(fd, F_GETPATH, &buffer) == 0 else {
                Darwin.close(fd)
                return .failure(.invalid("the file cannot be read"))
            }
            let path = String(
                decoding: buffer.prefix { $0 != 0 }.map { UInt8(bitPattern: $0) }, as: UTF8.self)
            return .success(SourceFile(descriptor: fd, path: path, size: Int64(info.st_size)))
        }

        /// Opens what lies at `path` itself: a link there is not followed, and only a regular
        /// file opens.
        static func openInPlace(_ path: String) -> Result<SourceFile, POSIXError> {
            let fd = Darwin.open(path, O_RDONLY | O_NOFOLLOW | O_CLOEXEC | O_NONBLOCK)
            guard fd >= 0 else {
                return .failure(POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO))
            }
            var info = stat()
            guard fstat(fd, &info) == 0, info.st_mode & S_IFMT == S_IFREG else {
                Darwin.close(fd)
                return .failure(POSIXError(.EFTYPE))
            }
            return .success(SourceFile(descriptor: fd, path: path, size: Int64(info.st_size)))
        }

        /// Opens the file at a path found by walking down a folder: no part of the path may be a
        /// link, so what was swapped for one since is not followed, wherever it leads.
        static func openFound(_ path: String) -> Result<SourceFile, StoreError> {
            let fd = Darwin.open(path, O_RDONLY | O_NOFOLLOW_ANY | O_CLOEXEC | O_NONBLOCK)
            guard fd >= 0 else { return .failure(.invalid("the file cannot be read")) }
            var info = stat()
            guard fstat(fd, &info) == 0, info.st_mode & S_IFMT == S_IFREG,
                !FileLook(info).isAway
            else {
                Darwin.close(fd)
                return .failure(.invalid("the file cannot be read"))
            }
            return .success(SourceFile(descriptor: fd, path: path, size: Int64(info.st_size)))
        }

        /// Whether this and `other` are one file, by one name or by two (a hard link), or it cannot
        /// be told. Which name a path stands for cannot be told either, so moving one away might
        /// take the other.
        func isSameFile(as other: SourceFile) -> Bool {
            var (mine, theirs) = (stat(), stat())
            guard fstat(descriptor, &mine) == 0, fstat(other.descriptor, &theirs) == 0 else {
                return true
            }
            return mine.st_dev == theirs.st_dev && mine.st_ino == theirs.st_ino
        }

        /// Which file it is and when it last changed in any way: two that are equal are one file
        /// nobody touched in between.
        struct State: Equatable {
            private var numbers: [Int64]

            fileprivate init(_ info: stat) {
                numbers = [
                    Int64(info.st_dev), Int64(bitPattern: info.st_ino), Int64(info.st_size),
                    Int64(info.st_mtimespec.tv_sec), Int64(info.st_mtimespec.tv_nsec),
                    Int64(info.st_ctimespec.tv_sec), Int64(info.st_ctimespec.tv_nsec),
                ]
            }
        }

        /// How large the open file is and when it was last written, to the nanosecond.
        struct Contents: Equatable {
            private var size: off_t
            private var seconds: Int
            private var nanoseconds: Int

            fileprivate init(_ info: stat) {
                size = info.st_size
                seconds = info.st_mtimespec.tv_sec
                nanoseconds = info.st_mtimespec.tv_nsec
            }
        }

        var contents: Contents? {
            var info = stat()
            return fstat(descriptor, &info) == 0 ? Contents(info) : nil
        }

        var state: State? {
            var info = stat()
            return fstat(descriptor, &info) == 0 ? State(info) : nil
        }

        var look: FileLook? {
            var info = stat()
            return fstat(descriptor, &info) == 0 ? FileLook(info) : nil
        }

        /// The state of what lies at `path` itself: a link there is not followed.
        static func state(at path: String) -> State? {
            var info = stat()
            return lstat(path, &info) == 0 ? State(info) : nil
        }

        /// Whether the open file lies inside one of `roots` (each resolved the same way).
        func isInside(_ roots: [URL]) -> Bool {
            roots.contains { root in
                guard let base = LibraryStore.realPath(root.path) else { return false }
                return LibraryStore.path(path, isInside: base)
            }
        }

        func sha256(isStopped: () -> Bool = { false }) throws -> String {
            var hasher = SHA256()
            try read {
                if isStopped() { throw CancellationError() }
                hasher.update(bufferPointer: $0)
            }
            return hasher.finalize().map { String(format: "%02x", $0) }.joined()
        }

        /// Reads the whole file from the start, a chunk at a time.
        func read(_ body: (UnsafeRawBufferPointer) throws -> Void) throws {
            let chunk = 1 << 20
            let buffer = UnsafeMutableRawPointer.allocate(byteCount: chunk, alignment: 16)
            defer { buffer.deallocate() }
            var offset: off_t = 0
            while true {
                let count = pread(descriptor, buffer, chunk, offset)
                if count < 0 {
                    if errno == EINTR { continue }
                    throw CocoaError(.fileReadUnknown)
                }
                if count == 0 { return }
                try body(UnsafeRawBufferPointer(start: buffer, count: count))
                offset += off_t(count)
            }
        }

        /// Writes the open file's bytes to `temporary` (an APFS clone when the volume supports
        /// it). The caller removes `temporary` when this throws.
        func write(to temporary: URL, isStopped: () -> Bool = { false }) throws {
            let files = FileManager.default
            let cloned = temporary.withUnsafeFileSystemRepresentation { to in
                guard let to else { return false }
                return fclonefileat(descriptor, AT_FDCWD, to, 0) == 0
            }
            if !cloned {
                try? files.removeItem(at: temporary)
                guard files.createFile(atPath: temporary.path, contents: nil) else {
                    throw CocoaError(.fileWriteUnknown)
                }
                let output = try FileHandle(forWritingTo: temporary)
                defer { try? output.close() }
                try read {
                    if isStopped() { throw CancellationError() }
                    try output.write(contentsOf: Data($0))
                }
                // A clone has it already.
                FromElsewhere.copy(from: descriptor, to: temporary.path)
            }
            Self.unlock(temporary)
        }

        /// A clone is locked when its file is ("Locked" in Finder's Get Info), and then it can be
        /// neither renamed nor removed; and hidden when its file is.
        private static func unlock(_ file: URL) {
            var info = stat()
            let flags = UInt32(UF_IMMUTABLE | UF_APPEND | UF_HIDDEN)
            guard lstat(file.path, &info) == 0, info.st_flags & flags != 0 else { return }
            _ = lchflags(file.path, info.st_flags & ~flags)
        }
    }

    /// `realpath(3)`: every symbolic link resolved, `/private` kept (unlike Foundation's
    /// `resolvingSymlinksInPath`, which strips it). Nil when the path does not exist.
    public static func realPath(_ path: String) -> String? {
        guard let resolved = Darwin.realpath(path, nil) else { return nil }
        defer { free(resolved) }
        return String(cString: resolved)
    }

    /// Whether `path` is `base` or lies below it (both already resolved).
    public static func path(_ path: String, isInside base: String) -> Bool {
        let prefix = base.hasSuffix("/") ? base : base + "/"
        return path == base || path.hasPrefix(prefix)
    }

    // MARK: Windowed queries

    /// One page of compact layout rows for a filter and sort, with the total match count.
    /// Pages are keyset-paginated: pass the returned `next` to continue. Each page and its
    /// total are read in one snapshot, but pages are separate reads; under `mostViewed` a
    /// changing count can shift an item between pages (see `ItemSort`). `byColor` goes by
    /// `place`: a stored palette's place among all, the smallest first. `run` is one number for all
    /// the pages that continue one first page. What the first has found out is kept for them: the
    /// total, and the order where it has to be worked out (`KeptOrder`). `client` asks for them.
    public func queryLayout(
        _ filter: ItemFilter = ItemFilter(), sort: ItemSort = .newest,
        place: (@Sendable ([StoredColor]) -> Int)? = nil, run: Int? = nil, client: ClientID? = nil,
        after cursor: PageCursor? = nil,
        limit: Int = 200
    ) async throws -> ItemPage {
        let limit = max(1, min(limit, 5000))
        let phrases = SearchWords.phrases(filter.text ?? "")
        let order: ListOrder =
            switch sort {
            case .nearestColor: filter.color == nil ? .newest : .near
            case .bestMatch: .placed
            case .byColor: place == nil ? .newest : .placed
            case .newest: .newest
            case .oldest: .oldest
            case .mostViewed: .mostViewed
            }
        let words = sort == .bestMatch ? phrases : []
        let place = sort == .byColor ? place : nil
        // Where no index gives the order, it is worked out from every match.
        if filter.color != nil || place != nil || !phrases.isEmpty {
            return try await pool.read { db in
                try self.orderedPage(
                    db, filter, order, run: run, client: client, after: cursor, limit: limit
                ) {
                    if let color = filter.color {
                        return try Self.ofColor(
                            db, filter, color, order, phrases: words, place: place)
                    }
                    if let place { return try Self.byColor(db, filter, place: place) }
                    return try Self.found(db, filter, phrases, order)
                }
            }
        }
        let (keyColumn, descending) =
            switch sort {
            // Without a color nothing is near, without words nothing fits and without `place` nothing
            // has one: as newest (`ItemSort`).
            case .newest, .nearestColor, .bestMatch, .byColor: ("added_at", true)
            case .oldest: ("added_at", false)
            case .mostViewed: ("view_count", true)
            }
        let direction = descending ? "DESC" : "ASC"
        return try await pool.read { db in
            // A walk through the library in order finds the first rows of a large part sooner than
            // reading the part whole; what all of them come to is read from the part either way.
            let start = try Self.smallestPart(db, filter)
            let passes = try filter.passesOver(db)
            let every = Self.matching(filter, passes, from: Self.wholeRead(filter, start))
            var matching = Self.matching(
                filter, passes, from: start.flatMap { $0.isSmall ? $0.part : nil })
            if let cursor {
                matching.clause +=
                    " AND (\(keyColumn), items.id) \(descending ? "<" : ">") (?, ?)"
                matching.arguments += [cursor.key, cursor.id]
            }
            // The page's rows are found first: where no index gives the order, SQLite works out
            // every selected column for every match before it sorts, and a note's amount is not
            // free.
            let rows = try Row.fetchAll(
                db,
                sql: """
                    SELECT items.id AS id, \(Self.layoutSize), \(Self.textAmount), \(Self.isPage),
                           placeholder, page.sort_key AS sort_key
                    FROM (SELECT rid AS page_rid, id AS sort_id, \(keyColumn) AS sort_key
                          FROM \(matching.source)
                          WHERE \(matching.clause)
                          ORDER BY \(keyColumn) \(direction), id \(direction)
                          LIMIT \(limit + 1)) AS page
                    CROSS JOIN items ON items.rid = page.page_rid
                    ORDER BY page.sort_key \(direction), page.sort_id \(direction)
                    """, arguments: matching.arguments)
            let total = try self.total(
                db, filter, run: run, client: client, after: cursor, limit: limit,
                isLast: rows.count <= limit
            ) {
                try Int.fetchOne(
                    db, sql: "SELECT COUNT(*) FROM \(every.source) WHERE \(every.clause)",
                    arguments: every.arguments) ?? 0
            }
            let page = rows.prefix(limit)
            let next =
                rows.count > limit
                ? page.last.map { PageCursor(key: $0["sort_key"], id: $0["id"]) } : nil
            return ItemPage(rows: page.map(Self.layoutRow), total: total, next: next)
        }
    }

    /// A page's row as the layout takes it, from the columns every such statement names alike.
    static func layoutRow(_ row: Row) -> LayoutRow {
        LayoutRow(
            id: ItemID(unchecked: row["id"]), width: row["width"], height: row["height"],
            placeholder: (row["placeholder"] as Int64?).map { UInt32(truncatingIfNeeded: $0) },
            textAmount: row["text_amount"], isPage: row["is_page"])
    }

    /// The items the changes of a batch, or of some activities, added or changed, read from each activity's `forward`
    /// journal as `touched(_:)` counts them: an `items` row by its `id`, a `collection_items`,
    /// `item_tags`, `item_details` or `item_descriptions` row by its `item_id` (an insert carries the
    /// row, an update or a delete its key). A read's journal is `[]`, and so is a deletion forever's
    /// and a sealed activity's. Only those activities are opened, by the `activity_batch` index or
    /// by their ids. The one argument is that of `these`.
    static func changedItemIDs(where these: String) -> String {
        """
        SELECT CASE json_extract(op.value, '$.table')
                 WHEN 'items' THEN coalesce(json_extract(op.value, '$.row.id'),
                                            json_extract(op.value, '$.key.id'))
                 ELSE coalesce(json_extract(op.value, '$.row.item_id'),
                               json_extract(op.value, '$.key.item_id'))
               END
        FROM activity a, json_each(a.forward) one, json_each(one.value) op
        WHERE a.\(these)
          AND json_extract(op.value, '$.table')
              IN ('items', 'collection_items', 'item_tags', 'item_details',
                  'item_descriptions')
        """
    }

    /// The items a filter admits (its color aside), for a statement to read:
    /// `SELECT … FROM \(source) WHERE \(clause)`. `items` is in `source`, and nothing else in it has a
    /// column of the same name.
    struct Matching {
        var source: String
        var clause: String
        /// What `source` asks for, then what `clause` does.
        var arguments: StatementArguments
    }

    /// A part of the library that a filter names and an index lists: a collection, a tag, some
    /// kinds, the Trash, the hidden items.
    private struct NamedPart: Hashable {
        /// Its items, as `member`: what `column` holds of each. `values` are the arguments.
        var members: String
        var column: String
        var values: [String] = []
        /// Says of an item whether it is one of them; nil when the scope says it already.
        var probe: String?

        var arguments: StatementArguments { StatementArguments(values) }

        static func collection(_ id: String) -> Self {
            Self(
                members: """
                    SELECT item_id AS member FROM collection_items WHERE collection_id = ?
                    """,
                column: "items.id", values: [id],
                probe: """
                    EXISTS (SELECT 1 FROM collection_items c
                            WHERE c.item_id = items.id AND c.collection_id = ?)
                    """)
        }

        static func tag(_ id: String) -> Self {
            Self(
                members: "SELECT item_id AS member FROM item_tags WHERE tag_id = ?",
                column: "items.id", values: [id],
                probe: """
                    EXISTS (SELECT 1 FROM item_tags t
                            WHERE t.item_id = items.id AND t.tag_id = ?)
                    """)
        }

        /// The `+` keeps SQLite from starting with every item of a kind and sorting them, where the
        /// library is to be walked in an order and left at the page's end.
        static func kinds(_ kinds: Set<ItemKind>) -> Self {
            let marks = Array(repeating: "?", count: kinds.count).joined(separator: ", ")
            return Self(
                members: "SELECT rid AS member FROM items WHERE kind IN (\(marks))",
                column: "items.rid", values: kinds.map(\.rawValue).sorted(),
                probe: "+kind IN (\(marks))")
        }

        /// The items with these row numbers, a list in JSON.
        static func rows(_ list: String) -> Self {
            Self(
                members: "SELECT value AS member FROM json_each(?)",
                column: "items.rid", values: [list])
        }

        /// The items with a date in `column` (`trashed_at`, `hidden_at`).
        static func dated(_ column: String) -> Self {
            Self(
                members: "SELECT rid AS member FROM items WHERE \(column) IS NOT NULL",
                column: "items.rid")
        }
    }

    /// Up to how many items a part is read whole for the first page of an order. A larger one
    /// has some on nearly every stretch of the library, which is then walked in that order and
    /// left at the page's end.
    static let smallPart = 2000

    /// The parts `filter` names whose items it admits only: its collections, its tags, its kinds.
    private static func named(_ filter: ItemFilter) -> [NamedPart] {
        var parts: [NamedPart] = filter.collections.sorted().map { .collection($0.rawValue) }
        parts += filter.tags.sorted().map { .tag($0.rawValue) }
        if let kinds = filter.kinds, !kinds.isEmpty { parts.append(.kinds(kinds)) }
        return parts
    }

    /// The smallest part `filter` names, and whether it is small; nil when it names none.
    private static func smallestPart(_ db: Database, _ filter: ItemFilter) throws -> (
        part: NamedPart, isSmall: Bool
    )? {
        var candidates = named(filter)
        if filter.scope == .trash { candidates.append(.dated("trashed_at")) }
        if filter.scope == .hidden { candidates.append(.dated("hidden_at")) }
        var smallest: (part: NamedPart, count: Int)?
        for part in candidates {
            // Counted no further than it matters.
            let count =
                try Int.fetchOne(
                    db,
                    sql: "SELECT COUNT(*) FROM (\(part.members) LIMIT \(smallPart + 1))",
                    arguments: part.arguments) ?? 0
            if count < smallest?.count ?? .max { smallest = (part, count) }
        }
        return smallest.map { ($0.part, $0.count <= smallPart) }
    }

    /// The items `filter` admits, for a read of all of them.
    static func matching(_ db: Database, _ filter: ItemFilter) throws -> Matching {
        matching(
            filter, try filter.passesOver(db),
            from: wholeRead(filter, try smallestPart(db, filter)))
    }

    /// Of the items with the row numbers in `rows` (a list in JSON) those `filter` admits, or all.
    static func matching(_ db: Database, _ filter: ItemFilter?, among rows: String) throws
        -> Matching
    {
        if let filter { return matching(filter, try filter.passesOver(db), from: .rows(rows)) }
        let all = NamedPart.rows(rows)
        return Matching(
            source: "items", clause: "rid IN (\(all.members))", arguments: all.arguments)
    }

    /// The part a read of everything `filter` admits starts from. Words name their items
    /// themselves, which are read sooner than a large part.
    private static func wholeRead(
        _ filter: ItemFilter, _ start: (part: NamedPart, isSmall: Bool)?
    ) -> NamedPart? {
        guard let start, start.isSmall || !filter.asksForWords else { return nil }
        return start.part
    }

    /// The same, where SQLite starts from the items of `start`, so that reading a collection costs
    /// what is in it and not what is in the library. `passesOver`: without what is out of sight
    /// (`ItemFilter.passesOver`).
    private static func matching(
        _ filter: ItemFilter, _ passesOver: Bool, from start: NamedPart?
    ) -> Matching {
        var parts: [String]
        var arguments = StatementArguments()
        switch filter.scope {
        case .library: parts = ["trashed_at IS NULL AND hidden_at IS NULL"]
        case .unsorted:
            parts = [
                "trashed_at IS NULL AND hidden_at IS NULL",
                "NOT EXISTS (SELECT 1 FROM collection_items c WHERE c.item_id = items.id)",
            ]
        case .hidden: parts = ["trashed_at IS NULL AND hidden_at IS NOT NULL"]
        case .trash: parts = ["trashed_at IS NOT NULL"]
        case .all: parts = ["trashed_at IS NULL"]
        }
        if passesOver { parts.append("items.id NOT IN (\(OutOfSight.items))") }
        if let batch = filter.batch {
            parts.append("items.id IN (\(changedItemIDs(where: "batch_id = ?")))")
            arguments += [batch.rawValue]
        }
        if let activities = filter.activities {
            let marks = databaseQuestionMarks(count: activities.count)
            parts.append("items.id IN (\(changedItemIDs(where: "id IN (\(marks))")))")
            arguments += StatementArguments(activities.map(\.rawValue))
        }
        // Every collection and every tag must hold, and one of the kinds: a condition for each.
        for part in named(filter) where part != start {
            if let probe = part.probe { parts.append(probe) }
            arguments += part.arguments
        }
        if filter.untagged {
            parts.append("NOT EXISTS (SELECT 1 FROM item_tags t WHERE t.item_id = items.id)")
        }
        if let picture = filter.picture {
            parts.append(picture ? Self.analysable : "NOT (\(Self.analysable))")
        }
        switch filter.description {
        case .written: parts.append(Self.described)
        case .wanted: parts.append(Self.wantsDescription)
        case nil: break
        }
        if let text = filter.text {
            if let phrases = Self.asked(text) {
                let found = Self.searchClause(
                    phrases, inDescriptions: !filter.passesOverDescriptions)
                // Where another list names the items (the part, a batch), the `+` has each of them
                // asked whether the words found it. Without it SQLite tries every item the words
                // found for each item of that list.
                parts.append(start == nil && !filter.isOfChanges ? found.sql : "+\(found.sql)")
                arguments += found.arguments
            } else if filter.asksForWords {
                // Only punctuation: nothing can contain it as a word. Matching everything
                // instead would turn a search into no filter at all.
                parts.append("0")
            }
        }
        if let after = filter.addedAfter {
            // Strictly after, as the API's reference core does.
            parts.append("added_at > ?")
            arguments += [after.millis]
        }
        if let before = filter.addedBefore {
            parts.append("added_at < ?")
            arguments += [before.millis]
        }
        let clause = parts.joined(separator: " AND ")
        guard let start else {
            return Matching(source: "items", clause: clause, arguments: arguments)
        }
        return Matching(
            source: "(\(start.members)) AS part CROSS JOIN items ON \(start.column) = part.member",
            clause: clause, arguments: start.arguments + arguments)
    }

    /// Turns user text into a safe FTS5 query: every phrase must be found in the item, in any
    /// order. Words are split by the index's own tokenizer (`SearchWords`, packages/api/README.md,
    /// "Text search"); words typed together form one phrase, whose words must stand together in
    /// the item, in order, and whose last word is a prefix, or the plural or singular of a word.
    /// Quoting each phrase keeps query syntax out.
    static func ftsQuery(_ text: String) -> String? {
        ftsPhrases(text).map(every)
    }

    /// The phrases `ftsQuery` joins, each as `PhraseQuery` writes it, or nil when the text has no
    /// words. `items.matches` asks for any of them where the search asks for all.
    static func ftsPhrases(_ text: String) -> [String]? { asked(text)?.map(\.text) }

    /// The phrases of a search, or nil when the text has no words.
    static func asked(_ text: String) -> [PhraseQuery]? {
        let phrases = SearchWords.phrases(text)
        guard !phrases.isEmpty else { return nil }
        return phrases.map { PhraseQuery($0) }
    }

    /// The query that asks for every one of `phrases`. FTS5 takes a space for "and" only between
    /// phrases without brackets.
    static func every(_ phrases: [String]) -> String { phrases.joined(separator: " AND ") }

    /// The query that asks for any of them.
    static func any(_ phrases: [String]) -> String { phrases.joined(separator: " OR ") }

    // MARK: Records

    /// Of these, the items one sees in the library: neither hidden nor in the Trash, nor gone. What is
    /// out of sight a person can have open all the same, in the collection that holds it.
    public func inSight(_ ids: [ItemID], for seer: Seer = .person) async throws -> Set<ItemID> {
        guard !ids.isEmpty else { return [] }
        let list = try Self.jsonList(ids.map(\.rawValue))
        return try await pool.read { db in
            let passes = try seer == .agent && OutOfSight.isAny(db)
            let found = try String.fetchAll(
                db,
                sql: """
                    SELECT id FROM items WHERE id IN (SELECT value FROM json_each(?))
                      AND trashed_at IS NULL AND hidden_at IS NULL
                      \(passes ? "AND id NOT IN (\(OutOfSight.items))" : "")
                    """, arguments: [list])
            return Set(found.map { ItemID(unchecked: $0) })
        }
    }

    /// Full records for the given ids, in the same order. Missing ids are skipped.
    public func items(_ ids: [ItemID]) async throws -> [ItemRecord] {
        guard !ids.isEmpty else { return [] }
        let raw = ids.map(\.rawValue)
        return try await pool.read { db in
            var byID: [String: ItemRecord] = [:]
            var analysable = Set<String>()
            for chunk in stride(from: 0, to: raw.count, by: 500).map({
                Array(raw[$0..<min($0 + 500, raw.count)])
            }) {
                let marks = Array(repeating: "?", count: chunk.count).joined(separator: ", ")
                let arguments = StatementArguments(chunk)
                for row in try Row.fetchAll(
                    db, sql: "SELECT * FROM items WHERE id IN (\(marks))", arguments: arguments)
                {
                    let record = Self.itemRecord(row)
                    byID[record.id.rawValue] = record
                    if Self.isAnalysable(row) { analysable.insert(record.id.rawValue) }
                }
                try Self.attachAnalysis(db, to: &byID, ids: chunk, analysable: analysable)
                for row in try Row.fetchAll(
                    db,
                    sql: """
                        SELECT item_id, pages FROM item_pages
                        WHERE state = 'ready' AND item_id IN (\(marks))
                        """, arguments: arguments)
                {
                    byID[row["item_id"]]?.pageCount = row["pages"]
                }
                for row in try Row.fetchAll(
                    db,
                    sql: """
                        SELECT it.item_id, it.tag_id, t.name, it.origin, it.confidence
                        FROM item_tags it JOIN tags t ON t.id = it.tag_id
                        WHERE it.item_id IN (\(marks)) ORDER BY t.name
                        """, arguments: arguments)
                {
                    let tag = ItemTag(
                        tagID: TagID(unchecked: row["tag_id"]), name: row["name"],
                        origin: TagOrigin(rawValue: row["origin"]) ?? .user,
                        confidence: row["confidence"])
                    byID[row["item_id"]]?.tags.append(tag)
                }
                for (id, description) in try Self.descriptions(db, of: chunk) {
                    byID[id]?.description = description
                }
                for detail in try Self.details(db, of: chunk) {
                    byID[detail.itemID.rawValue]?.details.append(detail)
                }
                for row in try Row.fetchAll(
                    db,
                    sql: """
                        SELECT item_id, collection_id FROM collection_items
                        WHERE item_id IN (\(marks)) ORDER BY added_at
                        """, arguments: arguments)
                {
                    byID[row["item_id"]]?.collectionIDs.append(
                        CollectionID(unchecked: row["collection_id"]))
                }
            }
            return raw.compactMap { byID[$0] }
        }
    }

    /// The size an item is laid out at, answered at read time rather than stored, because an
    /// item put back by undo or redo from an older activity log brings its stored size with it.
    ///
    /// A link with no picture has no natural size (lane LS1): it is answered 0 x 0, as a file
    /// nobody measured is, so the grid lays it out as a short plain card from the first read.
    /// Links saved before then hold the old 800 x 600 placeholder. A link kept as a file (an
    /// internet shortcut) has an original and its own measured size, and so does a link that
    /// carries a picture of its page. `isBareLink` is the same rule.
    ///
    /// A note has no pixels, so no size either: its stored 800 x 600 is never read, and what a card
    /// needs to know is how much text it holds (`textAmount`).
    static let layoutSize = """
        CASE WHEN kind = 'note' OR kind IN ('url', 'post') AND original_path IS NULL THEN 0 \
        ELSE width END AS width, \
        CASE WHEN kind = 'note' OR kind IN ('url', 'post') AND original_path IS NULL THEN 0 \
        ELSE height END AS height
        """

    /// Whether an item is a link laid out by the picture of its page, over a foot of its own.
    static let isPage =
        "(kind IN ('url', 'post') AND original_path IS NOT NULL AND width > 0) AS is_page"

    /// How much text a note holds (`NoteShape`), null for every other kind: for the read that lays
    /// items out, and no other, since it reads the note's words.
    static let textAmount = "CASE WHEN kind = 'note' THEN \(NoteShape.sql) END AS text_amount"

    /// `layoutSize`'s rule for a whole record.
    static func isBareLink(_ kind: ItemKind, originalPath: String?) -> Bool {
        (kind == .url || kind == .post) && originalPath == nil
    }

    static func itemRecord(_ row: Row) -> ItemRecord {
        func date(_ column: String) -> Date? { (row[column] as Int64?).map(Date.init(millis:)) }
        // A link put back by undo or redo from a journal written before v6_link_url has no url;
        // its duplicate key still holds the address.
        let key: String? = row["content_key"]
        let url: String? =
            row["url"] ?? key.flatMap { $0.hasPrefix("url:") ? String($0.dropFirst(4)) : nil }
        let kind = ItemKind(rawValue: row["kind"]) ?? .file
        let originalPath: String? = row["original_path"]
        let bare = Self.isBareLink(kind, originalPath: originalPath)
        let title: String? = row["title"]
        let note: String? = row["note"]
        var width: Int = row["width"]
        var height: Int = row["height"]
        if bare || kind == .note { (width, height) = (0, 0) }
        return ItemRecord(
            id: ItemID(unchecked: row["id"]), kind: kind,
            title: title, note: note, url: url, sourceURL: row["source_url"],
            sourceTitle: row["source_title"], author: row["author"],
            originalPath: originalPath, originalName: row["original_name"],
            fileExtension: row["ext"], mimeType: row["mime"], byteSize: row["byte_size"],
            sha256: row["sha256"], width: width, height: height,
            duration: row["duration"], capturedAt: date("captured_at"),
            addedAt: Date(millis: row["added_at"]), updatedAt: Date(millis: row["updated_at"]),
            viewCount: row["view_count"], hiddenAt: date("hidden_at"),
            trashedAt: date("trashed_at"), trashedBy: Self.stamp(row, "trashed_by"),
            rev: row["rev"], tags: [], collectionIDs: [],
            placeholder: (row["placeholder"] as Int64?).map { UInt32(truncatingIfNeeded: $0) },
            textAmount: kind == .note ? NoteShape.amount(note: note, title: title) : nil)
    }

    // MARK: Edits

    /// Updates an item's title and note.
    public func updateItem(_ id: ItemID, _ patch: ItemPatch, context: MutationContext? = nil)
        async throws
    {
        var values = SQLRow()
        if case .set(let title) = patch.title { values["title"] = .of(Self.clean(title)) }
        if case .set(let note) = patch.note { values["note"] = .of(Self.clean(note)) }
        guard !values.isEmpty else { return }
        let set = values
        try await write("items.update", context) { tx in
            var row = set
            row["updated_at"] = .int(tx.now)
            try tx.update("items", key: ["id": .text(id.rawValue)], set: row)
        }
    }

    /// Moves items to the trash. Files stay on disk until the trash is emptied.
    public func trash(_ ids: [ItemID], context: MutationContext? = nil) async throws {
        try await setTimestamp("trashed_at", on: ids, to: true, kind: "items.trash", context)
    }

    /// Takes items out of the trash.
    public func restore(_ ids: [ItemID], context: MutationContext? = nil) async throws {
        try await setTimestamp("trashed_at", on: ids, to: false, kind: "items.restore", context)
    }

    /// Hides items from the library (or shows them again).
    public func setHidden(_ ids: [ItemID], _ hidden: Bool, context: MutationContext? = nil)
        async throws
    {
        try await setTimestamp(
            "hidden_at", on: ids, to: hidden, kind: hidden ? "items.hide" : "items.unhide", context)
    }

    private func setTimestamp(
        _ column: String, on ids: [ItemID], to enabled: Bool, kind: String,
        _ context: MutationContext?
    ) async throws {
        let context = context ?? MutationContext(client: appClientID)
        try await write(kind, context) { tx in
            for id in ids {
                let key: SQLRow = ["id": .text(id.rawValue)]
                guard let row = try tx.fetchRow("items", key: key) else {
                    throw StoreError.notFound(id.rawValue)
                }
                let isSet = (row[column] ?? .null) != .null
                guard isSet != enabled else { continue }
                try tx.update(
                    "items", key: key, set: Self.stateColumns(column, enabled, tx, context))
            }
        }
    }

    /// What a trash, restore, hide or unhide sets. Who trashed it goes with `trashed_at`, named as
    /// this request's activity names its client (contract 0.16.0).
    static func stateColumns(
        _ column: String, _ on: Bool, _ tx: WriteTx, _ context: MutationContext
    ) throws -> SQLRow {
        var set: SQLRow = [column: on ? .int(tx.now) : .null, "updated_at": .int(tx.now)]
        if column == "trashed_at" {
            var writer: (kind: String?, name: String?) = (nil, nil)
            if on { writer = try Self.writer(tx.db, context) }
            set["trashed_by"] = on ? .text(context.client.rawValue) : .null
            set["trashed_by_name"] = .of(writer.name)
            set["trashed_by_kind"] = .of(writer.kind)
        }
        return set
    }

    static func clean(_ text: String?) -> String? {
        guard let trimmed = text?.trimmingCharacters(in: .whitespacesAndNewlines),
            !trimmed.isEmpty
        else { return nil }
        return trimmed
    }
}
