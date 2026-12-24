import Darwin
import Foundation

/// Reads a file that lies in a library, which others can write to as well: a folder that is synced, or
/// shared. Opened once and read from there, so that what was checked is what is read; never through a
/// link, never anything but a plain file (opening a pipe waits for whoever writes to it), never more
/// than a limit.
public enum PlainFile {
    public enum Bytes: Sendable, Hashable {
        case data(Data)
        case tooLarge
        /// Outside the folder, not a plain file, gone, or unreadable.
        case unreadable
    }

    /// The bytes of the file at `path`, when it lies in the folder `root`.
    public static func read(_ path: String, inside root: String, limit: Int) -> Bytes {
        guard let root = realPath(root), let resolved = realPath(path), isInside(resolved, root)
        else { return .unreadable }
        let fd = open(resolved, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        guard fd >= 0 else { return .unreadable }
        defer { close(fd) }
        var info = stat()
        guard fstat(fd, &info) == 0, (info.st_mode & S_IFMT) == S_IFREG else { return .unreadable }
        // The file actually opened must still be inside (a swap in between).
        var buffer = [CChar](repeating: 0, count: Int(MAXPATHLEN))
        guard fcntl(fd, F_GETPATH, &buffer) == 0,
            isInside(
                String(
                    decoding: buffer.prefix { $0 != 0 }.map { UInt8(bitPattern: $0) }, as: UTF8.self
                ), root)
        else { return .unreadable }
        guard info.st_size <= off_t(limit) else { return .tooLarge }
        var bytes = [UInt8](repeating: 0, count: Int(info.st_size) + 1)
        var total = 0
        while total < bytes.count {
            let n = bytes.withUnsafeMutableBytes { raw in
                Darwin.read(fd, raw.baseAddress! + total, raw.count - total)
            }
            if n < 0, errno == EINTR { continue }
            guard n >= 0 else { return .unreadable }
            if n == 0 { break }
            total += n
        }
        guard total <= limit else { return .tooLarge }
        return .data(Data(bytes.prefix(total)))
    }

    public static func realPath(_ path: String) -> String? {
        guard let resolved = Darwin.realpath(path, nil) else { return nil }
        defer { free(resolved) }
        return String(cString: resolved)
    }

    private static func isInside(_ path: String, _ root: String) -> Bool {
        let base = root.hasSuffix("/") ? root : root + "/"
        return path.hasPrefix(base)
    }
}
