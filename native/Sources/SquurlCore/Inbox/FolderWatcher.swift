import CoreServices
import Darwin
import Foundation
import SquurlModels
import SquurlStore
import Synchronization

/// Adds what appears in the folders a person picked and in the iPhone's folder
/// (`docs/protocols/inbox-spool.md`, "Watch folders"; packages/api README, "Folders Squurl
/// watches"). The top level only; only what appeared after the folder was added (what appeared
/// while Squurl was closed is added at the next start); a file is read once its size and date
/// have been still for `still` seconds. Each folder adds as its own client, in its own session,
/// allowed only `items.add` and only files inside the folder. What was seen is kept in
/// `watch-state.json`, so nothing is added twice. A file that failed for a reason that can pass (it
/// could not be read, the library could not write) is tried again less and less often, for a week;
/// one refused for what it is waits until it changes. `trash` moves a file to the Trash only once
/// the library holds its copy, safely (`LibraryStore.safelyHolds`); any other file stays where the
/// person put it. Nothing is added before the library was looked through
/// (`LibraryStore.isLookedThrough`): should it be damaged, the files wait for the one that takes its
/// place.
///
/// A pass follows a change in a folder, and each pass says whether another has to follow it
/// unasked: soon for a file still growing, in a minute for what no change will tell of (a folder
/// that is not there, a drive on another Mac, a file the library could not take), and when a file
/// that failed is due. Else nothing runs until something changes.
public final class FolderWatcher: Sendable {
    /// A folder to watch, as the service's list gives it.
    public struct Folder: Sendable, Hashable {
        public var id: String
        /// Absolute, links resolved.
        public var path: String
        public var trash: Bool
        /// The iPhone's folder. A file there is a save that a person made; in any other it may be an
        /// old one under a new name.
        public var isPhone: Bool
        public var client: InboxClient

        public init(
            id: String, path: String, trash: Bool, isPhone: Bool = false, client: InboxClient
        ) {
            self.id = id
            self.path = path
            self.trash = trash
            self.isPhone = isPhone
            self.client = client
        }
    }

    /// What one batch added: `count` files added or already in the library.
    public struct Arrival: Sendable, Hashable {
        public var folderId: String
        public var count: Int
        public var itemIds: [ItemID]
        public var at: Date
        /// The collection that all of them went to; nil when it was the Inbox, or some were in the
        /// library already and stayed where they are.
        public var collection: API.CollectionRef?
    }

    public struct Configuration: Sendable {
        /// `watch-state.json` (in `Inbox/`).
        public var stateFile: URL
        /// How long until the next pass while something is left that no change will tell of, and
        /// the least before a file that failed is tried again.
        public var rescanInterval: Duration = .seconds(60)
        /// How long a file's size and date must stay unchanged before it is read.
        public var still: TimeInterval = 2
        /// Watch the folders for changes (FSEvents); else only the rescans find arrivals.
        public var watch = true
        public var now: @Sendable () -> Date = { Date() }
        /// Moves a file to the Mac's Trash. Tests pass a closure that records.
        public var trash: @Sendable (URL) throws -> Void = {
            try FileManager.default.trashItem(at: $0, resultingItemURL: nil)
        }
        /// Asks iCloud Drive to download a file that is only a placeholder on disk.
        public var download: @Sendable (URL) -> Void = {
            try? FileManager.default.startDownloadingUbiquitousItem(at: $0)
        }
        /// Tells which app is in front, so that a screenshot carries the name of the app it shows.
        /// Listened to only while a folder is watched. Nil: no screenshot gets a name.
        public var frontApps: (any FrontApps)?

        public init(stateFile: URL) { self.stateFile = stateFile }
    }

    /// One file as last seen: a change to any of these makes it new again.
    struct Seen: Codable, Hashable, Sendable {
        var inode: UInt64
        var size: Int64
        var modified: Int64
        /// Adding it failed: not tried again until it changes, or at `again`.
        var failed: Bool?
        /// Since when it has failed for a reason that can pass, and when it is tried again, in
        /// milliseconds since 1970. A Squurl that does not know them leaves the file alone.
        var since: Int64?
        var again: Int64?

        func same(_ other: Seen) -> Bool {
            inode == other.inode && size == other.size && modified == other.modified
        }

        /// Whether it failed and its next try has come. One further off than any wait was planned
        /// before the clock was set back.
        func isDue(at now: Date) -> Bool {
            let now = FolderWatcher.millis(now)
            return again.map { $0 <= now || $0 > now + FolderWatcher.longestWait } ?? false
        }
    }

