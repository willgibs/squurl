import Darwin
import Foundation

// File handling for the registry folder (socket.md, "Files: creation, reading and races").
// Every file is reached through a descriptor of its folder that was opened without following
// links and checked with fstat, so a folder swapped for a link between the check and the use is
// never written through. Files are written as a new temporary file (O_EXCL | O_NOFOLLOW), synced
// and renamed over the old one, so a crash at any point leaves the old file or the new one.
// None of this stops code running as the same user; it stops accidents and other users.

/// A step of a durable write, for tests that simulate a crash between steps.
enum FileStep: String, Sendable, CaseIterable {
    case tempCreated, written, synced, renamed, folderSynced, unlinked
}

/// Thrown by a test's fault hook to stand for the process dying: nothing after it runs, not
/// even cleanup, exactly as if the app had crashed there.
struct SimulatedCrash: Error {}

/// Called before each step with the file name; may throw `SimulatedCrash` or any error.
typealias FaultHook = @Sendable (_ file: String, _ step: FileStep) throws -> Void

struct FileFailure: Error, CustomStringConvertible {
    let description: String
    let code: Int32
    init(_ what: String, errno code: Int32 = errno) {
        self.code = code
        description = "\(what): \(String(cString: strerror(code)))"
    }
}

/// An open, checked folder. Closed when released.
final class Folder {
    let fd: Int32
    let name: String
    private let fault: FaultHook?

    private init(fd: Int32, name: String, fault: FaultHook?) {
        self.fd = fd
        self.name = name
        self.fault = fault
    }

    deinit { close(fd) }

