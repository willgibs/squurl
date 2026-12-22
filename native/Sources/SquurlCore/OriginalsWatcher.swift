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
    typealias Change = FolderEvents.Change

    /// Saves this watcher found gone and has not yet seen come back.
    private let gone = Mutex<Set<ItemID>>([])
    private let running = Mutex<Running?>(nil)

    private struct Running {
        let events: FolderEvents
        let task: Task<Void, Never>
        let continuation: AsyncStream<[Change]>.Continuation
    }

    /// Starts watching `folder`; `handle` gets each batch, one at a time, with the folder's
    /// resolved path. Does nothing when already watching or when FSEvents refuses the folder.
    func start(
        _ folder: URL, handle: @escaping @Sendable (_ batch: [Change], _ root: String) async -> Void
    ) {
        guard running.withLock({ $0 == nil }) else { return }
        let (batches, continuation) = AsyncStream.makeStream(of: [Change].self)
        guard let events = FolderEvents(folder.path, handle: { continuation.yield($0) }) else {
            continuation.finish()
            return
        }
        let root = events.root
        let task = Task.detached(priority: .utility) {
            for await batch in batches {
                guard !Task.isCancelled else { return }
                await handle(batch, root)
            }
        }
        running.withLock { $0 = Running(events: events, task: task, continuation: continuation) }
    }

    /// Stops watching; returns once no batch is being handled. A batch in hand stops between
    /// saves.
    func stop() async {
        let stopped = running.withLock { running in
            defer { running = nil }
            return running
        }
        guard let stopped else { return }
        stopped.events.stop()
        stopped.continuation.finish()
        stopped.task.cancel()
        await stopped.task.value
    }

    // MARK: What a batch names

    /// The saves a batch may touch: by file name, by a folder moved or removed whole, or every
    /// save with a file when FSEvents lost track (it then asks for a rescan).
    enum Named: Equatable {
        case items([ItemID], folders: [String])
        case everything
    }

    static func named(_ batch: [Change], root: String) -> Named {
        var ids: [ItemID] = []
        var seen = Set<ItemID>()
        var folders: [String] = []
        for change in batch {
            if change.losesTrack { return .everything }
            guard change.changesContent else { continue }
            guard change.path.hasPrefix(root + "/") else {
                // The folder itself, or a path outside it: look at everything.
                return .everything
            }
            let relative = "originals/" + change.path.dropFirst(root.count + 1)
            if change.has(kFSEventStreamEventFlagItemIsDir) {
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