    static func millis(_ date: Date) -> Int64 { Int64(date.timeIntervalSince1970 * 1000) }

    /// What a folder has seen, by name, at the path it was seen at.
    struct Place: Codable, Hashable, Sendable {
        var path: String
        var files: [String: Seen]
    }

    private struct Stored: Codable {
        var v: Int
        var folders: [String: Place]
    }

    static let version = 1
    static let maxStateBytes = 16 * 1024 * 1024
    /// Names the drop never takes, from programs still writing them (inbox-spool.md).
    static let partial = [".icloud", ".download", ".crdownload", ".part", ".tmp"]
    static let linkKinds: Set<String> = ["webloc", "url", "txt"]
    static let maxLinkFileBytes = 4096
    static let batch = 200
    /// How long a file asked of iCloud Drive is looked for every few seconds.
    static let downloadPatience: TimeInterval = 60
    /// A file that failed for a reason that can pass is tried again after as long as it has been
    /// failing by then: at least `rescanInterval`, at most this, in milliseconds,
    static let longestWait: Int64 = 12 * 3_600_000
    /// and not once it has failed for this long.
    static let patience: Int64 = 7 * 86_400_000

    let core: Core
    let configuration: Configuration
    let arrived: @Sendable (Arrival) -> Void
    let log: @Sendable (String) -> Void
    private let state: Mutex<State>
    private let gate = AsyncGate()
    private let front: FrontAppMemory?

    private struct State {
        var folders: [Folder] = []
        var places: [String: Place] = [:]
        /// Folders removed in this run, as they were, for `inbox.restoreFolder`. Never stored.
        var removed: [String: Place] = [:]
        /// Files waiting to be still: (as seen, since when).
        var growing: [String: [String: (Seen, Date)]] = [:]
        /// Files iCloud Drive was asked to download, and since when.
        var asked: [String: [String: Date]] = [:]
        /// What the state file holds; nil until it was read or written.
        var saved: [String: Place]?
        /// A newer Squurl wrote the state file: it is left untouched and nothing is watched.
        var newer = false
        var started = false
        var stopped = false
        var kick: AsyncStream<Void>.Continuation?
        var loop: Task<Void, Never>?
        /// The next pass, when one has to come unasked.
        var nudge: Task<Void, Never>?
        var watches: [String: (node: [UInt64], events: FolderEvents)] = [:]
        var service: UUID?
    }

    public init(
        core: Core, configuration: Configuration,
        arrived: @escaping @Sendable (Arrival) -> Void,
        log: @escaping @Sendable (String) -> Void = { _ in }
    ) {
        self.core = core
        self.configuration = configuration
        self.arrived = arrived
        self.log = log
        front = configuration.frontApps.map(FrontAppMemory.init)
        var initial = State()
        switch Self.load(configuration.stateFile) {
        case .places(var places):
            // Whoever starts Squurl again has often just mended what was wrong.
            for id in places.keys {
                for (name, seen) in places[id]?.files ?? [:] where seen.again != nil {
                    places[id]?.files[name]?.again = 0
                }
            }
            (initial.places, initial.saved) = (places, places)
        case .newer:
            initial.newer = true
            log("watch-state.json was written by a newer Squurl; no folder is watched")
        case .unusable(let why):
            log("watch-state.json cannot be read (\(why)); what folders held is seen afresh")
        }
        state = Mutex(initial)
    }

    /// Starts watching what `watch` gives, until `stop()` or `Core.stop()`.
    public func start() {
        let (stream, kick) = AsyncStream.makeStream(
            of: Void.self, bufferingPolicy: .bufferingNewest(1))
        let begin = state.withLock { s -> Bool in
            guard !s.started, !s.stopped else { return false }
            s.started = true
            s.kick = kick
            return true
        }
        guard begin else { return }
        let token = core.services.add { [weak self] in await self?.stop() }
        let loop = Task { [weak self] in
            for await _ in stream {
                guard let self else { return }
                await self.scan()
            }
        }
        state.withLock { s in (s.service, s.loop) = (token, loop) }
        core.onceLookedThrough { kick.yield() }
    }

    /// Stops watching and waits for the pass in progress. Every watch is closed.
    public func stop() async {
        let (loop, service, closing) = state.withLock { s in
            s.stopped = true
            s.kick?.finish()
            s.nudge?.cancel()
            defer { (s.kick, s.loop, s.nudge, s.watches) = (nil, nil, nil, [:]) }
            return (s.loop, s.service, s.watches.values.map(\.events))
        }
        if let service { core.services.remove(service) }
        for events in closing { events.stop() }
        await loop?.value
        await gate.acquire()
        // After the last pass, and after a `watch` that was under way.
        front?.listen(false)
        gate.release()
    }

