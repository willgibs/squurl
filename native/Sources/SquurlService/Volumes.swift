import Darwin
@preconcurrency import DiskArbitration
import Foundation

/// A disk that is connected and mounted.
public struct Volume: Hashable, Sendable {
    /// The volume's own number, which stays the same wherever it is mounted. Some have none.
    public var uuid: String?
    /// As Finder shows it.
    public var name: String
    /// Where it is mounted, without a slash at its end but for "/".
    public var top: String
    /// The person's home folder is on it.
    public var own: Bool

    public init(uuid: String?, name: String, top: String, own: Bool) {
        self.uuid = uuid
        self.name = name
        self.top = top
        self.own = own
    }

    /// The part of `path` below the volume's top, for a path with its links resolved.
    func below(_ path: String) -> String {
        guard !own, top != "/", path.hasPrefix(top + "/") else { return path }
        return String(path.dropFirst(top.count + 1))
    }
}

/// The disks of this Mac, and what becomes of them. A stand-in in tests, which never connect,
/// mount or eject anything.
public protocol Volumes: Sendable {
    /// Those that are there now, the person's own among them.
    func all() -> [Volume]
    /// The one that holds what lies at `path`, with its links resolved. Nil when nothing is there.
    func volume(of path: String) -> Volume?
    /// Tells `watcher` from now on, for as long as what this returns is kept.
    func watch(_ watcher: any VolumeWatcher) -> any Sendable
}

public protocol VolumeWatcher: AnyObject, Sendable {
    /// A disk came, went, or is mounted somewhere else.
    func volumesChanged()
    /// macOS is about to take the disk at `top` away, because somebody asked for it. Returns once
    /// nothing of it is held open, or after a while all the same. Not on the main thread.
    func letGo(of top: String)
}

/// Without the slash at its end.
func trimmed(_ path: String) -> String {
    path.count > 1 && path.hasSuffix("/") ? String(path.dropLast()) : path
}

/// The real ones.
public final class SystemVolumes: Volumes {
    private let home: String

    public init(home: URL = FileManager.default.homeDirectoryForCurrentUser) {
        self.home = home.path(percentEncoded: false)
    }

    private static let keys: Set<URLResourceKey> = [
        .volumeUUIDStringKey, .volumeLocalizedNameKey, .volumeNameKey,
    ]

    public func all() -> [Volume] {
        let tops =
            FileManager.default.mountedVolumeURLs(
                includingResourceValuesForKeys: Array(Self.keys), options: [.skipHiddenVolumes])
            ?? []
        return own.map { own in
            [own]
                + tops.compactMap { url in
                    let top = trimmed(url.path(percentEncoded: false))
                    return top == "/" || Self.device(top) == Self.device(home)
                        ? nil : Self.volume(at: top, own: false)
                }
        } ?? []
    }

    public func volume(of path: String) -> Volume? {
        var disk = statfs()
        guard statfs(path, &disk) == 0 else { return nil }
        if Self.device(path) == Self.device(home) { return own }
        return Self.volume(at: Self.mountPoint(disk), own: false)
    }

    /// macOS keeps the home folder on a volume of its own beside the one it starts from, and shows
    /// the two as one disk with the first one's name.
    private var own: Volume? {
        guard let here = Self.volume(at: home, own: true) else { return nil }
        let start = Self.volume(at: "/", own: true)
        return Volume(uuid: here.uuid, name: start?.name ?? here.name, top: "/", own: true)
    }

    private static func device(_ path: String) -> dev_t? {
        var info = stat()
        return stat(path, &info) == 0 ? info.st_dev : nil
    }

    private static func mountPoint(_ disk: statfs) -> String {
        withUnsafeBytes(of: disk.f_mntonname) { raw in
            String(decoding: raw.prefix { $0 != 0 }, as: UTF8.self)
        }
    }

    private static func volume(at top: String, own: Bool) -> Volume? {
        // A new URL each time: one that was asked before goes on giving its first answer.
        guard let values = try? URL(filePath: top).resourceValues(forKeys: keys) else {
            return nil
        }
        let name = values.volumeLocalizedName ?? values.volumeName ?? ""
        return Volume(
            uuid: values.volumeUUIDString,
            name: name.isEmpty ? (top as NSString).lastPathComponent : name, top: top, own: own)
    }

    public func watch(_ watcher: any VolumeWatcher) -> any Sendable { Watch(watcher) }

    /// Disk Arbitration's callbacks, on a queue of their own.
    private final class Watch: Sendable {
        private let queue = DispatchQueue(label: "com.squurl.volumes", qos: .userInitiated)
        /// Only ever touched on `queue`, but for its making and its end.
        private nonisolated(unsafe) let session: DASession?
        private let box: Unmanaged<Box>

        /// What a callback of C is given: it holds the watcher weakly.
        final class Box: Sendable {
            private nonisolated(unsafe) weak var watcher: (any VolumeWatcher)?
            init(_ watcher: any VolumeWatcher) { self.watcher = watcher }
            func changed() { watcher?.volumesChanged() }
            func letGo(of top: String) { watcher?.letGo(of: top) }

            static func of(_ context: UnsafeMutableRawPointer?) -> Box? {
                context.map { Unmanaged<Box>.fromOpaque($0).takeUnretainedValue() }
            }
        }

        init(_ watcher: any VolumeWatcher) {
            box = Unmanaged.passRetained(Box(watcher))
            session = DASessionCreate(kCFAllocatorDefault)
            guard let session else { return }
            let context = box.toOpaque()
            let mountable = kDADiskDescriptionMatchVolumeMountable.takeUnretainedValue()
            DARegisterDiskDescriptionChangedCallback(
                session, mountable, kDADiskDescriptionWatchVolumePath.takeUnretainedValue(),
                { _, _, context in Box.of(context)?.changed() }, context)
            DARegisterDiskAppearedCallback(
                session, mountable, { _, context in Box.of(context)?.changed() }, context)
            DARegisterDiskDisappearedCallback(
                session, mountable, { _, context in Box.of(context)?.changed() }, context)
            DARegisterDiskUnmountApprovalCallback(
                session, mountable,
                { disk, context in
                    let facts = DADiskCopyDescription(disk) as? [CFString: Any]
                    if let top = facts?[kDADiskDescriptionVolumePathKey] as? URL {
                        Box.of(context)?.letGo(
                            of: trimmed(top.path(percentEncoded: false)))
                    }
                    // Squurl never keeps a disk from going.
                    return nil
                }, context)
            DASessionSetDispatchQueue(session, queue)
        }

        deinit {
            if let session { DASessionSetDispatchQueue(session, nil) }
            // A callback that runs just now is through with the box before it goes.
            queue.async { [box] in box.release() }
        }
    }
}
