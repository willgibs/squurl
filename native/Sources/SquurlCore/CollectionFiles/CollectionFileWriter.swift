import Darwin
import Foundation
import SquurlIngest
import SquurlModels
import SquurlStore
import Synchronization

/// Saves a collection as one file (packages/api README, "A collection as one file"). What goes along is
/// worked out first, item by item, so that the panel can say it before the file is made and the file
/// holds just that.
struct CollectionFileWriter: Sendable {
    let store: LibraryStore
    let collection: SentCollection

    /// The free bytes at a place; tests answer for it.
    var freeBytes: @Sendable (URL) -> Int64 = { folder in
        // What macOS would clear away for a file counts, on a disk where it knows of that; for others it can
        // say 0.
        var plain = folder
        plain.removeAllCachedResourceValues()
        let values = try? plain.resourceValues(forKeys: [.volumeAvailableCapacityKey])
        return max(FolderMoves.free(plain), Int64(values?.volumeAvailableCapacity ?? 0))
    }

    /// Nil when there is no such collection.
    init?(_ id: CollectionID, in store: LibraryStore, for seer: Seer = .person) async throws {
        guard let collection = try await store.sentCollection(id, for: seer) else { return nil }
        self.store = store
        self.collection = collection
    }

    /// An item that goes along, and the original behind it.
    struct Going: Sendable {
        var item: SentCollection.Item
        var file: File?

        struct File: Sendable {
            var url: URL
            /// The ending its bytes bear out.
            var ext: String
            var size: Int64
            /// It says where it was taken.
            var saysPlace: Bool
            /// It may say so in a way that Squurl does not read.
            var isUnread = false
        }
    }

    struct Gathered: Sendable {
        var items: [Going] = []
        var leftOut = API.CollectionFileLeftOut(hidden: 0, missing: 0, otherKinds: 0, places: 0)
    }

    // MARK: What goes along

    /// All but what stays out whatever is asked for.
    func gather() async -> Gathered {
        var gathered = Gathered()
        let shown = collection.items.filter { !$0.isHidden }
        gathered.leftOut.hidden = collection.items.count - shown.count + collection.unseen
        guard shown.count <= API.Limits.collectionFileItemsMax else {
            // More than a file takes: that is all there is to say, and nobody is to wait for it.
            gathered.items = shown.map { Going(item: $0) }
            return gathered
        }
        for (item, look) in zip(shown, await Self.look(at: shown)) {
            switch look {
            case .file(let file): gathered.items.append(Going(item: item, file: file))
            case .none: gathered.items.append(Going(item: item))
            case .missing: gathered.leftOut.missing += 1
            case .otherKind: gathered.leftOut.otherKinds += 1
            }
        }
        return gathered
    }

    private enum Look: Sendable {
        /// It has no file: a note, or a link without a picture.
        case none
        case file(Going.File)
        case missing, otherKind
    }

    /// Several at once, in their order.
    private static func look(at items: [SentCollection.Item]) async -> [Look] {
        await withTaskGroup(of: (Int, Look).self) { group in
            var looks = items.map { _ in Look.none }
            for (at, item) in items.enumerated() {
                if at >= 4, let (done, look) = await group.next() { looks[done] = look }
                group.addTask { (at, await look(at: item)) }
            }
            for await (done, look) in group { looks[done] = look }
            return looks
        }
    }

    private static func look(at item: SentCollection.Item) async -> Look {
        let isLink = item.url != nil
        if item.kind == .note { return .none }
        guard let url = item.file, let size = sizeOfOriginal(at: url) else {
            // A link is there without its picture as well.
            return isLink ? .none : .missing
        }
        let named = url.pathExtension.lowercased()
        guard let look = SentOriginal.look(at: url, named: named), await SentOriginal.isShown(url)
        else { return isLink ? .none : .otherKind }
        let mayTell = look.kind == .picture || look.kind == .movie
        let place = mayTell ? await TakenPlace.look(in: url) : .notSaid
        return .file(
            Going.File(
                url: url, ext: look.ending, size: size, saysPlace: place == .said,
                isUnread: place == .unread))
    }

    /// Of a regular file that is here and can be read; one that is only in iCloud stays there.
    private static func sizeOfOriginal(at url: URL) -> Int64? {
        withoutDownloading {
            let file = open(url.path, O_RDONLY | O_NOFOLLOW | O_CLOEXEC | O_NONBLOCK)
            guard file >= 0 else { return nil }
            defer { close(file) }
            var info = stat()
            guard fstat(file, &info) == 0, info.st_mode & S_IFMT == S_IFREG,
                info.st_flags & UInt32(SF_DATALESS) == 0
            else { return nil }
            return Int64(info.st_size)
        }
    }