    deinit {
        state.withLock { s in
            s.kick?.finish()
            s.nudge?.cancel()
        }
    }

    /// The list as it is now. A folder new to the watcher, or at a new path, starts from what
    /// is in it now (nothing there is added); a removed folder's memory is kept for this run,
    /// and a restored one takes it back, so what appeared in between is added.
    public func watch(_ folders: [Folder]) async {
        await gate.acquire()
        let (newer, stopped) = state.withLock { ($0.newer, $0.stopped) }
        front?.listen(!folders.isEmpty && !newer && !stopped)
        state.withLock { s in
            if s.newer { return }
            let listed = Set(folders.map(\.id))
            for (id, place) in s.places where !listed.contains(id) {
                s.removed[id] = place
                s.places[id] = nil
                s.growing[id] = nil
                s.asked[id] = nil
            }
            for folder in folders {
                if s.places[folder.id] == nil, let back = s.removed.removeValue(forKey: folder.id) {
                    s.places[folder.id] = back
                }
                if s.places[folder.id]?.path != folder.path {
                    // A folder that cannot be read yet is looked at first when it can be.
                    s.places[folder.id] = Self.snapshot(folder.path).map {
                        Place(path: folder.path, files: $0)
                    }
                    s.growing[folder.id] = nil
                }
            }
            s.folders = folders
        }
        if !newer { save() }
        gate.release()
        wake()
    }

    func wake() { _ = state.withLock { $0.kick }?.yield() }

    /// Every regular file at the top level now, as seen; nil when the folder cannot be read.
    static func snapshot(_ path: String) -> [String: Seen]? {
        guard let names = names(path) else { return nil }
        var files: [String: Seen] = [:]
        for name in names {
            if let seen = stat(path, name) { files[name] = seen }
        }
        return files
    }

    /// The names at the top level, or nil when the folder cannot be read.
    static func names(_ path: String) -> [String]? {
        guard let dir = opendir(path) else { return nil }
        defer { closedir(dir) }
        var out: [String] = []
        while let entry = readdir(dir) {
            let name = withUnsafeBytes(of: entry.pointee.d_name) { raw in
                String(decoding: raw.prefix(Int(entry.pointee.d_namlen)), as: UTF8.self)
            }
            if name != ".", name != ".." { out.append(name) }
        }
        return out
    }

    /// A regular file (never a link or a folder), as seen now.
    static func stat(_ folder: String, _ name: String) -> Seen? {
        var info = Darwin.stat()
        guard lstat(folder + "/" + name, &info) == 0, info.st_mode & S_IFMT == S_IFREG else {
            return nil
        }
        let modified =
            Int64(info.st_mtimespec.tv_sec) * 1_000_000_000
            + Int64(info.st_mtimespec.tv_nsec)
        return Seen(inode: info.st_ino, size: info.st_size, modified: modified)
    }

    // MARK: A pass

    /// Why another pass has to follow this one unasked, the most pressing last.
    private enum Again: Int, Comparable {
        case no, inAWhile, soon
        static func < (a: Self, b: Self) -> Bool { a.rawValue < b.rawValue }
    }

    /// One pass over every folder: files still for long enough are added, batch by batch.
    public func scan() async {
        await gate.acquire()
        defer { gate.release() }
        let (folders, stopped) = state.withLock { s in (s.newer ? [] : s.folders, s.stopped) }
        // `start()` sees to it that a pass follows the look.
        guard !stopped, core.store.isLookedThrough else { return }
        dropWatches(notOf: folders)
        var again = Again.no
        for folder in folders {
            if state.withLock({ $0.stopped }) { return }
            // Before the look: what changes after it is told.
            if !rearm(folder) { again = max(again, .inAWhile) }
            let ready = look(at: folder, &again)
            var start = 0
            // Between two batches it can stop: whoever ejects the library's disk waits for this.
            while start < ready.count, !state.withLock({ $0.stopped }) {
                let batch = Array(ready[start..<min(start + Self.batch, ready.count)])
                start += Self.batch
                if !(await add(batch, from: folder)) { break }
            }
            // The library did not take them now: they are still new.
            let left = state.withLock { s in
                ready.contains { s.places[folder.id]?.files[$0.0]?.same($0.1) != true }
            }
            if left { again = max(again, .inAWhile) }
        }
        save()
        follow(again)
    }

