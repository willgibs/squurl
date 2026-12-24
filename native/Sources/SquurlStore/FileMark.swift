import Darwin
import Foundation

/// A file's size and when it was last written: what the disk says of it without the file being
/// opened.
public struct FileMark: Sendable, Hashable {
    public var byteSize: Int64
    /// Milliseconds since 1970.
    public var modified: Int64

    public init(byteSize: Int64, modified: Int64) {
        self.byteSize = byteSize
        self.modified = modified
    }

    init(_ info: stat) {
        self.init(byteSize: Int64(info.st_size), modified: Self.millis(info.st_mtimespec))
    }

    static func millis(_ time: timespec) -> Int64 {
        Int64(time.tv_sec) * 1000 + Int64(time.tv_nsec) / 1_000_000
    }

    /// Whether a file that had this mark, and has `now`, was not written since. A drive that keeps
    /// coarser dates rounds them down, by two seconds at most (FAT); a file written since is newer.
    func isStill(_ now: FileMark) -> Bool {
        byteSize == now.byteSize && (0..<2000).contains(modified - now.modified)
    }
}

/// What a look at a path says, with nothing opened.
struct FileLook: Sendable {
    var mark: FileMark
    /// When anything of the file changed last: its name, its rights, where it lies.
    var changed: Int64
    /// iCloud has taken its contents off this Mac: reading it would bring them back.
    var isAway: Bool

    init(_ info: stat) {
        mark = FileMark(info)
        changed = FileMark.millis(info.st_ctimespec)
        isAway = info.st_flags & UInt32(SF_DATALESS) != 0
    }

    /// The regular file at `path`, a link there not followed; nil when there is none.
    static func at(_ path: String) -> FileLook? {
        var info = stat()
        guard lstat(path, &info) == 0, info.st_mode & S_IFMT == S_IFREG else { return nil }
        return FileLook(info)
    }
}

/// Runs `body` so that nothing it opens or reads on this thread is brought back from iCloud: that
/// fails instead (`EDEADLK`).
public func withoutDownloading<T>(_ body: () throws -> T) rethrows -> T {
    let kind = IOPOL_TYPE_VFS_MATERIALIZE_DATALESS_FILES
    let before = getiopolicy_np(kind, IOPOL_SCOPE_THREAD)
    _ = setiopolicy_np(kind, IOPOL_SCOPE_THREAD, IOPOL_MATERIALIZE_DATALESS_FILES_OFF)
    defer {
        _ = setiopolicy_np(
            kind, IOPOL_SCOPE_THREAD,
            before < 0 ? IOPOL_MATERIALIZE_DATALESS_FILES_DEFAULT : before)
    }
    return try body()
}