    func facts() async -> API.CollectionsFileFactsResult {
        let gathered = await gather()
        var leftOut = gathered.leftOut
        let staying = gathered.items.filter { going in
            going.file.map { $0.saysPlace && !TakenPlace.canBeRemoved(from: $0.ext) } ?? false
        }
        leftOut.places = staying.count { $0.item.url == nil }
        let going = gathered.items.count - leftOut.places
        return API.CollectionsFileFactsResult(
            items: going,
            // And some bytes for what is said of each.
            byteSize: Int(
                gathered.items.reduce(0) { $0 + ($1.file?.size ?? $1.item.byteSize ?? 0) + 500 }),
            notes: gathered.items.count { Self.ownNote($0.item) != nil },
            details: gathered.items.count { !$0.item.details.isEmpty },
            descriptions: gathered.items.count { $0.file != nil && $0.item.description != nil },
            places: gathered.items.count { $0.file?.saysPlace == true }, leftOut: leftOut)
    }

    /// What was written about an item. The words of a note are the note.
    private static func ownNote(_ item: SentCollection.Item) -> String? {
        item.kind == .note ? nil : item.note
    }

    // MARK: Writing

    struct Choice: Sendable {
        var notes = false
        var details = false
        var descriptions = false
        var places = false
        var replace = false
    }

    static func refused(_ reason: String, _ message: String) -> CoreError {
        CoreError(.invalid, message, details: ["reason": .string(reason)])
    }

    static func conflict(_ reason: String, _ message: String) -> CoreError {
        CoreError(.conflict, message, details: ["reason": .string(reason)])
    }

    func save(to path: String, _ choice: Choice) async throws -> API.CollectionsSaveFileResult {
        let place = try place(path, choice)
        let folder = place.deletingLastPathComponent()
        guard !collection.items.isEmpty else { throw Self.nothing }
        var gathered = await gather()
        guard gathered.items.count <= API.Limits.collectionFileItemsMax,
            collection.inside.count <= SavedCollection.maxInside
        else {
            throw Self.refused("too_many_items", "it holds more items than one file takes")
        }
        let limit = Int64(API.Limits.collectionFileBytesMax)
        let bytes = gathered.items.reduce(Int64(0)) { $0 + ($1.file?.size ?? 0) }
        guard bytes < limit else {
            throw Self.refused("too_large", "it is larger than one file can be")
        }
        // Those that lose their place are copied before they are written.
        let copied = gathered.items.reduce(Int64(0)) {
            $0 + ($1.file.map { $0.saysPlace && !choice.places ? $0.size : 0 } ?? 0)
        }
        guard freeBytes(folder) > bytes + copied + 50_000_000 else { throw Self.noRoom }

        // On the disk the file goes to, where nobody looks, and which macOS clears.
        let work: URL
        do {
            work = try FileManager.default.url(
                for: .itemReplacementDirectory, in: .userDomainMask, appropriateFor: folder,
                create: true)
        } catch { throw Self.notWritable }
        defer { try? FileManager.default.removeItem(at: work) }
        if !choice.places { await removePlaces(&gathered, work) }
        try Task.checkCancellation()
        guard !gathered.items.isEmpty else { throw Self.nothing }

        let whole = work.appending(path: "whole.squurl")
        let size: Int64
        // A caller that goes away while gigabytes are written does not need them.
        let isGone = Mutex(false)
        do {
            let items = gathered.items
            size = try await withTaskCancellationHandler {
                try await Self.offPool {
                    try write(items, choice, to: whole, limit: limit) {
                        isGone.withLock { $0 }
                    }
                }
            } onCancel: {
                isGone.withLock { $0 = true }
            }
        } catch StoredZipWriter.Failure.tooLarge {
            throw Self.refused("too_large", "it is larger than one file can be")
        } catch let error as POSIXError where [.ENOSPC, .EDQUOT].contains(error.code) {
            throw Self.noRoom
        }
        try Self.put(whole, at: place.path(percentEncoded: false), replace: choice.replace)
        return API.CollectionsSaveFileResult(
            path: path, items: gathered.items.count, byteSize: Int(size), leftOut: gathered.leftOut,
            unchecked: choice.places ? 0 : gathered.items.count { $0.file?.isUnread == true })
    }

    private static let nothing = refused("nothing_to_save", "there is nothing in it to save")
    private static let noRoom = conflict("no_room", "the disk has not enough room for the file")
    private static let notWritable = refused(
        "not_writable", "the folder is not there, or cannot be written to")