    /// The files at the top level that are new or changed and have been still for long enough.
    private func look(at folder: Folder, _ again: inout Again) -> [(String, Seen)] {
        var info = Darwin.stat()
        // Missing or denied: the list says so; nothing is forgotten.
        guard lstat(folder.path, &info) == 0, info.st_mode & S_IFMT == S_IFDIR,
            let names = Self.names(folder.path)
        else {
            again = max(again, .inAWhile)
            return []
        }
        let now = configuration.now()
        let present = Set(names)
        var ready: [(String, Seen)] = []
        // Read for the first time (it could not be read when it was added): what is there now
        // was there before, and is not added.
        let first =
            state.withLock { $0.places[folder.id] == nil } ? Self.snapshot(folder.path) : nil
        state.withLock { s in
            guard var place = s.places[folder.id] else {
                if let first { s.places[folder.id] = Place(path: folder.path, files: first) }
                return
            }
            var growing = s.growing[folder.id] ?? [:]
            var asked: [String: Date] = [:]
            // A file that went is forgotten, so it is new again if it comes back.
            place.files = place.files.filter { present.contains($0.key) }
            growing = growing.filter { present.contains($0.key) }
            for name in names.sorted() {
                if name.hasPrefix(".") {
                    // A placeholder that was there when the folder was added is left alone.
                    if name.hasSuffix(".icloud"), name.count > 8, place.files[name] == nil {
                        let real = String(name.dropFirst().dropLast(7))
                        if Self.takes(real) {
                            configuration.download(
                                URL(filePath: folder.path).appending(path: real))
                            again = max(again, .inAWhile)
                        }
                    }
                    continue
                }
                guard Self.takes(name), let seen = Self.stat(folder.path, name) else { continue }
                if let known = place.files[name], known.same(seen), !known.isDue(at: now) {
                    continue
                }
                if Self.isPlaceholder(folder.path + "/" + name) {
                    configuration.download(URL(filePath: folder.path).appending(path: name))
                    // It mostly comes within seconds, but without a network not for days.
                    let since = s.asked[folder.id]?[name] ?? now
                    asked[name] = since
                    let late = now.timeIntervalSince(since) >= Self.downloadPatience
                    again = max(again, late ? .inAWhile : .soon)
                    continue
                }
                if let (before, since) = growing[name], before.same(seen),
                    now.timeIntervalSince(since) >= configuration.still
                {
                    ready.append((name, seen))
                } else {
                    if growing[name]?.0.same(seen) != true { growing[name] = (seen, now) }
                    again = .soon
                }
            }
            s.places[folder.id] = place
            s.growing[folder.id] = growing
            s.asked[folder.id] = asked
        }
        return ready
    }

    /// Whether the drop takes a file of this name (WATCHED_EXTENSIONS).
    static func takes(_ name: String) -> Bool {
        let lower = name.lowercased()
        if partial.contains(where: { lower.hasSuffix($0) }) { return false }
        guard let dot = lower.lastIndex(of: "."), dot != lower.startIndex else { return false }
        return API.Limits.watchedExtensions.contains(String(lower[lower.index(after: dot)...]))
    }

    /// When the file was made, which the item keeps as when it was captured.
    static func created(_ path: String) -> Date? {
        var info = Darwin.stat()
        guard lstat(path, &info) == 0, info.st_birthtimespec.tv_sec > 0 else { return nil }
        return Date(
            timeIntervalSince1970: TimeInterval(info.st_birthtimespec.tv_sec)
                + TimeInterval(info.st_birthtimespec.tv_nsec) / 1e9)
    }

    /// A file iCloud Drive has not downloaded yet (its data is not on disk).
    static func isPlaceholder(_ path: String) -> Bool {
        var info = Darwin.stat()
        guard lstat(path, &info) == 0 else { return false }
        return info.st_flags & UInt32(SF_DATALESS) != 0
    }

