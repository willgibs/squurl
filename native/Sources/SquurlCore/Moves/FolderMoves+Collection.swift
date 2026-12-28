import Foundation
import GRDB
import SquurlIngest
import SquurlModels
import SquurlStore

/// A collection saved as one file is opened and added as a move (packages/api README, "A collection as
/// one file"). Its originals are taken out first and wait in the library's `tmp`, for this user alone and
/// for no backup, until the move is put away. Of what comes into the library nothing is read from the
/// file again.
extension FolderMoves {
    static let openedFolder = "opened"

    /// Where the collection in the file is to go.
    enum CollectionTarget: Sendable, Equatable {
        /// Nobody has said: a new one, if no other has its name.
        case asked
        case into(CollectionID)
        case asNew
    }

    /// What `start` found out about the library before it starts.
    struct CollectionPlace {
        var into: CollectionID?
        var sent: MoveNote.Sent
        var sameName: [API.MoveSameName]
    }

    static func wrongTarget(_ name: String, _ message: String) -> CoreError {
        CoreError.invalid(
            "moves.start: invalid request",
            issues: [API.ValidationIssue(path: "$.params.\(name)", message: message)])
    }

    /// Off the cooperative pool: it waits for a disk.
    static func offPool<T: Sendable>(_ body: @escaping @Sendable () -> T) async -> T {
        await withCheckedContinuation { done in
            DispatchQueue.global(qos: .userInitiated).async { done.resume(returning: body()) }
        }
    }

    private static func read(_ path: String) async throws -> CollectionFileReader {
        try await offPool { () -> Result<CollectionFileReader, CoreError> in
            do throws(CoreError) { return .success(try CollectionFileReader(path)) } catch {
                return .failure(error)
            }
        }.get()
    }

    /// Without a link on the way to it: what is brought in is not read through one.
    func folder(_ id: API.MoveID) -> URL {
        let root = store.package.root.path
        return URL(filePath: LibraryStore.realPath(root) ?? root, directoryHint: .isDirectory)
            .appending(
                path: "tmp/\(Self.openedFolder)/\(id.rawValue)", directoryHint: .isDirectory)
    }

    /// Takes away what came out of a file, and the library that was made to look around in it.
    func removeOpened(_ id: API.MoveID) {
        let package = store.package
        let made = looks.removeValue(forKey: id)
        Task.detached(priority: .utility) {
            try? await made?.value.close()
            package.removeTemporary("\(Self.openedFolder)/\(id.rawValue)")
        }
    }

    // MARK: Looking

    /// Opens a file: what is wrong with it is said at once, and what it holds comes out after the answer.
    func open(_ paths: [String], into: CollectionID?) async throws -> API.Move {
        guard paths.count == 1, let path = paths.first else {
            throw CollectionFileReader.refused("one_file", "open a collection file by itself")
        }
        if into != nil {
            throw CoreError.invalid(
                "moves.look: invalid request",
                issues: [
                    API.ValidationIssue(
                        path: "$.params.into",
                        message: "a collection file is asked about by moves.start")
                ])
        }
        let file = try await Self.read(path)
        guard file.bytes + Self.spareBytes / 10 <= free else {
            throw Self.refused("no_room", "the disk has not enough room to open the file")
        }
        for other in kept where [.looking, .ready, .ended].contains(other.move.state) {
            putAway(other.move.id)
        }
        let move = API.Move(
            id: .generate(), state: .looking, from: .collection,
            names: [file.record.collection.name], given: 1,
            found: API.MoveFound(images: 0, videos: 0, pdfs: 0, folders: 0, bytes: 0),
            leftOut: API.MoveLeftOut(
                other: 0, cloud: 0, cloudFolders: 0, links: 0, packages: 0, unreadable: 0),
            collection: API.MoveCollection(items: file.record.items.count),
            progress: API.MoveProgress(total: 0, done: 0, added: 0, there: 0, failed: 0),
            batchId: .generate())
        let one = Kept(move: move, paths: [file.path])
        kept.insert(one, at: 0)
        let previous = looking
        looking = Task(priority: .userInitiated) {
            // One that was put away meanwhile first leaves the disk to this one.
            await previous?.value
            await self.take(move.id, file, one.stop)
        }
        return move
    }

