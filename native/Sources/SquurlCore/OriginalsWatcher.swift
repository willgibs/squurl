import CoreServices
import Darwin
import Foundation
import SquurlIngest
import SquurlModels
import SquurlStore
import Synchronization

/// Notices, while the core runs, a library original removed, moved, put back or replaced
/// outside Squurl (in Finder, by another program), and says so the way clients already listen:
/// `media.ready` naming the save. Gone: no variant (clients ask `items.media`, which looks at
/// the disk on every call, and find it missing). Back with the same bytes: `original`, as a
/// put-back says it. Other bytes in its place: the save is matched by them from then on
/// (`LibraryStore.readOriginal`), its previews are made again from the new file, and ingest's own
/// `media.ready` follows. So the app, agents and the command line see one truth, from the same
/// command.
///
/// FSEvents on `originals/` only, file events coalesced over `latency`: nothing runs while the
/// folder does not change. The core's own writes there (adds, put-backs, deletes for good) come
/// through too and are told apart by the item's row: a pending item is ingest's own, a deleted
/// row has nothing to say, and a file older than its thumbnail is the one the previews show.
final class OriginalsWatcher: Sendable {
    struct Change: Sendable, Hashable {
        /// Absolute, as FSEvents gives it (links resolved).
        var path: String
        var flags: FSEventStreamEventFlags
    }

    /// How long FSEvents gathers changes before it hands them over.
    static let latency: TimeInterval = 0.5

    /// Saves this watcher found gone and has not yet seen come back.
    private let gone = Mutex<Set<ItemID>>([])
    private let running = Mutex<Running?>(nil)
    private let queue = DispatchQueue(label: "com.squurl.core.originals", qos: .utility)

    private struct Running: @unchecked Sendable {
        let stream: FSEventStreamRef
        let sink: Unmanaged<Sink>
        let task: Task<Void, Never>
        let continuation: AsyncStream<[Change]>.Continuation
    }

    private final class Sink: Sendable {
        let send: @Sendable ([Change]) -> Void
        init(_ send: @escaping @Sendable ([Change]) -> Void) { self.send = send }
    }

    /// Starts watching `folder`; `handle` gets each batch, one at a time, with the folder's
    /// resolved path. Does nothing when already watching or when FSEvents refuses the folder.
    func start(
        _ folder: URL, handle: @escaping @Sendable (_ batch: [Change], _ root: String) async -> Void
    ) {
        guard running.withLock({ $0 == nil }) else { return }
        let root = Self.resolved(folder.path)
        let (batches, continuation) = AsyncStream.makeStream(of: [Change].self)
        let task = Task.detached(priority: .utility) {
            for await batch in batches {
                guard !Task.isCancelled else { return }
                await handle(batch, root)
            }
        }
        let sink = Unmanaged.passRetained(Sink { continuation.yield($0) })
        var context = FSEventStreamContext(
            version: 0, info: sink.toOpaque(), retain: nil, release: nil, copyDescription: nil)
        let flags =
            kFSEventStreamCreateFlagUseCFTypes | kFSEventStreamCreateFlagFileEvents
            | kFSEventStreamCreateFlagWatchRoot
        guard
            let stream = FSEventStreamCreate(
                nil, Self.callback, &context, [root] as CFArray,
                FSEventStreamEventId(kFSEventStreamEventIdSinceNow), Self.latency,
                FSEventStreamCreateFlags(flags))
        else {
            sink.release()
            continuation.finish()
            return
        }
        FSEventStreamSetDispatchQueue(stream, queue)
        guard FSEventStreamStart(stream) else {
            FSEventStreamInvalidate(stream)
            FSEventStreamRelease(stream)
            sink.release()
            continuation.finish()
            return
        }
        running.withLock {
            $0 = Running(stream: stream, sink: sink, task: task, continuation: continuation)
        }
    }

