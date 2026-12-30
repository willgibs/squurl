import CryptoKit
import Foundation
import GRDB
import SquurlModels
import UniformTypeIdentifiers

// Store operations the command bus needs: writes that report their activity, batch adds with
// duplicate detection for every input kind, detail patches and state changes with per-id
// outcomes.

/// What a stored original says of itself, read without decoding it.
public struct MediaHeader: Sendable, Equatable {
    /// In pixels, or the points of a PDF's first page.
    public var width: Int
    public var height: Int
    /// Who made it, where the file says so.
    public var author: String?

    public init(width: Int, height: Int, author: String? = nil) {
        self.width = width
        self.height = height
        self.author = author
    }
}

/// Reads the header of a stored original, or nil where there is none to read in time.
public typealias MediaMeasure = @Sendable (URL) async -> MediaHeader?

extension LibraryStore {
    // MARK: Write path with the activity id

    /// Runs one mutation in a transaction and records its activity, whose id it returns: nil when
    /// the mutation changed no rows, and then nothing is recorded.
    /// `summary` turns the result into the activity log's summary when the caller gave none.
    func recordedWrite<T: Sendable>(
        _ kind: String, _ context: MutationContext?,
        summary: (@Sendable (T) -> String?)? = nil,
        _ body: @escaping @Sendable (inout WriteTx) throws -> T
    ) async throws -> (T, ActivityID?) {
        let context = context ?? MutationContext(client: appClientID)
        let now = clock()
        do {
            return try await pool.write { [self] db in
                var context = context
                var tx = WriteTx(
                    db: db, activityID: .generate(at: now), client: context.client,
                    now: now.millis)
                let result = try body(&tx)
                if context.summary == nil, let summary { context.summary = summary(result) }
                try record(db, &tx, kind: kind, context: context)
                return (result, tx.isEmpty ? nil : tx.activityID)
            }
        } catch let error as DatabaseError {
            throw Self.translate(error)
        }
    }

    // MARK: Adds

    /// An input made ready to insert: hashed, keyed and (for bytes) written into `originals/`.
    struct PreparedItem: Sendable {
        var id: ItemID
        var row: SQLRow
        var sha256: String?
        var contentKey: String?
        /// Its file in `originals/`, removed again if the item is not inserted.
        var file: IncomingFile?
        /// A duplicate was found before copying, so there is no file.
        var skippedCopy: Bool
        /// A save named these bytes but its original no longer held them.
        var putBack: (id: ItemID, result: PutBack)? = nil
        /// A link's picture, when one came with it.
        var picture: PreparedPicture? = nil

        /// Every file it brings: its own, or a link's picture.
        var files: [IncomingFile] {
            if case .written(_, let file, _)? = picture { return [file] }
            return file.map { [$0] } ?? []
        }
    }

    /// Adds items in one activity, so one undo removes them all. `measure` reads the pixel
    /// size of a stored original cheaply (the core passes ingest's header probe). Each input is checked for a
    /// duplicate (the same bytes, URL or note text), also against earlier inputs of the call.
    /// New items also go into `collection` and get `tags` (created when missing). An input that
    /// cannot be read fails on its own; a missing collection fails the call.
    public func addItems(
        _ items: [NewItem], collection: CollectionID? = nil, tags: [String] = [],
        tagOrigin: TagOrigin = .user, measure: MediaMeasure? = nil,
        context: MutationContext? = nil
    ) async throws -> (outcomes: [ItemAddOutcome], activity: ActivityID?) {
        let added = try await addItemsReportingPutBacks(
            items, collection: collection, tags: tags, tagOrigin: tagOrigin, measure: measure,
            context: context)
        return (added.outcomes, added.activity)
    }