    private func take(_ id: API.MoveID, _ file: CollectionFileReader, _ stop: Stop) async {
        let contents = await takeOut(id, file, stop) { [weak self] contents in
            let (found, leftOut) = (contents.found, contents.leftOut)
            Task { await self?.cameOut(id, found, leftOut) }
        }
        guard let at = index(id), stop.why == nil else { return removeOpened(id) }
        // Without one the disk is full, or cannot be written to.
        kept[at].opened = contents
        if let contents {
            kept[at].move.found = contents.found
            kept[at].move.leftOut = contents.leftOut
            kept[at].move.collection?.items = contents.record.items.count
            kept[at].move.progress.total = contents.record.items.count
        } else {
            removeOpened(id)
        }
        kept[at].move.state = .ready
        look(at: at)
        await compare()
        tell(id)
    }

    /// Nil when it was stopped, or could not be written.
    private func takeOut(
        _ id: API.MoveID, _ file: CollectionFileReader, _ stop: Stop,
        told: @escaping @Sendable (CollectionFileReader.Contents) -> Void
    ) async -> CollectionFileReader.Contents? {
        let folder = folder(id)
        do {
            try BoardPictureFiles.makePrivate(folder.deletingLastPathComponent())
            try FileManager.default.createDirectory(
                at: folder, withIntermediateDirectories: false,
                attributes: [.posixPermissions: 0o700])
            return try await file.takeOut(to: folder, isStopped: { stop.why != nil }, told: told)
        } catch {
            return nil
        }
    }

    private func cameOut(_ id: API.MoveID, _ found: API.MoveFound, _ leftOut: API.MoveLeftOut) {
        guard let at = index(id), kept[at].move.state == .looking else { return }
        kept[at].move.found = found
        kept[at].move.leftOut = leftOut
        tell(id)
    }

    /// Whether a file whose originals are out can be added, as the disk is now.
    func lookAtOpened(at: Int) {
        let opened = kept[at].opened
        let room = room(
            for: opened?.record.items.count ?? 0, opened.map { Int64($0.found.bytes) } ?? 0,
            isHere: true)
        kept[at].move.room = room
        kept[at].move.blocked =
            opened == nil || room.needed > room.free
            ? .noRoom : opened?.record.items.isEmpty == true ? .nothingFound : nil
    }

    /// Says anew what the library has of the file that waits.
    func compare() async {
        guard
            let one = kept.first(where: { $0.move.state == .ready && $0.opened != nil }),
            let contents = one.opened,
            let there = try? await store.held(
                contents.keys, named: contents.record.collection.name),
            let at = index(one.move.id), kept[at].move.state == .ready
        else { return }
        kept[at].move.collection?.already = there.held
        kept[at].move.collection?.sameName = there.sameName
    }

    // MARK: Adding

    /// Where the file's collection goes, as the library is now; nil for folders, and for a file that goes
    /// on, which knows.
    func place(of id: API.MoveID, _ target: CollectionTarget) async throws -> CollectionPlace? {
        guard let at = index(id) else { throw CoreError.notFound("move", id.rawValue) }
        guard kept[at].move.from == .collection else {
            switch target {
            case .asked: return nil
            case .into: throw Self.wrongTarget("into", "only for a collection file")
            case .asNew: throw Self.wrongTarget("asNew", "only for a collection file")
            }
        }
        guard kept[at].move.state == .ready, let contents = kept[at].opened else { return nil }
        if case .into(let into) = target,
            try await !store.collections().contains(where: { $0.id == into })
        {
            throw CoreError.notFound("collection", into.rawValue)
        }
        await compare()
        var into: CollectionID?
        if case .into(let id) = target { into = id }
        let name = contents.record.collection.name
        return CollectionPlace(
            into: into,
            sent: MoveNote.Sent(
                digest: contents.digest, name: try await store.freeCollectionName(name)),
            sameName: index(id).flatMap { kept[$0].move.collection?.sameName } ?? [])
    }