    /// Where the file goes, its folder resolved, once the path is one it may have.
    private func place(_ path: String, _ choice: Choice) throws -> URL {
        let name = (path as NSString).lastPathComponent
        guard path.hasSuffix(".squurl"), name != ".squurl",
            name.utf8.count <= OutgoingName.maxBytes, !path.utf8.contains(0)
        else {
            throw CoreError.invalid(
                "collections.saveFile: invalid request",
                issues: [
                    API.ValidationIssue(
                        path: "$.params.path", message: "the file’s name ends in .squurl")
                ])
        }
        guard let folder = LibraryStore.realPath((path as NSString).deletingLastPathComponent),
            access(folder, W_OK) == 0
        else { throw Self.notWritable }
        let library = LibraryStore.realPath(store.package.root.path) ?? store.package.root.path
        guard !LibraryStore.path(folder, isInside: library) else {
            throw Self.refused("inside_library", "choose a folder outside the library")
        }
        var info = stat()
        if lstat(path, &info) == 0, !choice.replace || info.st_mode & S_IFMT != S_IFREG {
            throw Self.conflict("exists", "something of this name is there")
        }
        return URL(filePath: folder, directoryHint: .isDirectory)
            .appending(path: name, directoryHint: .notDirectory)
    }

    /// Moves the whole file to its place, in one step: nobody ever sees a part of it.
    private static func put(_ file: URL, at path: String, replace: Bool) throws {
        let flags = replace ? 0 : UInt32(RENAME_EXCL)
        guard renamex_np(file.path, path, flags) != 0 else { return }
        switch errno {
        case EEXIST, EISDIR, ENOTDIR:
            throw conflict("exists", "something of this name is there")
        case ENOTSUP, EINVAL:
            // A disk that knows no such step, as some shared ones do.
            if !replace, access(path, F_OK) == 0 {
                throw conflict("exists", "something of this name is there")
            }
            guard rename(file.path, path) == 0 else { throw notWritable }
        default: throw notWritable
        }
    }

    /// Puts a copy in the place of each original that says where it was taken. What cannot be copied so
    /// stays out, a link's picture alone.
    private func removePlaces(_ gathered: inout Gathered, _ work: URL) async {
        var kept: [Going] = []
        for (at, going) in gathered.items.enumerated() {
            if Task.isCancelled { return }
            guard var file = going.file, file.saysPlace else {
                kept.append(going)
                continue
            }
            var going = going
            let copy = work.appending(path: "\(at).\(file.ext)")
            if TakenPlace.canBeRemoved(from: file.ext),
                await TakenPlace.remove(from: file.url, to: copy),
                let size = Self.sizeOfOriginal(at: copy)
            {
                (file.url, file.size, file.saysPlace) = (copy, size, false)
                going.file = file
                kept.append(going)
            } else if going.item.url != nil {
                going.file = nil
                kept.append(going)
            } else {
                gathered.leftOut.places += 1
            }
        }
        gathered.items = kept
    }

    /// Writes all of it. Answers how large the file is.
    private func write(
        _ items: [Going], _ choice: Choice, to url: URL, limit: Int64, isGone: () -> Bool
    ) throws -> Int64 {
        let file = open(url.path, O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC, 0o644)
        guard file >= 0 else { throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO) }
        defer { close(file) }
        let names = entryNames(items)
        var container = StoredZipWriter(file, limit: limit)
        let record = try record(items, names, choice).written()
        guard record.count <= SavedCollection.maxBytes else {
            throw StoredZipWriter.Failure.tooLarge
        }
        try container.add(SavedCollection.entry, record)
        for (going, name) in zip(items, names) {
            guard let original = going.file, let name else { continue }
            let source = open(original.url.path, O_RDONLY | O_NOFOLLOW | O_CLOEXEC | O_NONBLOCK)
            guard source >= 0 else { throw Self.changed }
            defer { close(source) }
            var info = stat()
            // It was looked at as it was then.
            guard fstat(source, &info) == 0, Int64(info.st_size) == original.size else {
                throw Self.changed
            }
            do {
                try container.add(name, size: original.size) { write in
                    try withoutDownloading {
                        try Self.read(source, original.size) {
                            if isGone() { throw CancellationError() }
                            try write($0)
                        }
                    }
                }
            } catch let error as CocoaError where error.code == .fileReadUnknown {
                throw Self.changed
            }
        }
        return try container.end()
    }

    private static let changed = CoreError(
        .invalid, "a file in the library changed while it was read; try again")

    private static func read(
        _ file: Int32, _ size: Int64, _ body: (UnsafeRawBufferPointer) throws -> Void
    ) throws {
        let buffer = UnsafeMutableRawBufferPointer.allocate(byteCount: 1 << 20, alignment: 16)
        defer { buffer.deallocate() }
        var done: Int64 = 0
        while done < size {
            let count = pread(
                file, buffer.baseAddress!, Int(min(Int64(buffer.count), size - done)), done)
            if count < 0, errno == EINTR { continue }
            guard count > 0 else { throw CocoaError(.fileReadUnknown) }
            try body(UnsafeRawBufferPointer(rebasing: buffer[..<count]))
            done += Int64(count)
        }
    }

    /// Off the cooperative pool: it can take as long as a slow disk does.
    private static func offPool<T: Sendable>(_ body: @escaping @Sendable () throws -> T)
        async throws
        -> T
    {
        try await withCheckedThrowingContinuation { done in
            DispatchQueue.global(qos: .userInitiated).async {
                done.resume(with: Result { try body() })
            }
        }
    }
}

