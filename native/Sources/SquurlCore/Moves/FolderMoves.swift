import Darwin
import Foundation
import GRDB
import SquurlIngest
import SquurlModels
import SquurlStore
import Synchronization

/// The folders a person brings in (packages/api README, "Bringing in folders"): counted first, then
/// copied a group at a time, the newest picture first, so the top of the grid stands still while it
/// fills downward. One move at a time.
actor FolderMoves {
    /// Files in one group: one transaction, one activity and one `changes` event.
    static let groupFiles = 100
    static let groupBytes: Int64 = 500_000_000
    /// Rows in one group. Items with many tags and places come in smaller groups, so that no other
    /// write waits long for one, nor for its undo.
    static let groupRows = 400
    /// What the previews of one picture and its rows take, about (170 KB on the sample pictures, a
    /// tenth of which take 320), and what a move leaves free.
    static let previewBytes: Int64 = 250_000
    static let spareBytes: Int64 = 2_000_000_000
    /// The shortest time between two `move.changed` of a move whose state stays the same.
    static let tellEvery = Duration.milliseconds(250)

    /// Why a move is to stop, set from any thread.
    final class Stop: Sendable {
        enum Reason { case person, closing }
        private let reason = Mutex<Reason?>(nil)
        var why: Reason? { reason.withLock { $0 } }
        func ask(_ why: Reason) { reason.withLock { $0 = $0 ?? why } }
    }

    struct Kept {
        var move: API.Move
        var paths: [String]
        var walk: FolderWalk?
        var note: MoveNote?
        /// How far it was when it was cut short: what is said until it is past that again.
        var before: API.MoveProgress?
        var files: [API.MoveFileGroup: [API.MoveFile]] = [:]
        var more: Set<API.MoveFileGroup> = []
        var told: ContinuousClock.Instant?
        let stop = Stop()
    }

    var kept: [Kept] = []
    /// The moves that are being taken back (FolderMoves+Back.swift), by their batch.
    var goingBack: [BatchID: Task<[UndoStep]?, any Error>] = [:]
    /// The large ones among them that are being looked through, and not yet shown as going back.
    var lookedThrough: Set<BatchID> = []
    /// The library closes: a move that is being taken back goes on at the next start.
    var isClosing = false
    private var isLoaded = false
    private var running: Task<Void, Never>?
    /// Set as the core is made.
    nonisolated let core = Mutex<WeakCore?>(nil)
    let store: LibraryStore
    /// The free bytes of a disk; tests answer for it.
    nonisolated let freeBytes = Mutex<@Sendable (URL) -> Int64>(FolderMoves.free)

    /// Test seam: run before each part of a move that is taken back, with its place among them.
    nonisolated let atPart = Mutex<(@Sendable (Int) async throws -> Void)?>(nil)

    init(store: LibraryStore) { self.store = store }

    // MARK: Commands

    func look(_ paths: [String], into: CollectionID?) async throws -> API.Move {
        try await load()
        var target = FolderWalk.Target.top
        if let into {
            guard let collection = try await store.collections().first(where: { $0.id == into })
            else { throw CoreError.notFound("collection", into.rawValue) }
            target = collection.parentID == nil ? .collection : .nested
        }
        let library = LibraryStore.realPath(store.package.root.path) ?? store.package.root.path
        let (given, folders) = try Self.check(paths, library: library)
        let isEagle = withoutDownloading { folders.contains(where: GivenFile.isEagleLibrary) }
        if isEagle, given.count > 1 {
            throw CoreError(
                .invalid, "Bring an Eagle library in by itself.",
                details: ["reason": .string("one_library")])
        }
        for other in kept where [.looking, .ready, .ended].contains(other.move.state) {
            putAway(other.move.id)
        }
        let names = folders.map {
            isEagle
                ? FolderWalk.eagleName($0) : FolderWalk.title(($0 as NSString).lastPathComponent)
        }
        let move = API.Move(
            id: .generate(), state: .looking, from: isEagle ? .eagle : nil,
            names: Array(names.prefix(20)), given: names.count,
            into: into, found: API.MoveFound(images: 0, videos: 0, pdfs: 0, folders: 0, bytes: 0),
            leftOut: API.MoveLeftOut(
                other: 0, cloud: 0, cloudFolders: 0, links: 0, packages: 0, unreadable: 0),
            progress: API.MoveProgress(total: 0, done: 0, added: 0, there: 0, failed: 0),
            batchId: .generate())
        // A link among them is counted, and nothing comes from it.
        let one = Kept(move: move, paths: given.filter { LibraryStore.realPath($0) == $0 })
        kept.insert(one, at: 0)
        Task { await count(move.id, given, target, library, one.stop) }
        return move
    }

    /// `starsAsTags`: for an Eagle library. One that goes on does as it was first told.
    func start(
        _ id: API.MoveID, starsAsTags: Bool = false, by caller: API.CallerInfo
    ) async throws -> API.Move {
        try await load()
        try await goOnWithWhatFailed()
        guard let at = index(id) else { throw CoreError.notFound("move", id.rawValue) }
        guard !isBusy else {
            throw Self.refused(
                "move_running", "another folder is still coming in, or being taken back")
        }
        let isCutShort = kept[at].move.state == .cutShort
        guard isCutShort || kept[at].move.state == .ready else {
            throw Self.refused(
                "not_ready", "this move cannot start: it is not counted, or has ended")
        }
        if isCutShort {
            guard kept[at].paths.contains(where: { FileManager.default.fileExists(atPath: $0) })
            else {
                throw Self.refused("folder_gone", "the folder is not there; is its disk connected?")
            }
        } else {
            look(at: at)
            if let blocked = kept[at].move.blocked {
                tell(id)
                throw Self.refused(blocked.rawValue, "this move cannot start (\(blocked.rawValue))")
            }
        }
        let started = kept[at].move.startedAt ?? Date()
        kept[at].move.startedAt = started
        kept[at].move.state = .moving
        if isCutShort { kept[at].before = kept[at].move.progress }
        if kept[at].note == nil {
            kept[at].note = MoveNote(
                id: id.rawValue, batch: kept[at].move.batchId, client: caller.id,
                clientKind: caller.kind.rawValue, clientName: caller.name, paths: kept[at].paths,
                into: kept[at].move.into, startedAt: Int64(started.timeIntervalSince1970 * 1000),
                move: "")
            kept[at].note?.starsAsTags = starsAsTags
        }
        let move = kept[at].move
        let previous = running
        // Above the previews, which would crowd it out: the person watches it.
        running = Task(priority: .userInitiated) {
            await previous?.value
            await self.run(id)
        }
        tell(id)
        return move
    }

    func stop(_ id: API.MoveID) async throws -> API.Move {
        try await load()
        guard let at = index(id) else { throw CoreError.notFound("move", id.rawValue) }
        if kept[at].move.state == .takingBack {
            throw Self.refused("taking_back", "this move is being taken back")
        }
        if kept[at].move.state == .moving {
            kept[at].stop.ask(.person)
            await running?.value
            // It may have reached its end, or been put away, meanwhile.
            guard let at = index(id) else { throw CoreError.notFound("move", id.rawValue) }
            return kept[at].move
        }
        let move = kept[at].move
        if move.state == .cutShort { try await store.forgetMove(id.rawValue) }
        putAway(id)
        return move
    }

    func list() async throws -> [API.Move] {
        try await load()
        return kept.prefix(20).map(\.move)
    }

    func files(_ id: API.MoveID, _ group: API.MoveFileGroup) async throws -> API.MovesFilesResult {
        try await load()
        guard let at = index(id) else { throw CoreError.notFound("move", id.rawValue) }
        return API.MovesFilesResult(
            files: kept[at].files[group] ?? [], truncated: kept[at].more.contains(group))
    }

    /// The library closes: the group in hand is ended, and the move waits for the next start.
    func close() async {
        isClosing = true
        for one in kept { one.stop.ask(.closing) }
        await running?.value
        for one in goingBack.values { _ = try? await one.value }
    }

    // MARK: Looking

    private func count(
        _ id: API.MoveID, _ paths: [String], _ target: FolderWalk.Target, _ library: String,
        _ stop: Stop
    ) async {
        let walk = await FolderWalk.run(
            paths, into: target, limits: .init(library: library), isStopped: { stop.why != nil },
            told: { [weak self] walk in
                let (found, leftOut, noPlace) = (walk.found, walk.leftOut, walk.eagle?.noPlace)
                Task { await self?.counted(id, found, leftOut, noPlace) }
            })
        guard let walk, let at = index(id) else { return }
        kept[at].walk = walk
        kept[at].move.from = walk.eagle == nil ? nil : .eagle
        kept[at].move.found = walk.found
        kept[at].move.leftOut = walk.leftOut
        kept[at].move.noPlace = walk.eagle?.noPlace
        kept[at].move.progress.total = walk.files.count
        kept[at].move.state = .ready
        look(at: at)
        tell(id)
    }

    private func counted(
        _ id: API.MoveID, _ found: API.MoveFound, _ leftOut: API.MoveLeftOut,
        _ noPlace: API.MoveNoPlace?
    ) {
        guard let at = index(id), kept[at].move.state == .looking else { return }
        kept[at].move.found = found
        kept[at].move.leftOut = leftOut
        kept[at].move.noPlace = noPlace
        tell(id)
    }

    /// Whether a move that is counted can start, as the disk is now.
    private func look(at: Int) {
        guard let walk = kept[at].walk else { return }
        let room = room(for: walk.files[...], roots: kept[at].paths)
        kept[at].move.room = room
        kept[at].move.blocked =
            walk.eagle.map { $0.folders == nil } == true
            ? .libraryUnreadable
            : walk.files.isEmpty
                ? .nothingFound
                : walk.isTooMany ? .tooManyFiles : room.needed > room.free ? .noRoom : nil
    }

    private func room(for files: ArraySlice<FolderWalk.File>, roots: [String]) -> API.MoveRoom {
        let package = store.package.root
        // On the library's own disk macOS lets a copy share the bytes of its file (a clone).
        let shares =
            (try? package.resourceValues(forKeys: [.volumeSupportsFileCloningKey]))?
            .volumeSupportsFileCloning == true
            && roots.allSatisfy { Self.device($0) == Self.device(package.path) }
        let bytes = shares ? 0 : files.reduce(Int64(0)) { $0 + $1.size }
        return API.MoveRoom(
            needed: Int(bytes + Int64(files.count) * Self.previewBytes + Self.spareBytes),
            free: Int(max(0, freeBytes.withLock { $0 }(package))))
    }

    // MARK: Coming in

    private func run(_ id: API.MoveID) async {
        guard let at = index(id), let core = core.withLock({ $0?.core }) else { return }
        let stop = kept[at].stop
        if kept[at].walk == nil {
            let library = LibraryStore.realPath(store.package.root.path) ?? store.package.root.path
            var target = FolderWalk.Target.top
            if let into = kept[at].move.into {
                let there = (try? await store.collections())?.first { $0.id == into }
                target = there?.parentID == nil ? .collection : .nested
            }
            let walk = await FolderWalk.run(
                kept[at].paths, into: target, limits: .init(library: library),
                isStopped: { stop.why != nil }, told: { _ in })
            guard let at = index(id) else { return }
            guard let walk else { return await end(id, .stopped) }
            // A library without its list of folders is as good as gone.
            if let eagle = walk.eagle, eagle.folders == nil { return await end(id, .folderGone) }
            kept[at].walk = walk
            kept[at].move.found = walk.found
            kept[at].move.leftOut = walk.leftOut
            kept[at].move.noPlace = walk.eagle?.noPlace
        }
        guard let at = index(id), var walk = kept[at].walk, var note = kept[at].note else { return }
        // From here on an end of Squurl leaves the move cut short.
        if let move = Self.encoded(kept[at].move) { note.move = move }
        do { try await store.keep(note) } catch { return await end(id, .failed) }
        let paths = kept[at].paths
        let before = kept[at].before
        var progress = API.MoveProgress(
            total: walk.files.count, done: 0, added: 0, there: 0, failed: 0)
        /// Those of an earlier run that this one has come to: each counts as added once.
        var own = Set<ItemID>()
        var next = 0
        var rank = 0
        while next < walk.files.count {
            if stop.why != nil { return await end(id, .stopped) }
            let group = Self.group(walk, from: next)
            let room = room(for: walk.files[group], roots: paths)
            // Less than what was to be left free is still room for a group; nothing to spare is not.
            if room.needed - Int(Self.spareBytes) > room.free - Int(Self.spareBytes / 10) {
                return await end(id, .noRoom)
            }
            guard
                let (turns, eagle) = await Self.look(
                    at: walk, group, starsAsTags: note.starsAsTags == true)
            else { return await end(id, .folderGone) }
            walk.eagle = eagle
            let hidden = hide(id, turns)
            progress.total -= hidden
            let files = zip(group, turns).compactMap { index, turn -> MovedFile? in
                guard case .comes(let words) = turn else { return nil }
                let file = walk.files[index]
                return MovedFile(
                    url: walk.url(file),
                    date: file.date > 0
                        ? Date(timeIntervalSince1970: Double(file.date) / 1000) : nil,
                    addedAt: Date(
                        timeIntervalSince1970: Double(note.startedAt - Int64(index)) / 1000),
                    places: walk.places(file), details: words.details, tags: words.tags)
            }
            // A folder that went away is no folder full of files that cannot be read.
            let refused = group.count - files.count - hidden
            if refused > 0, !Self.areThere(paths) {
                return await end(id, .folderGone)
            }
            let (so, seen, move, isLast) = (
                progress, own, kept[self.index(id) ?? at].move, group.upperBound >= walk.files.count
            )
            let continued = before != nil
            let total = files.count
            do {
                let result = try await store.bringIn(
                    files, of: note, measure: core.ingest.measureAhead,
                    isStopped: { stop.why != nil },
                    noted: { note, outcomes in
                        var (move, note) = (move, note)
                        var seen = seen
                        move.progress = Self.said(
                            Self.add(outcomes, refused: refused, to: so, continued, &seen), before)
                        if isLast, outcomes.count == total { return Self.last(note, move, .done) }
                        note.move = Self.encoded(move) ?? ""
                        return note
                    })
                note = result.note
                if result.outcomes.contains(.noRoom) {
                    progress = Self.add(
                        result.outcomes.filter { $0 != .noRoom }, refused: 0, to: progress,
                        continued, &own)
                    said(id, progress, before)
                    await made(result.outcomes, rank, after: so.added, core)
                    return await end(id, .noRoom)
                }
                if result.outcomes.contains(.failed), !Self.areThere(paths) {
                    progress = Self.add(
                        result.outcomes.filter { $0 != .failed }, refused: 0, to: progress,
                        continued, &own)
                    said(id, progress, before)
                    await made(result.outcomes, rank, after: so.added, core)
                    return await end(id, .folderGone)
                }
                let wasStopped = result.outcomes.count < files.count
                name(id, walk, group, turns, result.outcomes, continued, own)
                progress = Self.add(
                    result.outcomes, refused: wasStopped ? 0 : refused, to: progress, continued,
                    &own)
                said(id, progress, before)
                await made(result.outcomes, rank, after: so.added, core)
                await core.putBack(result.putBacks)
                if wasStopped { return await end(id, .stopped) }
            } catch {
                core.log("bringing in folders failed: \(Self.words(error))")
                let isFull = (error as? DatabaseError)?.resultCode == .SQLITE_FULL
                return await end(id, isFull ? .noRoom : .failed)
            }
            next = group.upperBound
            rank += 1
        }
        await end(id, .done)
    }

    /// Counts what somebody hid in Eagle since it was counted among what is left out.
    private func hide(_ id: API.MoveID, _ turns: [FolderWalk.Turn]) -> Int {
        var (trashed, locked) = (0, 0)
        for case .hidden(let why) in turns {
            if why == .trashed { trashed += 1 } else { locked += 1 }
        }
        if trashed + locked > 0, let at = index(id) {
            kept[at].move.leftOut.trashed = (kept[at].move.leftOut.trashed ?? 0) + trashed
            kept[at].move.leftOut.locked = (kept[at].move.leftOut.locked ?? 0) + locked
        }
        return trashed + locked
    }

    /// The items a group made: their previews are queued behind those of the groups before it.
    private func made(
        _ outcomes: [MovedOutcome], _ rank: Int, after: Int, _ core: Core
    ) async {
        await core.queueIngest(
            outcomes.compactMap { if case .added(let id) = $0 { id } else { nil } }, behind: rank,
            after: after)
        core.announcer.requestFinished(nil)
    }

    private func end(_ id: API.MoveID, _ end: API.MoveEnd) async {
        guard let at = index(id) else { return }
        // Squurl is closing: the note stays, and says so at the next start.
        if end == .stopped, kept[at].stop.why == .closing { return }
        // The last group wrote it with its pictures.
        if end != .done || kept[at].walk?.files.isEmpty != false, let note = kept[at].note {
            await keep(Self.last(note, kept[at].move, end), or: id)
        }
        // What came last is told before the end: a window takes what it hears of after it for a
        // person's own add, which moves what they look at.
        await core.withLock({ $0?.core })?.announcer.drain()
        guard let at = index(id) else { return }
        Self.finish(&kept[at].move, end)
        kept[at].walk = nil
        kept[at].note = nil
        tell(id)
    }

    /// The note of a move that ended: none for a small one, which is undone without it.
    private static func last(_ note: MoveNote, _ move: API.Move, _ end: API.MoveEnd) -> MoveNote? {
        guard move.progress.done > API.Limits.moveWholeMax else { return nil }
        var move = move
        finish(&move, end)
        return encoded(move).map(note.ended)
    }

    static func finish(_ move: inout API.Move, _ end: API.MoveEnd) {
        move.state = .ended
        move.end = end
        move.endedAt = Date()
    }

    private func keep(_ note: MoveNote?, or id: API.MoveID) async {
        if let note {
            try? await store.keep(note)
        } else {
            try? await store.forgetMove(id.rawValue)
        }
    }

    private func said(_ id: API.MoveID, _ progress: API.MoveProgress, _ before: API.MoveProgress?) {
        guard let at = index(id) else { return }
        kept[at].move.progress = Self.said(progress, before)
        tell(id, atOnce: false)
    }

    private static func said(_ now: API.MoveProgress, _ before: API.MoveProgress?)
        -> API.MoveProgress
    {
        guard let before, now.done < before.done, before.done <= now.total else { return now }
        return API.MoveProgress(
            total: now.total, done: before.done, added: before.added, there: before.there,
            failed: before.failed)
    }

    private static func add(
        _ outcomes: [MovedOutcome], refused: Int, to progress: API.MoveProgress, _ continued: Bool,
        _ own: inout Set<ItemID>
    ) -> API.MoveProgress {
        var sum = progress
        sum.failed += refused
        for outcome in outcomes {
            switch outcome {
            case .added(let id):
                sum.added += 1
                if continued { own.insert(id) }
            case .there(let id, own: true) where continued && own.insert(id).inserted:
                sum.added += 1
            case .there: sum.there += 1
            case .failed, .noRoom: sum.failed += 1
            }
        }
        sum.done = sum.added + sum.there + sum.failed
        return sum
    }

    /// Keeps the names of those that were there and those that failed, up to the most a client asks.
    private func name(
        _ id: API.MoveID, _ walk: FolderWalk, _ group: Range<Int>, _ turns: [FolderWalk.Turn],
        _ outcomes: [MovedOutcome], _ continued: Bool, _ own: Set<ItemID>
    ) {
        guard let at = index(id) else { return }
        var became = outcomes.makeIterator()
        var own = own
        for (index, turn) in zip(group, turns) {
            var outcome = MovedOutcome.failed
            switch turn {
            case .hidden: continue
            case .unreadable: break
            case .comes:
                // Stopped: those after the last it read are not failed.
                guard let next = became.next() else { return }
                outcome = next
            }
            let (group, item): (API.MoveFileGroup, ItemID?)
            switch outcome {
            case .failed, .noRoom: (group, item) = (.failed, nil)
            case .added(let id):
                own.insert(id)
                continue
            case .there(let id, own: true) where continued && own.insert(id).inserted: continue
            case .there(let id, _): (group, item) = (.there, id)
            }
            guard kept[at].files[group, default: []].count < API.Limits.moveNamesMax else {
                kept[at].more.insert(group)
                continue
            }
            let file = walk.files[index]
            let folder = walk.folderName(file)
            kept[at].files[group, default: []].append(
                API.MoveFile(
                    name: String(file.name.prefix(255)), folder: String(folder.prefix(255)),
                    itemId: item))
        }
    }

    // MARK: Keeping and telling

    /// Once, before anything is answered: the moves that were cut short, and those whose taking back
    /// was, which goes on by itself.
    func load() async throws {
        guard !isLoaded else { return }
        let notes = try await store.moveNotes()
        guard !isLoaded else { return }
        isLoaded = true
        for note in notes {
            guard note.state != .cameIn, var move = Self.move(of: note) else { continue }
            move.state = .cutShort
            kept.append(Kept(move: move, paths: note.paths, note: note))
            if note.state == .goingBack { goOnTakingBack(note) }
        }
    }

    static func move(of note: MoveNote) -> API.Move? {
        try? APICoders.decoder().decode(API.Move.self, from: Data(note.move.utf8))
    }

    func index(_ id: API.MoveID) -> Int? { kept.firstIndex { $0.move.id == id } }

    func putAway(_ id: API.MoveID) {
        guard let at = index(id) else { return }
        kept[at].stop.ask(.person)
        kept.remove(at: at)
        core.withLock { $0?.core }?.broadcast(
            .moveChanged(API.MoveChangedEvent(at: Date(), moveId: id)), to: .person)
    }

    func tell(_ id: API.MoveID, atOnce: Bool = true) {
        guard let at = index(id) else { return }
        let now = ContinuousClock.now
        if !atOnce, let told = kept[at].told, now - told < Self.tellEvery { return }
        kept[at].told = now
        core.withLock { $0?.core }?.broadcast(
            .moveChanged(API.MoveChangedEvent(at: Date(), moveId: id, move: kept[at].move)),
            to: .person)
    }

    // MARK: Small things

    static func encoded(_ move: API.Move) -> String? {
        (try? APICoders.encoder().encode(move)).map { String(decoding: $0, as: UTF8.self) }
    }

    static func refused(_ reason: String, _ message: String) -> CoreError {
        CoreError(.conflict, message, details: ["reason": .string(reason)])
    }

    /// The paths, resolved, and those of them that are folders.
    private static func check(_ paths: [String], library: String) throws -> (
        [String], folders: [String]
    ) {
        func refused(_ reason: String, _ message: String) -> CoreError {
            CoreError(.invalid, message, details: ["reason": .string(reason)])
        }
        let home = LibraryStore.realPath(NSHomeDirectory()) ?? NSHomeDirectory()
        var given: [String] = []
        var folders: [String] = []
        for path in paths {
            // With a slash at its end a path names what a link leads to, and not the link.
            let bare = String(path.reversed().drop { $0 == "/" }.reversed())
            let path = bare.isEmpty ? path : bare
            var info = stat()
            guard path.hasPrefix("/"), lstat(path, &info) == 0,
                let real = LibraryStore.realPath(path)
            else { continue }
            if info.st_mode & S_IFMT == S_IFDIR {
                if real == "/" || real == "/System/Volumes/Data" {
                    throw refused("disk_root", "Choose a folder, not the whole disk.")
                }
                if LibraryStore.path(home, isInside: real) {
                    throw refused(
                        "home_folder",
                        "Choose a folder inside the home folder, not the home folder itself.")
                }
                if LibraryStore.path(real, isInside: library) {
                    throw refused("inside_library", "This folder is inside the library.")
                }
                folders.append(real)
            } else if info.st_mode & S_IFMT == S_IFLNK {
                given.append(path)
                continue
            }
            given.append(real)
        }
        guard !folders.isEmpty else {
            throw refused("not_a_folder", "This is not a folder, or it is not there.")
        }
        return (given, folders)
    }

    static func group(_ walk: FolderWalk, from start: Int) -> Range<Int> {
        var end = start
        var bytes: Int64 = 0
        var rows = 0
        while end < walk.files.count, end - start < groupFiles,
            end == start || (bytes < groupBytes && rows < groupRows)
        {
            bytes += walk.files[end].size
            rows += walk.folders[Int(walk.files[end].folder)].rows
            end += 1
        }
        return start..<end
    }

    /// What becomes of each: unreadable when it is not what its name says, by its first bytes. And the
    /// Eagle library as it is now; nil when that has no list of folders any more.
    private static func look(
        at walk: FolderWalk, _ group: Range<Int>, starsAsTags: Bool
    ) async -> (turns: [FolderWalk.Turn], eagle: FolderWalk.Eagle?)? {
        await withCheckedContinuation { done in
            DispatchQueue.global(qos: .userInitiated).async {
                let looks = withoutDownloading {
                    () -> (turns: [FolderWalk.Turn], eagle: FolderWalk.Eagle?)? in
                    var turns = group.map { _ in FolderWalk.Turn.comes(FolderWalk.Words()) }
                    var eagle: FolderWalk.Eagle?
                    if walk.eagle != nil {
                        guard let now = walk.eagleTurns(group, starsAsTags: starsAsTags) else {
                            return nil
                        }
                        (turns, eagle) = (now.turns, now.eagle)
                    }
                    for (at, index) in zip(turns.indices, group) {
                        guard case .comes = turns[at] else { continue }
                        let url = walk.url(walk.files[index])
                        if !isInPlace(url.path) || GivenFile.look(at: url) != .shown {
                            turns[at] = .unreadable
                        }
                    }
                    return (turns, eagle)
                }
                done.resume(returning: looks)
            }
        }
    }

    /// Whether a file is there with no link on the way to it: one that became a link since is not
    /// opened, wherever it leads.
    static func isInPlace(_ path: String) -> Bool {
        let file = Darwin.open(path, O_RDONLY | O_NOFOLLOW_ANY | O_CLOEXEC | O_NONBLOCK)
        guard file >= 0 else { return errno != ELOOP }
        Darwin.close(file)
        return true
    }

    /// Whether each is where it was: a folder that became a link leads somewhere else.
    private static func areThere(_ paths: [String]) -> Bool {
        paths.allSatisfy { LibraryStore.realPath($0) == $0 }
    }

    private static func device(_ path: String) -> dev_t? {
        var info = stat()
        return stat(path, &info) == 0 ? info.st_dev : nil
    }

    private static let free: @Sendable (URL) -> Int64 = { url in
        let values = try? url.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey]
        )
        return values?.volumeAvailableCapacityForImportantUsage ?? .max
    }

    /// Without what may hold a path: hosts log this in public.
    static func words(_ error: any Error) -> String {
        if let error = error as? StoreError {
            return "\(error)".prefix(while: { $0 != "(" }).description
        }
        let error = error as NSError
        return "\(error.domain) \(error.code)"
    }
}