    /// `addItems`, also answering the originals its inputs found gone or replaced, for the host
    /// to log and to make previews again, and what became of the picture each link came with.
    /// `givesPictures`: a link that is there and has none gets the picture that came.
    /// `goesByDefault`: without a `collection`, what is new goes to the one that takes new saves.
    /// `filesWhatIsThere`: so does what was in the library, unless it is in the Trash or hidden.
    public func addItemsReportingPutBacks(
        _ items: [NewItem], collection: CollectionID? = nil, tags: [String] = [],
        tagOrigin: TagOrigin = .user, measure: MediaMeasure? = nil, givesPictures: Bool = true,
        goesByDefault: Bool = false, filesWhatIsThere: Bool = false,
        context: MutationContext? = nil
    ) async throws -> (
        outcomes: [ItemAddOutcome], activity: ActivityID?,
        putBacks: [(id: ItemID, result: PutBack)], pictures: [API.AddPicture?],
        into: API.CollectionRef?, facts: [SaveFacts]
    ) {
        let tagNames = try tags.map { name -> String in
            guard let clean = Self.clean(name) else {
                throw StoreError.invalid("tag name is empty")
            }
            return clean
        }
        let seer = context?.seer ?? .person
        var prepared: [Result<PreparedItem, StoreError>] = []
        // The ids the new links of this save get, by their address: a later one of the same address
        // brings its picture for that link.
        var links: [String: ItemID] = [:]
        for item in items {
            let one = await prepare(item, links: links, for: seer)
            if case .success(let made) = one, let key = made.contentKey, links[key] == nil {
                links[key] = made.id
            }
            prepared.append(one)
        }
        let ready = try await placeFiles(of: prepared, measure: measure)
        do {
            let ((outcomes, pictures, into, facts), activity) = try await recordedWrite(
                "items.add", context
            ) {
                tx -> ([ItemAddOutcome], [API.AddPicture?], API.CollectionRef?, [SaveFacts]) in
                let taking =
                    goesByDefault && collection == nil ? try Self.savesTo(tx.db, for: seer) : nil
                let into = try collection.map { try Self.reference(tx, $0) } ?? taking
                var facts: [SaveFacts] = []
                var outcomes: [ItemAddOutcome] = []
                var pictures: [API.AddPicture?] = []
                var new = Set<ItemID>()
                for entry in ready {
                    var picture: API.AddPicture?
                    var fact = SaveFacts()
                    defer {
                        pictures.append(picture)
                        facts.append(fact)
                    }
                    switch entry {
                    case .failure(let error): outcomes.append(.failed(error))
                    case .success(let item):
                        if var existing = try Self.existing(tx.db, item, for: seer) {
                            if case .duplicate(let id, let trashed, let hidden, _) = existing,
                                let putBack = item.putBack, putBack.id == id
                            {
                                existing =
                                    if case .failed = putBack.result {
                                        .failed(Self.notHeld)
                                    } else {
                                        .duplicate(
                                            id, trashed: trashed, hidden: hidden,
                                            putBack: putBack.result)
                                    }
                            }
                            if case .duplicate(let id, let trashed, let hidden, _) = existing {
                                picture = try Self.givePicture(
                                    &tx, to: id, item.picture,
                                    allowed: givesPictures || new.contains(id),
                                    self.package)
                                if let taking, filesWhatIsThere, !trashed, !hidden {
                                    fact.filed = try Self.collect(&tx, id, into: taking.id)
                                }
                                fact.note = try String.fetchOne(
                                    tx.db, sql: "SELECT note FROM items WHERE id = ?",
                                    arguments: [id.rawValue])
                                fact.mark = SaveMark(
                                    places: try Self.places(tx.db, of: id),
                                    made: fact.filed ? taking?.id : nil,
                                    activity: fact.filed || picture == .added ? tx.activityID : nil)
                            }
                            outcomes.append(existing)
                            continue
                        }
                        guard !item.skippedCopy else {
                            outcomes.append(.failed(.invalid("the library changed; add it again")))
                            continue
                        }
                        try Self.insert(&tx, item, collection: into?.id)
                        picture = Self.pictureOutcome(ofNew: item)
                        for name in tagNames {
                            let (tag, _) = try Self.ensureTag(&tx, name)
                            _ = try Self.tag(&tx, item.id, tag, origin: tagOrigin, confidence: nil)
                        }
                        outcomes.append(.added(item.id))
                        fact.mark = SaveMark(
                            places: try into.map { _ in try Self.places(tx.db, of: item.id) }
                                ?? [:],
                            made: into?.id, activity: tx.activityID)
                        new.insert(item.id)
                    }
                }
                let added = outcomes.filter { if case .added = $0 { true } else { false } }.count
                let given = zip(outcomes, pictures).filter {
                    if case .duplicate = $0 { $1 == .added } else { false }
                }.count
                let filed = facts.count(where: \.filed)
                tx.summary = ActivitySentence.added(
                    added + filed, pictures: given, to: into?.name)
                self.addStep(.inserted)
                return (outcomes, pictures, into, facts)
            }
            addStep(.committed)
            // The files of inputs that turned out to be duplicates go again, and the pictures no
            // link took.
            await discard(
                zip(ready, zip(outcomes, pictures)).flatMap { entry, became -> [IncomingFile] in
                    guard case .success(let item) = entry else { return [] }
                    if item.picture != nil { return became.1 == .added ? [] : item.files }
                    if case .added = became.0 { return [] }
                    return item.files
                })
            return (
                outcomes, activity, ready.compactMap { try? $0.get().putBack }, pictures, into,
                facts
            )
        } catch {
            await discard(ready.flatMap { (try? $0.get())?.files ?? [] })
            throw error
        }
    }