// MARK: - What the file says

extension CollectionFileWriter {
    /// The name of each item's entry, for whoever opens the file as a ZIP: "Smart ring/001 Movement.jpg".
    /// The number keeps the order, and every name from being given twice.
    private func entryNames(_ items: [Going]) -> [String?] {
        let title = OutgoingName.title(collection.collection.name)
        let folder = title.flatMap { Self.part($0, atMost: 120) } ?? "Collection"
        let digits = max(3, String(items.count).count)
        return items.enumerated().map { at, going in
            guard let file = going.file else { return nil }
            let item = going.item
            let own = item.fileName.map { ($0 as NSString).deletingPathExtension }
            let host = item.url.flatMap { URLComponents(string: $0)?.host }
            let name = [OutgoingName.title(item.title), own, host].lazy.compactMap { $0 }
                .compactMap { Self.part($0, atMost: 180) }.first
            let number = String(repeating: "0", count: digits - String(at + 1).count) + "\(at + 1)"
            return "\(folder)/\(number)\(name.map { " " + $0 } ?? "").\(file.ext)"
        }
    }

    /// `text` as one part of a name that every system takes; nil when nothing of it can be.
    private static func part(_ text: String, atMost bytes: Int) -> String? {
        guard var name = OutgoingName.clean(text) else { return nil }
        // Windows takes none of these, nor a dot or a space at the end.
        name.removeAll { "\\*?\"<>|".contains($0) }
        name = OutgoingName.cut(name, to: bytes)
        while let last = name.last, last == "." || last.isWhitespace { name.removeLast() }
        return name.isEmpty ? nil : name
    }

    private func record(_ items: [Going], _ names: [String?], _ choice: Choice) -> SavedCollection {
        let order = Dictionary(
            uniqueKeysWithValues: items.enumerated().map { ($1.item.id, $0) })
        func described(_ one: SentCollection.Collection) -> SavedCollection.Collection {
            SavedCollection.Collection(
                name: one.name, color: one.color, cover: one.cover.flatMap { order[$0] })
        }
        var record = SavedCollection(collection: described(collection.collection))
        // One of which nothing goes along is not named either: what it is called may be why.
        let filled = Set(items.flatMap(\.item.places)).subtracting([0]).sorted()
        record.inside = filled.map { described(collection.inside[$0 - 1]) }
        let numbers = Dictionary(
            uniqueKeysWithValues: ([0] + filled).enumerated().map { ($1, $0) })
        record.items = zip(items, names).map { going, entry in
            let item = going.item
            let content: SavedCollection.Item.Content =
                if item.kind == .note {
                    .note(item.note ?? "")
                } else if let url = item.url {
                    .link(SentAddress.link(url) ?? url, picture: entry)
                } else {
                    .file(entry ?? "")
                }
            var kept = SavedCollection.Item(content: content)
            kept.title = item.title
            kept.author = item.author
            // A link that was saved by itself has its own address there.
            kept.source = item.sourceURL.flatMap { $0 == item.url ? nil : SentAddress.source($0) }
            // What a page is called says as much as its address: where that stays here, so does this.
            if item.sourceURL == nil || item.sourceURL == item.url || kept.source != nil {
                kept.sourceTitle = item.sourceTitle
            }
            // One that has a title is not known by its file's name, which can say what the title does not.
            if case .file = content, OutgoingName.title(item.title) == nil {
                kept.fileName = item.fileName
            }
            if going.file != nil { kept.ground = item.ground }
            kept.tags = Array(item.tags.prefix(SavedCollection.maxTags))
            kept.places = item.places.compactMap { numbers[$0] }
            if choice.notes { kept.note = Self.ownNote(item) }
            if choice.details, going.file != nil {
                kept.details = item.details.map {
                    SavedCollection.Detail(place: API.DetailPlace($0.place), words: $0.words)
                }
            }
            if choice.descriptions, going.file != nil { kept.description = item.description }
            return kept
        }
        return record
    }
}