    /// Adds one batch as the folder's client. False when the library cannot take it now
    /// (locked): the files stay unseen and the next pass tries again.
    private func add(_ batch: [(String, Seen)], from folder: Folder) async -> Bool {
        var inputs: [API.AddInput] = []
        var sent: [(String, Seen)] = []
        var seen: [String: Seen] = [:]
        let before = state.withLock { $0.places[folder.id]?.files ?? [:] }
        func failed(_ name: String, _ file: Seen, _ reason: String) {
            let now = Seen(
                file, failedAt: configuration.now(), before: before[name],
                atLeast: configuration.rescanInterval)
            seen[name] = now
            let next = now.again == nil ? "left alone until it changes" : "to be tried again"
            log("watch \(folder.id): a file could not be added (\(reason)), \(next)")
        }
        for (name, file) in batch {
            let path = folder.path + "/" + name
            let ext = (name as NSString).pathExtension.lowercased()
            if Self.linkKinds.contains(ext) {
                let found: String?
                do { found = try Self.link(path, kind: ext) } catch {
                    failed(name, file, "error \(error.errorCode)")
                    continue
                }
                guard let url = found else {
                    seen[name] = file  // not one address: skipped without a word
                    continue
                }
                inputs.append(.url(API.AddUrlInput(url: url, expect: .link)))
            } else {
                inputs.append(
                    .file(
                        API.AddFileInput(
                            path: path, sourceTitle: front?.name(of: path),
                            capturedAt: Self.created(path))))
            }
            sent.append((name, file))
        }
        var ids: [ItemID] = []
        let delivery = await deliver(inputs, as: folder)
        for (index, (name, file)) in sent.enumerated() {
            let id: ItemID
            switch delivery.answers[index] {
            case .added(let a)?: id = a.id
            case .duplicate(let d)?: id = d.id
            case .failed(let f)?
            where f.error.details?["reason"] == .string(CollectionFile.reason):
                // Refused for what it is: it stays where it is, and nothing asks about it again.
                seen[name] = Seen(file, failed: true)
                log("watch \(folder.id): a collection saved as a file was left where it is")
                continue
            case .failed(let f)? where f.error.code != .scopeDenied:
                // Nothing else in a file is judged when it is added, so what went wrong is around
                // it: it cannot be read, the disk is full.
                failed(name, file, f.error.code.rawValue)
                continue
            case .failed?:  // not from a place it may be added from
                seen[name] = Seen(file, failed: true)
                continue
            case nil where delivery.refused.contains(index):
                seen[name] = Seen(file, failed: true)
                continue
            case nil: continue  // not taken: it stays unseen
            }
            // Changed or gone while it was read: failed, and tried again when it changes or
            // comes back.
            guard let now = Self.stat(folder.path, name), now.same(file) else {
                seen[name] = Seen(file, failed: true)
                continue
            }
            ids.append(id)
            seen[name] = file
            if folder.trash { await moveToTrash(name, file, savedAs: id, inputs[index], folder) }
        }
        state.withLock { s in
            for (name, file) in seen {
                s.places[folder.id]?.files[name] = file
                s.growing[folder.id]?[name] = nil
            }
        }
        if !ids.isEmpty {
            var unique: [ItemID] = []
            var known = Set<ItemID>()
            for id in ids where known.insert(id).inserted { unique.append(id) }
            arrived(
                Arrival(
                    folderId: folder.id, count: ids.count, itemIds: Array(unique.prefix(1000)),
                    at: configuration.now(),
                    collection: known.isSubset(of: delivery.placed) ? delivery.collection : nil))
        }
        return delivery.complete
    }

    /// Moves a file to the Mac's Trash once the library holds what it holds. The answer to its
    /// add does not say that: the item it names may be in Squurl's own Trash, or its original
    /// gone since. This file may then be the only copy, so it stays.
    private func moveToTrash(
        _ name: String, _ file: Seen, savedAs id: ItemID, _ input: API.AddInput, _ folder: Folder
    ) async {
        let held =
            if case .url(let link) = input {
                await core.store.safelyHolds(id, link: link.url)
            } else {
                await core.store.safelyHolds(id, fileAt: folder.path + "/" + name)
            }
        // Looked at once more: reading both files takes time, and this one is the person's.
        guard held, Self.stat(folder.path, name)?.same(file) == true else {
            log("watch \(folder.id): left in the folder: \(id.rawValue) does not hold it safely")
            return
        }
        do {
            try configuration.trash(URL(filePath: folder.path).appending(path: name))
        } catch {
            log("watch \(folder.id): not moved to the Trash: \(error)")
        }
    }

    /// What became of a batch, by index. An input in neither was not taken: it stays unseen.
    private struct Delivery {
        var answers: [Int: API.AddOutcome] = [:]
        /// Refused when sent alone, for what they are.
        var refused: Set<Int> = []
        /// False when the library cannot take files now.
        var complete = true
        /// Where the library put those that are `placed`.
        var collection: API.CollectionRef?
        var placed: Set<ItemID> = []
    }