    /// Gives the files of prepared inputs their names (`place`), and reads the size of each
    /// picture. An input whose file could not have its name fails on its own; a link is then saved
    /// without its picture.
    func placeFiles(
        of prepared: [Result<PreparedItem, StoreError>], measure: MediaMeasure?
    ) async throws -> [Result<PreparedItem, StoreError>] {
        let failed = try await place(prepared.flatMap { (try? $0.get())?.files ?? [] })
        var ready: [Result<PreparedItem, StoreError>] = []
        for entry in prepared {
            guard case .success(var item) = entry, let file = item.files.first else {
                ready.append(entry)
                continue
            }
            if item.picture != nil {
                if failed.contains(file) { item.picture = .failed }
            } else if failed.contains(file) {
                ready.append(.failure(.invalid("the input could not be read")))
                continue
            } else {
                await Self.measure(&item.row, file.url(package), measure)
            }
            ready.append(.success(item))
        }
        addStep(.placed)
        return ready
    }

    /// Inserts a prepared item (and its collection membership) through the write path.
    static func insert(
        _ tx: inout WriteTx, _ item: PreparedItem, collection: CollectionID?, addedAt: Int64? = nil
    ) throws {
        var row = item.row
        var file = item.file
        if case .written(item.id, let picture, let columns)? = item.picture {
            row.merge(columns) { _, picture in picture }
            file = picture
        }
        row["added_at"] = .int(addedAt ?? tx.now)
        row["updated_at"] = .int(tx.now)
        try tx.insert("items", asCopy(tx.db, row))
        if let file { try named(tx.db, file, by: item.id) }
        if let collection { _ = try collect(&tx, item.id, into: collection) }
    }

    /// The existing item holding the same content, as a duplicate outcome. A person is told that one
    /// out of sight is hidden; for an agent there is none, and what it sends is a new item.
    static func existing(_ db: Database, _ item: PreparedItem, for seer: Seer = .person) throws
        -> ItemAddOutcome?
    {
        guard
            let (row, isOutOfSight) = try holder(
                db, sha256: item.sha256, contentKey: item.contentKey, for: seer)
        else { return nil }
        return .duplicate(
            ItemID(unchecked: row["id"]), trashed: (row["trashed_at"] as Int64?) != nil,
            hidden: isOutOfSight || (row["hidden_at"] as Int64?) != nil)
    }