    /// Stops watching; returns once no batch is being handled. A batch in hand stops between
    /// saves.
    func stop() async {
        guard
            let r = running.withLock({ r -> Running? in
                defer { r = nil }
                return r
            })
        else { return }
        FSEventStreamStop(r.stream)
        FSEventStreamInvalidate(r.stream)
        FSEventStreamRelease(r.stream)
        // After any callback already on the queue.
        queue.async { r.sink.release() }
        r.continuation.finish()
        r.task.cancel()
        await r.task.value
    }

    private static let callback: FSEventStreamCallback = { _, info, count, paths, flags, _ in
        guard let info else { return }
        let sink = Unmanaged<Sink>.fromOpaque(info).takeUnretainedValue()
        let names = Unmanaged<NSArray>.fromOpaque(paths).takeUnretainedValue() as? [String] ?? []
        var changes: [Change] = []
        for index in 0..<min(count, names.count) {
            changes.append(Change(path: names[index], flags: flags[index]))
        }
        if !changes.isEmpty { sink.send(changes) }
    }

    /// The path with every link resolved, as FSEvents reports it (`/private/var`, not `/var`).
    static func resolved(_ path: String) -> String {
        guard let real = realpath(path, nil) else { return path }
        defer { free(real) }
        return String(cString: real)
    }

    // MARK: What a batch names

    /// The saves a batch may touch: by file name, by a folder moved or removed whole, or every
    /// save with a file when FSEvents lost track (it then asks for a rescan).
    enum Named: Equatable {
        case items([ItemID], folders: [String])
        case everything
    }

    private static func has(_ flags: FSEventStreamEventFlags, _ flag: Int) -> Bool {
        flags & FSEventStreamEventFlags(flag) != 0
    }

    static func named(_ batch: [Change], root: String) -> Named {
        let rescan = [
            kFSEventStreamEventFlagMustScanSubDirs, kFSEventStreamEventFlagUserDropped,
            kFSEventStreamEventFlagKernelDropped, kFSEventStreamEventFlagRootChanged,
            kFSEventStreamEventFlagUnmount,
        ]
        // Names and contents; a change only to extended attributes, owner or Finder info is
        // the same file.
        let content = [
            kFSEventStreamEventFlagItemCreated, kFSEventStreamEventFlagItemRemoved,
            kFSEventStreamEventFlagItemRenamed, kFSEventStreamEventFlagItemModified,
            kFSEventStreamEventFlagItemCloned,
        ]
        var ids: [ItemID] = []
        var seen = Set<ItemID>()
        var folders: [String] = []
        for change in batch {
            if rescan.contains(where: { has(change.flags, $0) }) { return .everything }
            guard content.contains(where: { has(change.flags, $0) }) else { continue }
            guard change.path.hasPrefix(root + "/") else {
                // The folder itself, or a path outside it: look at everything.
                return .everything
            }
            let relative = "originals/" + change.path.dropFirst(root.count + 1)
            if has(change.flags, kFSEventStreamEventFlagItemIsDir) {
                if !folders.contains(relative) { folders.append(relative) }
            } else if let id = LibraryStore.itemID(ofOriginal: relative),
                seen.insert(id).inserted
            {
                ids.append(id)
            }
        }
        return .items(ids, folders: folders)
    }

    // MARK: Gone and back

    /// Notes `id` gone; true the first time since it was last seen there.
    func markGone(_ id: ItemID) -> Bool { gone.withLock { $0.insert(id).inserted } }
    /// Notes `id` there; true when it had been found gone.
    func markThere(_ id: ItemID) -> Bool { gone.withLock { $0.remove(id) != nil } }
}

extension Core {
    /// What one save's original is now, as `originalsChanged` found it.
    enum OriginalOnDisk: Equatable {
        case unchanged
        case left
        case back
        case replaced
    }