    /// Opens (creating it `0700` if missing) the folder at an absolute path. Its parents are the
    /// user's own folders and are created as needed; the folder itself must be a real folder
    /// owned by the user. A wrong mode is reset to `0700`.
    static func open(path: String, fault: FaultHook?) throws(RegistryProblem) -> Folder {
        var fd = Darwin.open(path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
        if fd < 0, errno == ENOENT {
            let parent = (path as NSString).deletingLastPathComponent
            try? FileManager.default.createDirectory(
                atPath: parent, withIntermediateDirectories: true)
            if mkdir(path, 0o700) != 0, errno != EEXIST {
                throw .unsafeFolder(FileFailure("creating the folder", errno: errno).description)
            }
            fd = Darwin.open(path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
        }
        return try checked(fd, name: (path as NSString).lastPathComponent, fault: fault)
    }

    /// Opens (creating it `0700` if missing) a folder inside this one, with the same checks.
    func child(_ name: String) throws(RegistryProblem) -> Folder {
        var cfd = openat(fd, name, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
        if cfd < 0, errno == ENOENT {
            if mkdirat(fd, name, 0o700) != 0, errno != EEXIST {
                throw .unsafeFolder(FileFailure("creating \(name)", errno: errno).description)
            }
            cfd = openat(fd, name, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
        }
        return try Self.checked(cfd, name: name, fault: fault)
    }

    private static func checked(_ fd: Int32, name: String, fault: FaultHook?)
        throws(RegistryProblem) -> Folder
    {
        guard fd >= 0 else {
            // ELOOP or ENOTDIR: a symbolic link or a file where the folder should be.
            throw .unsafeFolder(FileFailure("opening \(name)", errno: errno).description)
        }
        var st = stat()
        guard fstat(fd, &st) == 0 else {
            let failure = FileFailure("checking \(name)")
            close(fd)
            throw .unsafeFolder(failure.description)
        }
        guard (st.st_mode & S_IFMT) == S_IFDIR else {
            close(fd)
            throw .unsafeFolder("\(name) is not a folder")
        }
        guard st.st_uid == geteuid() else {
            close(fd)
            throw .unsafeFolder("\(name) belongs to another user")
        }
        if st.st_mode & 0o7777 != 0o700, fchmod(fd, 0o700) != 0 {
            let failure = FileFailure("resetting the mode of \(name)")
            close(fd)
            throw .unsafeFolder(failure.description)
        }
        return Folder(fd: fd, name: name, fault: fault)
    }

    enum ReadResult {
        case missing
        case contents(Data)
    }

    /// Reads a file without following links. It must be a regular file owned by the user, not
    /// writable by anyone else, and at most `maxBytes`; a mode readable by others is reset to
    /// `0600`. Anything else throws.
    func read(_ name: String, maxBytes: Int) throws(RegistryProblem) -> ReadResult {
        let f = openat(fd, name, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        guard f >= 0 else {
            if errno == ENOENT { return .missing }
            throw .unreadable(FileFailure("opening \(name)", errno: errno).description)
        }
        defer { close(f) }
        var st = stat()
        guard fstat(f, &st) == 0 else {
            throw .unreadable(FileFailure("checking \(name)").description)
        }
        guard (st.st_mode & S_IFMT) == S_IFREG else {
            throw .unreadable("\(name) is not a regular file")
        }
        guard st.st_uid == geteuid() else { throw .unreadable("\(name) belongs to another user") }
        guard st.st_mode & 0o022 == 0 else {
            throw .unreadable("\(name) can be changed by other users")
        }
        guard st.st_size <= off_t(maxBytes) else { throw .unreadable("\(name) is too large") }
        if st.st_mode & 0o7777 != 0o600 { _ = fchmod(f, 0o600) }
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 64 * 1024)
        while true {
            let n = buffer.withUnsafeMutableBytes { Darwin.read(f, $0.baseAddress, $0.count) }
            if n < 0 {
                if errno == EINTR { continue }
                throw .unreadable(FileFailure("reading \(name)").description)
            }
            if n == 0 { break }
            data.append(contentsOf: buffer[0..<n])
            if data.count > maxBytes { throw .unreadable("\(name) is too large") }
        }
        return .contents(data)
    }

    /// Replaces `name` with `data` atomically: a new `0600` temporary file created with
    /// `O_EXCL | O_NOFOLLOW`, written, synced to disk, renamed over `name`, then the folder is
    /// synced. A planted link at `name` is replaced, never written through.
    func write(_ data: Data, to name: String) throws {
        let temp = ".\(name).\(try SecureRandom.hex(8)).tmp"
        try fault?(name, .tempCreated)
        let f = openat(fd, temp, O_CREAT | O_EXCL | O_NOFOLLOW | O_WRONLY | O_CLOEXEC, 0o600)
        guard f >= 0 else { throw FileFailure("creating a temporary file for \(name)") }
        var open = true
        do {
            guard fchmod(f, 0o600) == 0 else { throw FileFailure("setting the mode of \(name)") }
            try fault?(name, .written)
            try data.withUnsafeBytes { raw in
                var offset = 0
                while offset < raw.count {
                    let n = Darwin.write(f, raw.baseAddress! + offset, raw.count - offset)
                    if n < 0 {
                        if errno == EINTR { continue }
                        throw FileFailure("writing \(name)")
                    }
                    offset += n
                }
            }
            try fault?(name, .synced)
            // F_FULLFSYNC asks the drive to flush too; plain fsync where it is unsupported.
            if fcntl(f, F_FULLFSYNC) != 0, fsync(f) != 0 { throw FileFailure("syncing \(name)") }
            close(f)
            open = false
            try fault?(name, .renamed)
            guard renameat(fd, temp, fd, name) == 0 else { throw FileFailure("replacing \(name)") }
            try fault?(name, .folderSynced)
            _ = fsync(fd)
        } catch is SimulatedCrash {
            // The process "died": no cleanup, the temporary file stays for the next launch.
            if open { close(f) }
            throw SimulatedCrash()
        } catch {
            if open { close(f) }
            unlinkat(fd, temp, 0)
            throw error
        }
    }

    /// Removes a file (never follows a link: unlink removes the entry itself). Missing is fine.
    func remove(_ name: String) throws {
        try fault?(name, .unlinked)
        guard unlinkat(fd, name, 0) == 0 || errno == ENOENT else {
            throw FileFailure("removing \(name)")
        }
        _ = fsync(fd)
    }

    /// Renames a file inside this folder; fails if the target exists.
    func renameAside(_ name: String, to target: String) throws {
        guard renameatx_np(fd, name, fd, target, UInt32(RENAME_EXCL)) == 0 else {
            throw FileFailure("moving \(name) aside")
        }
        _ = fsync(fd)
    }

    struct FileID: Hashable {
        let device: Int32
        let inode: UInt64
    }

    /// The device and inode of the entry `name` resolves to here (a link itself, not its
    /// target), or nil if there is none.
    func fileID(_ name: String) -> FileID? {
        var st = stat()
        guard fstatat(fd, name, &st, AT_SYMLINK_NOFOLLOW) == 0 else { return nil }
        return FileID(device: st.st_dev, inode: st.st_ino)
    }

    /// The names in this folder (no `.` or `..`).
    func names() -> [String] {
        let copy = dup(fd)
        guard copy >= 0, let dir = fdopendir(copy) else {
            if copy >= 0 { close(copy) }
            return []
        }
        defer { closedir(dir) }
        // fdopendir may start at the descriptor's offset; rewind to list everything.
        rewinddir(dir)
        var out: [String] = []
        while let entry = readdir(dir) {
            let name = withUnsafeBytes(of: entry.pointee.d_name) { raw in
                String(decoding: raw.prefix(Int(entry.pointee.d_namlen)), as: UTF8.self)
            }
            if name != ".", name != ".." { out.append(name) }
        }
        return out
    }
}