/// The core a move works in, which holds the move.
final class WeakCore: Sendable {
    private let held = Mutex<Weak>(Weak(core: nil))
    private struct Weak { weak var core: Core? }
    init(_ core: Core) { held.withLock { $0.core = core } }
    var core: Core? { held.withLock { $0.core } }
}

/// The commands. They read the person's disk, so only the app and the command line may, whatever
/// another client's scopes.
enum MoveHandlers {
    private static func moves(_ call: Call) throws -> FolderMoves {
        guard call.caller.kind == .app || call.caller.kind == .cli else {
            throw CoreError.scopeDenied(
                "only the app and the command line bring folders in", reason: "person_only")
        }
        return call.core.moves
    }

    static func look(_ call: Call, _ params: API.MovesLookParams) async throws -> API.MoveResult {
        API.MoveResult(move: try await moves(call).look(params.paths, into: params.into))
    }
    static func start(_ call: Call, _ params: API.MovesStartParams) async throws -> API.MoveResult {
        API.MoveResult(
            move: try await moves(call).start(
                params.id, starsAsTags: params.starsAsTags == true, by: call.caller))
    }
    static func stop(_ call: Call, _ params: API.MoveParams) async throws -> API.MoveResult {
        API.MoveResult(move: try await moves(call).stop(params.id))
    }
    static func list(_ call: Call, _: API.MovesListParams) async throws -> API.MovesListResult {
        API.MovesListResult(moves: try await moves(call).list())
    }
    static func files(_ call: Call, _ params: API.MovesFilesParams) async throws
        -> API.MovesFilesResult
    {
        try await moves(call).files(params.id, params.group)
    }
}