    /// Sends a batch. The core refuses a request whole when one input in it is not valid (an
    /// address it does not take), so a refused one is sent again in halves, down to the input
    /// that is refused alone: only that file fails, and the others are added.
    private func deliver(_ inputs: [API.AddInput], as folder: Folder) async -> Delivery {
        var delivery = Delivery()
        var parts = inputs.isEmpty ? [] : [inputs.indices]
        var troubled = false
        while let part = parts.popLast() {
            switch await send(Array(inputs[part]), as: folder) {
            case .outcomes(let outcomes, let collection):
                troubled = false
                delivery.collection = collection
                for index in part {
                    if let outcome = outcomes[index - part.lowerBound] {
                        delivery.answers[index] = outcome
                        switch outcome {
                        case .added(let a): delivery.placed.insert(a.id)
                        case .duplicate(let d) where d.filed == true: delivery.placed.insert(d.id)
                        case .duplicate, .failed: break
                        }
                    } else {
                        delivery.refused.insert(index)
                    }
                }
            case .retry:
                delivery.complete = false
                return delivery
            case .refused where part.count > 1:
                let middle = part.lowerBound + part.count / 2
                parts += [middle..<part.upperBound, part.lowerBound..<middle]
            case .refused(let reason, invalid: true):
                log("watch \(folder.id): the add was refused: \(reason)")
                delivery.refused.insert(part.lowerBound)
            case .refused(let reason, invalid: false):
                // No fault of the file's, so it is not marked and the next pass tries it again.
                // Two in a row: the trouble is the library's, and the pass ends here.
                log("watch \(folder.id): the add was refused, to be tried again: \(reason)")
                if troubled {
                    delivery.complete = false
                    return delivery
                }
                troubled = true
            }
        }
        return delivery
    }

    private enum Sent {
        case outcomes([Int: API.AddOutcome], API.CollectionRef?)
        case retry
        /// `invalid`: something in the request is not what the core takes.
        case refused(String, invalid: Bool)
    }

    private func send(_ inputs: [API.AddInput], as folder: Folder) async -> Sent {
        let session: Session
        do {
            session = try await core.openSession(
                id: folder.client.id, name: folder.client.name, kind: folder.client.kind,
                scopes: folder.client.scopes,
                options: SessionOptions(
                    allowedCommands: [API.Commands.ItemsAdd.info.name],
                    fileRoots: [URL(filePath: folder.path, directoryHint: .isDirectory)],
                    filesWhatIsThere: folder.isPhone))
        } catch {
            return .retry
        }
        defer { session.close() }
        let request = API.RequestEnvelope(
            v: 1, id: "watch-\(folder.id)", command: API.Commands.ItemsAdd.info.name,
            params: API.ItemsAddParams(inputs: inputs))
        guard let body = try? APICoders.encoder().encode(request) else {
            return .refused("the request does not encode", invalid: true)
        }
        let response = await session.handle(body)
        switch try? APICoders.decoder().decode(
            API.ResponseEnvelope<API.ItemsAddResult>.self, from: response)
        {
        case .ok(let ok)?:
            var outcomes: [Int: API.AddOutcome] = [:]
            for outcome in ok.result.outcomes {
                switch outcome {
                case .added(let a): outcomes[a.index] = outcome
                case .duplicate(let d): outcomes[d.index] = outcome
                case .failed(let f): outcomes[f.index] = outcome
                }
            }
            return .outcomes(outcomes, ok.result.collection)
        case .error(let error)?:
            if error.error.code == .libraryLocked || error.error.retryable == true { return .retry }
            return .refused(error.error.code.rawValue, invalid: error.error.code == .invalid)
        case nil:
            return .refused("the answer could not be read", invalid: false)
        }
    }

    // MARK: Links

    /// The one http or https address a `.webloc`, `.url` or `.txt` file holds, or nil. Throws when
    /// the file cannot be read now.
    static func link(_ path: String, kind: String) throws(POSIXError) -> String? {
        guard let data = try read(path, max: kind == "txt" ? maxLinkFileBytes : 64 * 1024) else {
            return nil
        }
        let candidate: String?
        switch kind {
        case "webloc":
            let plist = try? PropertyListSerialization.propertyList(from: data, format: nil)
            candidate = (plist as? [String: Any])?["URL"] as? String
        case "url":
            let text = String(decoding: data, as: UTF8.self)
            candidate =
                text.split(whereSeparator: \.isNewline).lazy.compactMap { line in
                    let trimmed = line.trimmingCharacters(in: .whitespaces)
                    guard trimmed.lowercased().hasPrefix("url=") else { return nil }
                    return String(trimmed.dropFirst(4))
                }.first
        default:
            candidate = String(data: data, encoding: .utf8)
        }
        guard let address = candidate?.trimmingCharacters(in: .whitespacesAndNewlines),
            isHTTPAddress(address)
        else { return nil }
        return address
    }