    /// Reads and hashes one input, and writes its file beside its place (`placeFiles`). Never
    /// throws: a bad input fails on its own.
    func prepare(
        _ item: NewItem, links: [String: ItemID] = [:],
        isStopped: @escaping @Sendable () -> Bool = { false },
        for seer: Seer = .person
    ) async -> Result<PreparedItem, StoreError> {
        let now = clock()
        let id = ItemID.generate(at: now)
        let details = item.details
        var row: SQLRow = [
            "id": .text(id.rawValue), "title": .of(Self.clean(details.title)),
            "note": .of(Self.clean(details.note)), "source_url": .of(Self.clean(details.sourceURL)),
            "source_title": .of(Self.clean(details.sourceTitle)),
            "author": .of(Self.clean(details.author)),
            "captured_at": .of(details.capturedAt?.millis),
        ]
        do {
            switch item.content {
            case .note(let text):
                row["kind"] = .text(ItemKind.note.rawValue)
                if details.note == nil { row["note"] = .of(Self.clean(text) ?? text) }
                // A placeholder, never read: a note has no size (`LibraryStore.layoutSize`).
                row["width"] = .int(800)
                row["height"] = .int(600)
                let key = "note:" + Self.sha256(Data(text.utf8))
                row["content_key"] = .text(key)
                return .success(
                    PreparedItem(
                        id: id, row: row, contentKey: key, file: nil, skippedCopy: false))
            case .url(let url):
                row["kind"] = .text(ItemKind.url.rawValue)
                row["url"] = .text(url)
                if details.sourceURL == nil { row["source_url"] = .text(url) }
                // No picture, so no natural size: 0 x 0, as a file nobody measured, and the grid
                // lays it out as a short plain card (lane LS1; see `LibraryStore.layoutSize`).
                row["width"] = .int(0)
                row["height"] = .int(0)
                // In the journal too, so that undoing this add sees a picture given since.
                row["original_path"] = .null
                let key = "url:" + url
                row["content_key"] = .text(key)
                var picture: PreparedPicture?
                if let sent = item.picture {
                    picture = await preparePicture(
                        sent, key: key, new: id, earlier: links[key], title: details.title, at: now,
                        isFromElsewhere: item.isFromElsewhere, for: seer)
                }
                return .success(
                    PreparedItem(
                        id: id, row: row, contentKey: key, file: nil, skippedCopy: false,
                        picture: picture))
            case .data(let data, var mime, let fileName):
                if CollectionFile.isOne(name: fileName, head: data) {
                    return .failure(.collectionFile)
                }
                var type = UTType(mimeType: mime)
                let nameExt = fileName.map { ($0 as NSString).pathExtension.lowercased() } ?? ""
                var ext = type?.preferredFilenameExtension ?? nameExt
                if item.isFromElsewhere {
                    let bytes = FileBytes(data)
                    if FileKinds.isProgram(ending: nameExt, mime: mime, bytes) {
                        return .failure(.program)
                    }
                    ext = FileKinds.ending(said: [ext, nameExt], bytes)
                    // Its type and kind too, at once: ingest looks later, and does not change a
                    // kind that was given. Where no ending is borne out, what ingest says of that.
                    type = ext.isEmpty ? nil : UTType(filenameExtension: ext)
                    mime = Self.mime(for: type, ext: ext) ?? "application/octet-stream"
                }
                let digest = Self.sha256(data)
                let kind = Self.kind(for: type ?? UTType(filenameExtension: ext), ext: ext)
                row["kind"] = .text(kind.rawValue)
                row["mime"] = .text(mime)
                row["original_name"] = .of(fileName)
                row["ext"] = .of(ext.isEmpty ? nil : ext)
                row["byte_size"] = .int(Int64(data.count))
                row["sha256"] = .text(digest)
                let match = try await match(
                    digest, from: .data(data), isFromElsewhere: item.isFromElsewhere, for: seer)
                if match.save != nil {
                    return .success(
                        PreparedItem(
                            id: id, row: row, sha256: digest, file: nil, skippedCopy: true,
                            putBack: match.putBack))
                }
                let stem = fileName.map { ($0 as NSString).deletingPathExtension } ?? "item"
                let path = Self.originalPath(
                    for: id, slug: Self.slug(details.title ?? stem),
                    ext: Self.diskExtension(ext), date: now)
                let incoming = try await bring(path, sha256: digest, byteSize: Int64(data.count)) {
                    try data.write(to: $0, options: .withoutOverwriting)
                    if item.isFromElsewhere { FromElsewhere.note($0.path) }
                }
                row["original_path"] = .text(path)
                return .success(
                    PreparedItem(
                        id: id, row: row, sha256: digest, file: incoming, skippedCopy: false,
                        putBack: match.putBack))
            case .file(let url):
                // Opened once: the root check, the hash and the copy all use this descriptor.
                let file: SourceFile
                /// What a folder that is brought in holds is never downloaded for it.
                @Sendable func reading<T>(_ body: () throws -> T) rethrows -> T {
                    try item.isFound ? withoutDownloading(body) : body()
                }
                switch item.isFound
                    ? reading({ SourceFile.openFound(url.path) }) : SourceFile.open(url)
                {
                case .success(let opened): file = opened
                case .failure(let error): return .failure(error)
                }
                if let roots = item.fileRoots, !file.isInside(roots) {
                    return .failure(.outsideFileRoots(url.lastPathComponent))
                }
                let contents = file.contents
                let head = reading { CollectionFile.head(of: file.descriptor) }
                if CollectionFile.isOne(name: file.path, head: head) {
                    return .failure(.collectionFile)
                }
                var ext = URL(fileURLWithPath: file.path).pathExtension.lowercased()
                if item.isFromElsewhere {
                    guard let bytes = FileBytes(descriptor: file.descriptor) else {
                        return .failure(.invalid("the input could not be read"))
                    }
                    if FileKinds.isProgram(ending: ext, mime: nil, bytes) {
                        return .failure(.program)
                    }
                    ext = FileKinds.ending(said: [ext], bytes)
                }
                let digest = try await Self.fileWork {
                    try reading { try file.sha256(isStopped: isStopped) }
                }
                let type = UTType(filenameExtension: ext)
                row["kind"] = .text(Self.kind(for: type, ext: ext).rawValue)
                row["mime"] = .of(Self.mime(for: type, ext: ext))
                let fileName: String? = item.fileName ?? url.lastPathComponent
                row["original_name"] = .of(fileName)
                row["ext"] = .of(ext.isEmpty ? nil : ext)
                row["byte_size"] = .int(file.size)
                row["sha256"] = .text(digest)
                let match = try await match(
                    digest, from: .file(file), isFromElsewhere: item.isFromElsewhere, for: seer)
                if match.save != nil {
                    return .success(
                        PreparedItem(
                            id: id, row: row, sha256: digest, file: nil, skippedCopy: true,
                            putBack: match.putBack))
                }
                let stem = fileName.map { ($0 as NSString).deletingPathExtension } ?? "item"
                let path = Self.originalPath(
                    for: id, slug: Self.slug(details.title ?? stem),
                    ext: Self.diskExtension(ext), date: now)
                let incoming = try await bring(path, sha256: digest, byteSize: file.size) {
                    let copy = $0
                    try reading { try file.write(to: copy, isStopped: isStopped) }
                    if item.isFromElsewhere { FromElsewhere.note(copy.path) }
                    // Written since it was hashed: the copy holds something else, or half of it.
                    guard contents != nil, file.contents == contents else {
                        throw StoreError.invalid("the file changed while it was read")
                    }
                }
                row["original_path"] = .text(path)
                return .success(
                    PreparedItem(
                        id: id, row: row, sha256: digest, file: incoming, skippedCopy: false,
                        putBack: match.putBack))
            }
        } catch let error as StoreError {
            return .failure(error)
        } catch is CancellationError {
            return .failure(.stopped)
        } catch let error as CocoaError where error.code == .fileReadNoPermission {
            return .failure(.invalid("the file cannot be read"))
        } catch  where Self.isDiskFull(error) {
            return .failure(.diskFull)
        } catch {
            return .failure(.invalid("the input could not be read"))
        }
    }