    /// Throws the question of the name, when nobody has answered it.
    func ask(at: Int, _ place: CollectionPlace, _ target: CollectionTarget) throws {
        guard target == .asked, !place.sameName.isEmpty else { return }
        throw CoreError(
            .conflict, "there is a collection of this name; say whether to join it",
            details: [
                "reason": .string("name_taken"),
                "sameName": .array(
                    place.sameName.map {
                        .object([
                            "id": .string($0.id.rawValue), "items": .number(Double($0.items)),
                            "shared": .number(Double($0.shared)),
                        ])
                    }),
            ])
    }

    /// Adds what came out of the file, a group at a time.
    func add(_ id: API.MoveID) async {
        guard let at = index(id), let core = core.withLock({ $0?.core }) else { return }
        let stop = kept[at].stop
        if kept[at].opened == nil, let end = await openAgain(id, stop) {
            return await self.end(id, end)
        }
        guard let at = index(id), let contents = kept[at].opened, var note = kept[at].note else {
            return
        }
        // From here on an end of Squurl leaves the move cut short.
        if let move = Self.encoded(kept[at].move) { note.move = move }
        do { try await store.keep(note) } catch { return await end(id, .failed) }
        let items = contents.record.items
        let isNested = await isNested(note.into)
        let before = kept[at].before
        var progress = API.MoveProgress(
            total: items.count, done: 0, added: 0, there: 0, restored: 0, failed: 0)
        var own = Set<ItemID>()
        var (next, rank) = (0, 0)
        while next < items.count {
            if stop.why != nil { return await end(id, .stopped) }
            let group = Self.group(contents, from: next)
            let bytes = group.reduce(Int64(0)) { $0 + (contents.originals[$1]?.size ?? 0) }
            guard Self.isEnough(room(for: group.count, bytes, isHere: true)) else {
                return await end(id, .noRoom)
            }
            var files: [MovedFile] = []
            for at in group {
                files.append(
                    await Self.file(at, of: contents, note, isNested: isNested, core.ingest))
            }
            guard let now = index(id) else { return }
            let (so, seen, move) = (progress, own, kept[now].move)
            let (isLast, total) = (group.upperBound == items.count, files.count)
            let continued = before != nil
            do {
                let result = try await store.bringIn(
                    files, of: note, measure: core.ingest.measureAhead(makers: false),
                    isStopped: { stop.why != nil },
                    noted: { note, outcomes in
                        var (move, note, seen) = (move, note, seen)
                        move.progress = Self.said(
                            Self.add(outcomes, refused: 0, to: so, continued, &seen), before)
                        move.collection?.id = note.sent?.made[0]
                        if isLast, outcomes.count == total { return Self.last(note, move, .done) }
                        note.move = Self.encoded(move) ?? ""
                        return note
                    })
                note = result.note
                name(id, contents, group, result.outcomes, continued, own)
                let isFull = result.outcomes.contains(.noRoom)
                progress = Self.add(
                    result.outcomes.filter { $0 != .noRoom }, refused: 0, to: progress, continued,
                    &own)
                if let at = index(id) {
                    kept[at].note = note
                    kept[at].move.collection?.id = note.sent?.made[0]
                }
                said(id, progress, before)
                await made(result.outcomes, rank, after: so.added, core)
                await core.putBack(result.putBacks)
                if isFull { return await end(id, .noRoom) }
                if result.outcomes.count < files.count { return await end(id, .stopped) }
            } catch {
                core.log("adding a collection file failed: \(Self.words(error))")
                let isFull = (error as? DatabaseError)?.resultCode == .SQLITE_FULL
                return await end(id, isFull ? .noRoom : .failed)
            }
            next = group.upperBound
            rank += 1
        }
        await end(id, .done)
    }

    /// After a quit: takes the originals out again, of the same file. Answers how the move ends when it
    /// cannot go on.
    private func openAgain(_ id: API.MoveID, _ stop: Stop) async -> API.MoveEnd? {
        guard let at = index(id), let path = kept[at].paths.first else { return .failed }
        guard let file = try? await Self.read(path), file.digest == kept[at].note?.sent?.digest
        else { return .folderGone }
        guard file.bytes + Self.spareBytes / 10 <= free else { return .noRoom }
        let contents = await takeOut(id, file, stop) { _ in }
        if stop.why != nil { return .stopped }
        guard let contents, let at = index(id) else { return .noRoom }
        kept[at].opened = contents
        kept[at].move.found = contents.found
        kept[at].move.leftOut = contents.leftOut
        return nil
    }

