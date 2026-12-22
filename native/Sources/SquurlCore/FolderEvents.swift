import CoreServices
import Foundation
import Synchronization

/// What happens in a folder, however deep, as FSEvents tells it: names that come and go, and files
/// written in place, which a watch on the folder alone says nothing about. Nothing runs while the
/// folder does not change.
final class FolderEvents: Sendable {
    struct Change: Sendable, Hashable {
        /// Absolute, as FSEvents gives it (links resolved).
        var path: String
        var flags: FSEventStreamEventFlags

        func has(_ flag: Int) -> Bool { flags & FSEventStreamEventFlags(flag) != 0 }

        /// FSEvents lost track, or the folder itself came, went or moved: what is in it has to be
        /// looked at anew.
        var losesTrack: Bool {
            [
                kFSEventStreamEventFlagMustScanSubDirs, kFSEventStreamEventFlagUserDropped,
                kFSEventStreamEventFlagKernelDropped, kFSEventStreamEventFlagRootChanged,
                kFSEventStreamEventFlagUnmount,
            ].contains(where: has)
        }

        /// A name or what a file holds changed; not only its extended attributes, owner or Finder
        /// information.
        var changesContent: Bool {
            [
                kFSEventStreamEventFlagItemCreated, kFSEventStreamEventFlagItemRemoved,
                kFSEventStreamEventFlagItemRenamed, kFSEventStreamEventFlagItemModified,
                kFSEventStreamEventFlagItemCloned,
            ].contains(where: has)
        }
    }

    /// How long FSEvents gathers changes before it hands them over.
    static let latency: TimeInterval = 0.5

    /// The folder's path with every link resolved, which the changes' paths begin with.
    let root: String
    private let queue = DispatchQueue(label: "com.squurl.core.folder-events", qos: .utility)
    private let running = Mutex<Running?>(nil)

    private struct Running: @unchecked Sendable {
        let stream: FSEventStreamRef
        let sink: Unmanaged<Sink>
    }

    private final class Sink: Sendable {
        let send: @Sendable ([Change]) -> Void
        init(_ send: @escaping @Sendable ([Change]) -> Void) { self.send = send }
    }

    /// Watches until `stop()` or its release; `handle` gets each batch on a queue of this
    /// watcher's own. Nil when FSEvents refuses the folder.
    init?(_ folder: String, handle: @escaping @Sendable ([Change]) -> Void) {
        root = Self.resolved(folder)
        let sink = Unmanaged.passRetained(Sink(handle))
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
            return nil
        }
        FSEventStreamSetDispatchQueue(stream, queue)
        guard FSEventStreamStart(stream) else {
            FSEventStreamInvalidate(stream)
            FSEventStreamRelease(stream)
            sink.release()
            return nil
        }
        let started = Running(stream: stream, sink: sink)
        running.withLock { $0 = started }
    }

    deinit { stop() }

    /// No batch begins after this; one being handled on the queue may still end.
    func stop() {
        let stopped = running.withLock { running in
            defer { running = nil }
            return running
        }
        guard let stopped else { return }
        FSEventStreamStop(stopped.stream)
        FSEventStreamInvalidate(stopped.stream)
        FSEventStreamRelease(stopped.stream)
        // After any callback already on the queue.
        queue.async { stopped.sink.release() }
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
}