    private static func isDiskFull(_ error: any Error) -> Bool {
        let error = error as NSError
        let under = error.userInfo[NSUnderlyingErrorKey] as? NSError
        return [error, under].contains {
            switch $0?.domain {
            case NSCocoaErrorDomain?: $0?.code == CocoaError.fileWriteOutOfSpace.rawValue
            case NSPOSIXErrorDomain?: $0?.code == Int(ENOSPC) || $0?.code == Int(EDQUOT)
            default: false
            }
        }
    }

    /// Width and height of a stored original, from the caller's measure (ingest's header
    /// probe); 0 x 0 until ingest has looked at the file. And its maker, unless whoever saved it
    /// named one: that is asked once, here, so a name the person takes away stays away.
    static func measure(_ row: inout SQLRow, _ file: URL, _ measure: MediaMeasure?) async {
        let header = await measure?(file)
        row["width"] = .int(Int64(header?.width ?? 0))
        row["height"] = .int(Int64(header?.height ?? 0))
        if (row["author"] ?? .null) == .null { row["author"] = .of(clean(header?.author)) }
    }

    /// The on-disk extension: short and plain, or none.
    static func diskExtension(_ ext: String) -> String {
        ext.utf8.count <= 16
            && ext.unicodeScalars.allSatisfy({
                $0.isASCII && CharacterSet.alphanumerics.contains($0)
            }) ? ext : ""
    }