    private func isNested(_ into: CollectionID?) async -> Bool {
        guard let into else { return false }
        return (try? await store.collections())?.first { $0.id == into }?.parentID != nil
    }

    static func group(_ contents: CollectionFileReader.Contents, from start: Int)
        -> Range<Int>
    {
        let items = contents.record.items
        var end = start
        var (bytes, rows) = (Int64(0), 0)
        while end < items.count, end - start < groupFiles,
            end == start || (bytes < groupBytes && rows < groupRows)
        {
            bytes += contents.originals[end]?.size ?? 0
            rows +=
                1 + items[end].places.count + items[end].tags.count + items[end].details.count
                + (items[end].description == nil ? 0 : 1)
            end += 1
        }
        return start..<end
    }

    static func file(
        _ at: Int, of contents: CollectionFileReader.Contents, _ note: MoveNote, isNested: Bool,
        _ ingest: IngestWorker
    ) async -> MovedFile {
        let record = contents.record
        let item = record.items[at]
        let original = contents.originals[at]
        let content: MovedFile.Content
        switch item.content {
        case .file:
            // Each has its original: those without were left out as the file was opened.
            content = .sent(original?.url ?? URL(filePath: "/"), name: item.fileName)
        case .note(let words): content = .note(words)
        case .link(let address, _):
            // Looked at as a picture that comes with any saved link is.
            var picture: NewLinkPicture?
            if let original, original.size <= Self.linkPictureBytes,
                let bytes = try? Data(contentsOf: original.url),
                case .picture(let bytes, let facts) = await ingest.linkPicture(bytes)
            {
                picture = .picture(bytes, facts)
            }
            content = .link(address, picture: picture)
        }
        func step(_ number: Int) -> MovePlace.Step {
            let one = record.collection(number)
            return MovePlace.Step(
                name: number == 0 ? note.sent?.name ?? one.name : one.name,
                rank: max(0, number - 1),
                color: one.color)
        }
        let places = item.places.map { number -> MovePlace in
            // What lies within another collection holds none itself.
            let steps: [MovePlace.Step] =
                switch (note.into, number) {
                case (nil, 0): [step(0)]
                case (nil, _): [step(0), step(number)]
                case (_?, 0): []
                case (_?, _): isNested ? [] : [step(number)]
                }
            return MovePlace(steps: steps, number: number)
        }
        var details = ItemDetails()
        details.title = item.title
        details.note = item.note
        details.sourceURL = item.source
        details.sourceTitle = item.sourceTitle
        details.author = item.author
        var file = MovedFile(
            content,
            addedAt: Date(timeIntervalSince1970: Double(note.startedAt - Int64(at)) / 1000),
            places: places, details: details, tags: item.tags)
        file.parts = item.details.compactMap { detail in
            (try? DetailPlace(detail.place)).map { MovedFile.Part(place: $0, words: detail.words) }
        }
        file.description = item.description
        file.covers = Set(item.places.filter { record.collection($0).cover == at })
        return file
    }

    /// The largest picture that a saved link comes with, as in a request.
    private static let linkPictureBytes: Int64 = 20 * 1024 * 1024

    /// Keeps the names of those that were there and those that failed.
    private func name(
        _ id: API.MoveID, _ contents: CollectionFileReader.Contents, _ group: Range<Int>,
        _ outcomes: [MovedOutcome], _ continued: Bool, _ own: Set<ItemID>
    ) {
        guard let at = index(id) else { return }
        var own = own
        for (place, outcome) in zip(group, outcomes) {
            let item = contents.record.items[place]
            let content =
                switch item.content {
                case .file: "Item"
                case .link(let address, _): address
                case .note(let words): String(words.prefix { !$0.isNewline })
                }
            name(
                at, item.fileName ?? item.title ?? content,
                in: contents.record.collection(item.places.first ?? 0).name, outcome, continued,
                &own)
        }
    }
}