    /// Looks at every save a batch of changes under `originals/` may touch and says what it
    /// found: gone and back in `media.ready`, other bytes by making the previews again.
    func originalsChanged(_ batch: [OriginalsWatcher.Change], root: String) async {
        var ids: [ItemID] = []
        switch OriginalsWatcher.named(batch, root: root) {
        case .everything:
            var after: ItemID?
            while let page = try? await store.itemIDsWithFiles(after: after, limit: 1000),
                let last = page.last
            {
                ids += page
                after = last
            }
        case .items(let named, let folders):
            var seen = Set(named)
            ids = named
            for folder in folders {
                for id in (try? await store.itemIDs(withOriginalsBelow: folder)) ?? []
                where seen.insert(id).inserted {
                    ids.append(id)
                }
            }
        }
        var left: [ItemID] = []
        var back: [ItemID] = []
        var replaced: [ItemID] = []
        for id in ids {
            if Task.isCancelled { return }
            switch await originalOnDisk(id) {
            case .unchanged: break
            case .left: left.append(id)
            case .back: back.append(id)
            case .replaced: replaced.append(id)
            }
        }
        // Well under the event's 1000, with room for ingest's own ids gathered alongside.
        for start in stride(from: 0, to: left.count, by: 500) {
            let chunk = Array(left[start..<min(start + 500, left.count)])
            for event in mediaAnnouncer.left(chunk) { announcer.mediaReady(event) }
        }
        for start in stride(from: 0, to: back.count, by: 500) {
            let chunk = Array(back[start..<min(start + 500, back.count)])
            if let event = mediaAnnouncer.restored(chunk) { announcer.mediaReady(event) }
        }
        await remakePreviews(ofReplaced: replaced)
    }

    /// Makes the previews of saves whose original holds other bytes now again, from the file.
    func remakePreviews(ofReplaced ids: [ItemID]) async {
        guard !ids.isEmpty else { return }
        do { try await ingest.regenerate(ids) } catch {
            log("making previews of replaced originals again failed: \(error)")
        }
    }

    /// One save's original against what was saved: gone, back after it was gone, other bytes in
    /// its place, or as it was. Reads the whole file only when its size matches and it is newer
    /// than its thumbnail, or was gone.
    func originalOnDisk(_ id: ItemID) async -> OriginalOnDisk {
        guard let target = try? await store.ingestTarget(id), target.originalURL != nil,
            let stored = try? await store.storedOriginal(id)
        else {
            // Deleted for good, or never kept as a file: nothing to say.
            _ = originals.markThere(id)
            return .unchanged
        }
        let locator = MediaLocator(store: store)
        // The same test `items.media` makes.
        guard let file = await locator.locate(id, .original) else {
            return originals.markGone(id) ? .left : .unchanged
        }
        let wasGone = originals.markThere(id)
        // Still being read by ingest, which says so itself when it is done.
        if target.state == .pending { return wasGone ? .back : .unchanged }
        guard let facts = Self.facts(file) else { return .unchanged }
        if let size = stored.byteSize, facts.size != size {
            _ = try? await store.readOriginal(id)
            return .replaced
        }
        let thumbnail = await locator.locate(id, .thumb256).flatMap(Self.facts)
        let newer = thumbnail.map { facts.changed > $0.modified } ?? false
        guard wasGone || newer else { return .unchanged }
        guard case .holds(let now)? = try? await store.readOriginal(id) else { return .unchanged }
        // A save without a SHA-256 holds what another one does: what it held is not known.
        return now == stored.sha256 ? .back : .replaced
    }

    private struct FileFacts {
        var size: Int64
        /// When the file's name or contents last changed (`st_ctime`): a file renamed or
        /// copied into place is newer than the previews made before.
        var changed: timespec
        var modified: timespec
    }

    private static func facts(_ url: URL) -> FileFacts? {
        var info = Darwin.stat()
        guard stat(url.path, &info) == 0 else { return nil }
        return FileFacts(
            size: info.st_size, changed: info.st_ctimespec, modified: info.st_mtimespec)
    }
}

extension timespec {
    fileprivate static func > (a: timespec, b: timespec) -> Bool {
        a.tv_sec != b.tv_sec ? a.tv_sec > b.tv_sec : a.tv_nsec > b.tv_nsec
    }
}