    static func sha256(_ data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }

    // MARK: Details

    /// Applies a details patch. Throws `staleRevision` when `expectedRev` no longer matches and
    /// `notFound` for a missing item. Returns nil when the patch changed nothing.
    public func updateItemDetails(
        _ id: ItemID, _ patch: ItemDetailsPatch, expectedRev: Int64? = nil,
        context: MutationContext? = nil
    ) async throws -> ActivityID? {
        var values = SQLRow()
        func text(_ edit: Edit<String?>, _ column: String) {
            if case .set(let value) = edit { values[column] = .of(Self.clean(value)) }
        }
        text(patch.title, "title")
        text(patch.note, "note")
        text(patch.sourceURL, "source_url")
        text(patch.sourceTitle, "source_title")
        text(patch.author, "author")
        if case .set(let date) = patch.capturedAt { values["captured_at"] = .of(date?.millis) }
        let set = values
        let activity = try await recordedWrite("items.update", context) { tx in
            tx.summary = ActivitySentence.editedItem
            let key: SQLRow = ["id": .text(id.rawValue)]
            guard let row = try tx.fetchRow("items", key: key) else {
                throw StoreError.notFound(id.rawValue)
            }
            if let expectedRev, case .int(let rev) = row["rev"] ?? .null, rev != expectedRev {
                throw StoreError.staleRevision(rev)
            }
            var changed = set.filter { (row[$0.key] ?? .null) != $0.value }
            if patch.removesPicture, Self.carriesPicture(row) {
                if changed.isEmpty { tx.summary = ActivitySentence.removedPicture }
                changed.merge(Self.noPicture) { _, none in none }
            }
            guard !changed.isEmpty else { return }
            var update = changed
            update["updated_at"] = .int(tx.now)
            try tx.update("items", key: key, set: update)
        }.1
        if activity != nil, patch.removesPicture { await removeWhatLeft() }
        return activity
    }

    // MARK: State