    /// As the contract's `HttpUrl`: http or https, a host, no space or control character.
    static func isHTTPAddress(_ s: String) -> Bool {
        guard s.utf16.count <= 4096, s.hasPrefix("http://") || s.hasPrefix("https://") else {
            return false
        }
        let rest = s[s.index(after: s.firstIndex(of: ":")!)...].dropFirst(2)
        let host = rest.prefix { !"/?#".contains($0) }
        guard !host.isEmpty, !host.contains("\\") else { return false }
        let banned = s.unicodeScalars.contains {
            $0.value <= 0x20 || (0x7F...0x9F).contains($0.value) || $0.value == 0x2028
                || $0.value == 0x2029
        }
        guard !banned, let url = URL(string: s), url.host() != nil else { return false }
        return true
    }

    /// At most `max` bytes of a regular file, or nil when it is larger or no such file. Throws when
    /// it cannot be read now.
    static func read(_ path: String, max: Int) throws(POSIXError) -> Data? {
        func failure() -> POSIXError { POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO) }
        let fd = open(path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        guard fd >= 0 else { throw failure() }
        defer { close(fd) }
        var info = Darwin.stat()
        guard fstat(fd, &info) == 0 else { throw failure() }
        guard info.st_mode & S_IFMT == S_IFREG, info.st_size <= max else { return nil }
        var buffer = [UInt8](repeating: 0, count: max + 1)
        let n = buffer.withUnsafeMutableBytes { Darwin.read(fd, $0.baseAddress, $0.count) }
        guard n >= 0 else { throw failure() }
        return n <= max ? Data(buffer[0..<n]) : nil
    }

    // MARK: Watching

    /// Watches the folder, or watches anew when the folder at the path is no longer the one
    /// watched. False when a change may go untold: the watch has only begun, the folder is not
    /// there or cannot be read, or it lies on another machine, which others change too.
    private func rearm(_ folder: Folder) -> Bool {
        guard configuration.watch else { return false }
        var info = Darwin.stat()
        guard lstat(folder.path, &info) == 0, info.st_mode & S_IFMT == S_IFDIR,
            access(folder.path, R_OK) == 0
        else {
            state.withLock { $0.watches.removeValue(forKey: folder.id) }?.events.stop()
            return false
        }
        let node = [UInt64(UInt32(bitPattern: info.st_dev)), UInt64(info.st_ino)]
        let (current, kick) = state.withLock { ($0.watches[folder.id]?.node, $0.kick) }
        guard let kick else { return false }
        if current != node {
            let top = FolderEvents.resolved(folder.path)
            let events = FolderEvents(folder.path) { changes in
                if changes.contains(where: { Self.concerns($0, top) }) { kick.yield() }
            }
            guard let events else { return false }
            let replaced = state.withLock { s -> FolderEvents? in
                guard !s.stopped else { return events }
                defer { s.watches[folder.id] = (node, events) }
                return s.watches[folder.id]?.events
            }
            replaced?.stop()
            return false
        }
        var volume = statfs()
        return statfs(folder.path, &volume) == 0 && volume.f_flags & UInt32(MNT_LOCAL) != 0
    }

    /// Whether a change is about the folder itself or a file directly in it, the only ones looked
    /// at: what goes on in the folders inside `top` is none of its business. A path that does not
    /// read as one inside may be the same place written otherwise, and is worth a look.
    static func concerns(_ change: FolderEvents.Change, _ top: String) -> Bool {
        guard !change.losesTrack, change.path.hasPrefix(top + "/") else { return true }
        return !change.path.dropFirst(top.count + 1).contains("/")
    }

    /// Folders no longer listed lose their watch.
    private func dropWatches(notOf folders: [Folder]) {
        let listed = Set(folders.map(\.id))
        let gone = state.withLock { s in
            s.watches.keys.filter { !listed.contains($0) }
                .compactMap { s.watches.removeValue(forKey: $0)?.events }
        }
        for events in gone { events.stop() }
    }

