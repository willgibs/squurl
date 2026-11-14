import Darwin
import Foundation

/// A failed system call: the errno and what was being done.
public struct SpoolIOError: Error, Hashable, Sendable, CustomStringConvertible {
    public let code: Int32
    public let what: String

    init(_ what: String, _ code: Int32 = errno) {
        self.code = code
        self.what = what
    }

    public var description: String { "\(what): \(String(cString: strerror(code)))" }
    /// The volume is full (or over quota).
    var isFull: Bool { code == ENOSPC || code == EDQUOT }
}

/// An open directory, reached without following a symbolic link at its own name. Every
/// operation is relative to the descriptor, so renaming or swapping a parent folder after it
/// was opened cannot redirect a read, write or delete somewhere else.
final class Directory {
    let fd: Int32

    private init(fd: Int32) { self.fd = fd }
    deinit { Darwin.close(fd) }

    /// Opens (and with `create`, makes with mode 0700) the folder at an absolute path. The last
    /// component must be a real directory owned by this user; `fixMode` resets its mode to 0700.
    static func open(path: String, create: Bool, fixMode: Bool) throws(SpoolIOError) -> Directory {
        if create, mkdir(path, 0o700) != 0, errno != EEXIST {
            throw SpoolIOError("create \((path as NSString).lastPathComponent)")
        }
        let fd = Darwin.open(path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
        guard fd >= 0 else { throw SpoolIOError("open \((path as NSString).lastPathComponent)") }
        let directory = Directory(fd: fd)
        try directory.checkOwned(fixMode: fixMode, name: (path as NSString).lastPathComponent)
        return directory
    }

    /// Opens (and with `create`, makes) the folder `name` inside this one, never following a link.
    func child(_ name: String, create: Bool = false, fixMode: Bool = false) throws(SpoolIOError)
        -> Directory
    {
        if create, mkdirat(fd, name, 0o700) != 0, errno != EEXIST {
            throw SpoolIOError("create \(name)")
        }
        let child = openat(fd, name, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
        guard child >= 0 else { throw SpoolIOError("open \(name)") }
        let directory = Directory(fd: child)
        try directory.checkOwned(fixMode: fixMode, name: name)
        return directory
    }

    private func checkOwned(fixMode: Bool, name: String) throws(SpoolIOError) {
        var info = Darwin.stat()
        guard fstat(fd, &info) == 0 else { throw SpoolIOError("stat \(name)") }
        guard info.st_mode & S_IFMT == S_IFDIR else { throw SpoolIOError("\(name)", ENOTDIR) }
        guard info.st_uid == geteuid() else { throw SpoolIOError("\(name) is not ours", EPERM) }
        if fixMode, info.st_mode & 0o7777 != 0o700, fchmod(fd, 0o700) != 0 {
            throw SpoolIOError("chmod \(name)")
        }
    }

    /// The folder's real path (`F_GETPATH`, links resolved, `/private` kept).
    func path() throws(SpoolIOError) -> String {
        var buffer = [CChar](repeating: 0, count: Int(MAXPATHLEN))
        guard fcntl(fd, F_GETPATH, &buffer) == 0 else { throw SpoolIOError("path") }
        return buffer.withUnsafeBufferPointer { String(cString: $0.baseAddress!) }
    }

    /// The names in the folder, without `.` and `..`, read through a separate descriptor.
    func names() throws(SpoolIOError) -> [String] {
        let listing = openat(fd, ".", O_RDONLY | O_DIRECTORY | O_CLOEXEC)
        guard listing >= 0, let dir = fdopendir(listing) else {
            if listing >= 0 { Darwin.close(listing) }
            throw SpoolIOError("list")
        }
        defer { closedir(dir) }
        var names: [String] = []
        while let entry = readdir(dir) {
            let name = withUnsafePointer(to: entry.pointee.d_name) {
                $0.withMemoryRebound(to: CChar.self, capacity: Int(MAXNAMLEN) + 1) {
                    String(cString: $0)
                }
            }
            if name != "." && name != ".." { names.append(name) }
        }
        return names
    }

    /// `lstat` of a name in this folder; nil when it does not exist.
    func info(_ name: String) throws(SpoolIOError) -> Darwin.stat? {
        var info = Darwin.stat()
        if fstatat(fd, name, &info, AT_SYMLINK_NOFOLLOW) == 0 { return info }
        if errno == ENOENT { return nil }
        throw SpoolIOError("stat \(name)")
    }

    /// Opens a regular file for reading without following a link, and checks the descriptor:
    /// a regular file with one link, owned by this user.
    func openRegular(_ name: String) throws(SpoolIOError) -> (OpenFile, Darwin.stat) {
        let file = openat(fd, name, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        guard file >= 0 else { throw SpoolIOError("open \(name)") }
        let open = OpenFile(fd: file)
        var info = Darwin.stat()
        guard fstat(file, &info) == 0 else { throw SpoolIOError("stat \(name)") }
        guard info.st_mode & S_IFMT == S_IFREG else {
            throw SpoolIOError("\(name) is not a regular file", EFTYPE)
        }
        guard info.st_nlink == 1 else { throw SpoolIOError("\(name) has other links", EMLINK) }
        guard info.st_uid == geteuid() else { throw SpoolIOError("\(name) is not ours", EPERM) }
        return (open, info)
    }

    /// Reads a whole regular file, refusing one larger than `limit` bytes.
    func read(_ name: String, limit: Int) throws(SpoolIOError) -> Data {
        let (file, info) = try openRegular(name)
        guard info.st_size <= Int64(limit) else {
            throw SpoolIOError("\(name) is too large", EFBIG)
        }
        return try file.readAll(limit: limit, name: name)
    }

    /// Creates `name` (which must not exist), writes `data`, and flushes it to disk.
    func create(_ name: String, _ data: Data) throws(SpoolIOError) {
        let file = openat(
            fd, name, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, S_IRUSR | S_IWUSR)
        guard file >= 0 else { throw SpoolIOError("create \(name)") }
        let open = OpenFile(fd: file)
        try open.write(data, name: name)
        guard fsync(file) == 0 else { throw SpoolIOError("sync \(name)") }
    }

    /// Flushes the folder's own entries (names) to disk.
    func sync() throws(SpoolIOError) {
        guard fsync(fd) == 0 else { throw SpoolIOError("sync folder") }
    }

    /// Renames `name` here to `newName` in `target`; with `exclusive`, never replaces anything.
    func rename(_ name: String, to target: Directory, as newName: String, exclusive: Bool)
        throws(SpoolIOError)
    {
        let flags = exclusive ? UInt32(RENAME_EXCL) : 0
        guard renameatx_np(fd, name, target.fd, newName, flags) == 0 else {
            throw SpoolIOError("move \(name)")
        }
    }

    /// Removes `name` for good: a file or link is unlinked (a link's target is never touched),
    /// a folder is emptied through descriptors and removed. Gives up below `depth` levels.
    func removeTree(_ name: String, depth: Int = 16) throws(SpoolIOError) {
        guard let info = try info(name) else { return }
        if info.st_mode & S_IFMT != S_IFDIR {
            guard unlinkat(fd, name, 0) == 0 || errno == ENOENT else {
                throw SpoolIOError("remove \(name)")
            }
            return
        }
        guard depth > 0 else { throw SpoolIOError("\(name) is nested too deeply", ELOOP) }
        let child = openat(fd, name, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
        guard child >= 0 else { throw SpoolIOError("open \(name)") }
        let directory = Directory(fd: child)
        // A folder of ours made read-only cannot be emptied until its mode is put back.
        var mode = Darwin.stat()
        if fstat(child, &mode) == 0, mode.st_uid == geteuid(), mode.st_mode & 0o700 != 0o700 {
            _ = fchmod(child, 0o700)
        }
        for inner in try directory.names() { try directory.removeTree(inner, depth: depth - 1) }
        guard unlinkat(fd, name, AT_REMOVEDIR) == 0 || errno == ENOENT else {
            throw SpoolIOError("remove \(name)")
        }
    }

    /// Bytes free on the folder's volume for this user.
    func freeBytes() throws(SpoolIOError) -> Int64 {
        var info = statfs()
        guard fstatfs(fd, &info) == 0 else { throw SpoolIOError("statfs") }
        return Int64(info.f_bavail) * Int64(info.f_bsize)
    }
}

/// An open file descriptor, closed when released.
final class OpenFile {
    let fd: Int32
    init(fd: Int32) { self.fd = fd }
    deinit { Darwin.close(fd) }

    func readAll(limit: Int, name: String) throws(SpoolIOError) -> Data {
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 64 * 1024)
        while true {
            let count = buffer.withUnsafeMutableBytes { Darwin.read(fd, $0.baseAddress, $0.count) }
            if count < 0 {
                if errno == EINTR { continue }
                throw SpoolIOError("read \(name)")
            }
            if count == 0 { return data }
            data.append(contentsOf: buffer[0..<count])
            guard data.count <= limit else { throw SpoolIOError("\(name) is too large", EFBIG) }
        }
    }

    func write(_ data: Data, name: String) throws(SpoolIOError) {
        var offset = 0
        while offset < data.count {
            let written = data.withUnsafeBytes { bytes in
                Darwin.write(fd, bytes.baseAddress! + offset, bytes.count - offset)
            }
            if written < 0 {
                if errno == EINTR { continue }
                throw SpoolIOError("write \(name)")
            }
            offset += written
        }
    }
}