    /// Trashes or hides items (`on`), or restores or unhides them. Each id is reported as
    /// changed, unchanged (already so) or missing; duplicates count once.
    public func setItemState(
        _ flag: ItemStateFlag, _ on: Bool, ids: [ItemID], context: MutationContext? = nil
    ) async throws -> ItemStateChange {
        let kind =
            switch (flag, on) {
            case (.trashed, true): "items.trash"
            case (.trashed, false): "items.restore"
            case (.hidden, true): "items.hide"
            case (.hidden, false): "items.unhide"
            }
        var seen = Set<ItemID>()
        let unique = ids.filter { seen.insert($0).inserted }
        let summarize: @Sendable (ItemStateChange) -> String? = { change in
            ActivitySentence.itemState(kind, change.changed.count)
        }
        let context = context ?? MutationContext(client: appClientID)
        let (result, activity) = try await recordedWrite(
            kind, context,
            summary: summarize
        ) { tx -> ItemStateChange in
            var change = ItemStateChange(changed: [], unchanged: [], missing: [], activity: nil)
            for id in unique {
                let key: SQLRow = ["id": .text(id.rawValue)]
                guard let row = try tx.fetchRow("items", key: key) else {
                    change.missing.append(id)
                    continue
                }
                let isSet = (row[flag.column] ?? .null) != .null
                guard isSet != on else {
                    change.unchanged.append(id)
                    continue
                }
                try tx.update(
                    "items", key: key, set: Self.stateColumns(flag.column, on, tx, context))
                change.changed.append(id)
            }
            return change
        }
        var change = result
        change.activity = activity
        return change
    }

    // MARK: Reads

    /// Item, collection and tag counts. Each is counted in the index that lists just those items: a
    /// window asks for them after every change, and an item's own row is large. What hidden
    /// collections take out of sight is in none of them, but for a person who counts the hidden items
    /// and those in the Trash.
    public func counts(for seer: Seer = .person) async throws -> LibraryCounts {
        try await pool.read { db in
            let row = try Row.fetchOne(
                db,
                sql: """
                    SELECT
                        (SELECT COUNT(*) FROM items
                         WHERE trashed_at IS NULL AND hidden_at IS NULL) AS library,
                        (SELECT COUNT(*) FROM items
                         WHERE hidden_at IS NOT NULL AND trashed_at IS NULL) AS hidden,
                        (SELECT COUNT(*) FROM items WHERE trashed_at IS NOT NULL) AS trashed,
                        (SELECT COUNT(*) FROM collections) AS collections,
                        (SELECT COUNT(*) FROM tags) AS tags
                    """)
            var counts = LibraryCounts(
                library: row?["library"] ?? 0, hidden: row?["hidden"] ?? 0,
                trashed: row?["trashed"] ?? 0, collections: row?["collections"] ?? 0,
                tags: row?["tags"] ?? 0)
            if seer == .agent {
                let empty = "SELECT COUNT(*) FROM (\(OutOfSight.emptyTags))"
                counts.tags -= try Int.fetchOne(db, sql: empty) ?? 0
            }
            guard try OutOfSight.isAny(db),
                let out = try Row.fetchOne(
                    db,
                    sql: """
                        SELECT coalesce(SUM(trashed_at IS NULL AND hidden_at IS NULL), 0) AS library,
                            coalesce(SUM(trashed_at IS NULL AND hidden_at IS NOT NULL), 0) AS hidden,
                            coalesce(SUM(trashed_at IS NOT NULL), 0) AS trashed,
                            (SELECT COUNT(*) FROM (\(OutOfSight.collections))) AS collections,
                            (SELECT COUNT(*) FROM (\(OutOfSight.tags))) AS tags
                        FROM items WHERE id IN (\(OutOfSight.items))
                        """)
            else { return counts }
            counts.library -= out["library"]
            counts.collections -= out["collections"]
            counts.tags -= out["tags"]
            if seer == .agent {
                counts.hidden -= out["hidden"]
                counts.trashed -= out["trashed"]
            }
            return counts
        }
    }