    /// Plans the pass after this one, if one has to come unasked, in place of any planned before.
    private func follow(_ again: Again) {
        let unasked: Duration? =
            switch again {
            case .no: nil
            case .inAWhile: configuration.rescanInterval
            case .soon: .seconds(configuration.still)
            }
        let next = state.withLock { s in
            s.places.values.flatMap { $0.files.values.compactMap(\.again) }.min()
        }
        // One that is due and was not tried (its folder is not there) waits as its folder does.
        let due = next.map {
            let wait = min($0 - Self.millis(configuration.now()), Self.longestWait)
            return max(configuration.rescanInterval, .milliseconds(wait))
        }
        let wait = [unasked, due].compactMap { $0 }.min()
        state.withLock { s in
            s.nudge?.cancel()
            s.nudge = nil
            guard let wait, let kick = s.kick, !s.stopped else { return }
            s.nudge = Task {
                try? await Task.sleep(for: wait)
                if !Task.isCancelled { kick.yield() }
            }
        }
    }

    // MARK: The state file

    enum Loaded {
        case places([String: Place])
        case newer
        case unusable(String)
    }

    /// `{"v":1,"folders":{<id>:{"path","files":{<name>:{"inode","size","modified","failed"?,
    /// "since"?,"again"?}}}}}`
    static func load(_ file: URL) -> Loaded {
        let fd = open(
            file.path(percentEncoded: false), O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        if fd < 0 {
            return errno == ENOENT ? .places([:]) : .unusable("cannot be opened (\(errno))")
        }
        close(fd)
        guard let data = try? read(file.path(percentEncoded: false), max: maxStateBytes),
            JSONGuard.check(data, maxBytes: maxStateBytes) == nil
        else { return .unusable("not a file of a bounded size") }
        struct Version: Decodable { var v: Int }
        guard let version = try? JSONDecoder().decode(Version.self, from: data) else {
            return .unusable("malformed")
        }
        if version.v > Self.version { return .newer }
        guard version.v == Self.version,
            let stored = try? JSONDecoder().decode(Stored.self, from: data)
        else { return .unusable("malformed") }
        return .places(stored.folders)
    }

    /// Writes the state file when it does not hold what was seen already.
    private func save() {
        let (places, saved, newer) = state.withLock { ($0.places, $0.saved, $0.newer) }
        guard !newer, places != saved else { return }
        guard Self.write(places, to: configuration.stateFile) else {
            log("watch-state.json cannot be written")
            return
        }
        state.withLock { $0.saved = places }
    }

    /// Writes the state file whole, a new 0600 file renamed into place.
    private static func write(_ places: [String: Place], to file: URL) -> Bool {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        guard let data = try? encoder.encode(Stored(v: version, folders: places)) else {
            return false
        }
        let target = file.path(percentEncoded: false)
        let temp = target + ".\(UUID().uuidString).tmp"
        let fd = open(temp, O_CREAT | O_EXCL | O_NOFOLLOW | O_WRONLY | O_CLOEXEC, 0o600)
        guard fd >= 0 else { return false }
        let written = data.withUnsafeBytes { Darwin.write(fd, $0.baseAddress, $0.count) }
        let synced = fsync(fd) == 0
        close(fd)
        guard written == data.count, synced, rename(temp, target) == 0 else {
            unlink(temp)
            return false
        }
        return true
    }

    /// Notes what lies in the folders that are new to the state file, while no library is open and so
    /// nobody watches. Without it the first look at a folder that was added meanwhile would take all
    /// that came into it since for what had been there before, and add none of it.
    public static func note(
        _ folders: [Folder], in file: URL, log: (String) -> Void = { _ in }
    ) {
        guard case .places(let before) = load(file) else { return }
        var places = before
        for folder in folders where places[folder.id]?.path != folder.path {
            places[folder.id] = snapshot(folder.path).map { Place(path: folder.path, files: $0) }
        }
        guard places != before, !write(places, to: file) else { return }
        log("watch-state.json cannot be written")
    }
}

extension FolderWatcher.Seen {
    init(_ seen: Self, failed: Bool) {
        self = seen
        (self.failed, since, again) = (failed ? true : nil, nil, nil)
    }

    /// `seen` after it failed for a reason that can pass, when `before` is what was known of it.
    init(_ seen: Self, failedAt now: Date, before: Self?, atLeast: Duration) {
        self.init(seen, failed: true)
        let now = FolderWatcher.millis(now)
        var began = before.flatMap { $0.same(seen) ? $0.since : nil } ?? now
        if began > now { began = now }  // the clock was set back
        guard now - began < FolderWatcher.patience else { return }
        since = began
        let least = Int64(atLeast / .milliseconds(1))
        again = now + min(max(now - began, least), FolderWatcher.longestWait)
    }
}