    /// What was committed after feed position `seq`, oldest first, each activity (at most `limit`)
    /// with what it changed and the feed position right after it; system writes have no feed
    /// rows and never appear. For `changes` events in commit order: a deletion that others wrote in
    /// between is there once for each stretch it wrote without them.
    public func feedActivities(after seq: Int64, limit: Int = 100) async throws -> (
        epoch: String, activities: [FeedActivity]
    ) {
        try await pool.read { db in
            let epoch = try Self.feedEpoch(db)
            var activities: [FeedActivity] = []
            var changes = FeedChanges()
            func end(at last: Int64) {
                guard !activities.isEmpty else { return }
                activities[activities.count - 1].tables = changes.tables
                activities[activities.count - 1].itemIDs = changes.itemIDs
                activities[activities.count - 1].cursor = FeedCursor(epoch: epoch, seq: last)
                changes = FeedChanges()
            }
            var last = seq
            let rows = try Row.fetchCursor(db, sql: Self.feedTailSQL, arguments: [seq])
            while let row = try rows.next() {
                let id = ActivityID(unchecked: row["activity_id"])
                if activities.last?.activity != id {
                    end(at: last)
                    if activities.count == max(1, limit) { return (epoch, activities) }
                    activities.append(
                        FeedActivity(
                            activity: id, client: ClientID(unchecked: row["client_id"]),
                            tables: [], itemIDs: [], cursor: FeedCursor(epoch: epoch, seq: seq)))
                }
                try changes.add(db, table: row["entity"], key: row["entity_id"])
                last = row["seq"]
            }
            end(at: last)
            return (epoch, activities)
        }
    }

    static let feedTailSQL = """
        SELECT seq, activity_id, client_id, entity, entity_id FROM changes WHERE seq > ?
        ORDER BY seq
        """

    /// The tables and items that some of the feed's entries name, each once.
    private struct FeedChanges {
        var tables = Set<String>()
        var itemIDs: [ItemID] = []
        private var seen = Set<String>()

        mutating func add(_ db: Database, table: String, key: String) throws {
            tables.insert(table)
            for part in key.split(separator: "/") where part.hasPrefix("itm_") {
                add(String(part))
            }
            if table == "external_refs", let target = try LibraryStore.externalRefItem(db, key) {
                add(target)
            }
        }

        private mutating func add(_ item: String) {
            if seen.insert(item).inserted { itemIDs.append(ItemID(unchecked: item)) }
        }
    }

    /// What the given activities changed: tables, items touched and the feed position right
    /// after the last of them.
    public func changes(of activities: [ActivityID]) async throws -> ActivityChanges {
        try await pool.read { db in try Self.changes(db, of: activities) }
    }

    /// The item an external reference points at, from its feed key `system/externalId`
    /// (either part may hold a slash), by primary key rather than a scan of every reference.
    static func externalRefItem(_ db: Database, _ key: String) throws -> String? {
        var index = key.startIndex
        while let slash = key[index...].firstIndex(of: "/") {
            let system = String(key[..<slash])
            let external = String(key[key.index(after: slash)...])
            if let target = try String.fetchOne(
                db,
                sql: """
                    SELECT entity_id FROM external_refs
                    WHERE system = ? AND external_id = ? AND entity = 'items'
                    """, arguments: [system, external])
            {
                return target
            }
            index = key.index(after: slash)
        }
        return nil
    }

    static func changes(_ db: Database, of activities: [ActivityID]) throws -> ActivityChanges {
        var changes = FeedChanges()
        var last: Int64 = 0
        for activity in activities {
            for row in try Row.fetchAll(
                db,
                sql: """
                    SELECT seq, entity, entity_id FROM changes WHERE activity_id = ?
                    ORDER BY seq
                    """,
                arguments: [activity.rawValue])
            {
                last = max(last, row["seq"])
                try changes.add(db, table: row["entity"], key: row["entity_id"])
            }
        }
        // The position right after these activities, not the end of the feed: a client that
        // resumes from it must not skip what other clients committed later.
        let cursor = FeedCursor(epoch: try Self.feedEpoch(db), seq: last)
        return ActivityChanges(
            tables: changes.tables, itemIDs: changes.itemIDs, cursor: cursor)
    }
}
