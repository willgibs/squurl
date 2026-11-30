import Darwin
import Foundation

/// A small file below the app's support folder that only this user could have put there: the
/// rule for token files and the extension's origin list (`socket.md`, "Token files (clients
/// read)"). The support folder itself, every folder below it and the file are opened without
/// following a symbolic link, as the app refuses to run from a linked support folder
/// (`SocketLocation.preparePrivateFolder`); folders above it are outside the rule (`/tmp` is a
/// link). Each decision is made on the open descriptor (never on the path again), and every folder below the support folder and
/// the file must belong to this user and be writable by no group or other user. The file must be
/// a regular file of at most `maxBytes`. `O_NONBLOCK` keeps a FIFO in its place from blocking.
public enum PrivateFile {
    public enum Outcome: Equatable, Sendable {
        case data(Data)
        /// A folder or the file does not exist: what "no token" has always meant, not logged.
        case missing
        /// Something is there but fails the rule; the text says why, without a path or contents.
        case refused(String)
    }

    /// Reads `components` (folders, then the file) below `supportFolder`.
    public static func read(supportFolder: String, _ components: [String], maxBytes: Int)
        -> Outcome
    {
        guard let name = components.last, !supportFolder.isEmpty,
            components.allSatisfy({ !$0.isEmpty && !$0.contains("/") && $0 != "." && $0 != ".." })
        else { return .refused("the path is not a plain name") }
        // A trailing slash would make the open follow a link, so it is dropped first.
        var support = Substring(supportFolder)
        while support.count > 1, support.hasSuffix("/") { support = support.dropLast() }
        var dir = Darwin.open(String(support), O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
        guard dir >= 0 else {
            return errno == ENOENT
                ? .missing : .refused("the support folder is a symbolic link or cannot be opened")
        }
        defer { Darwin.close(dir) }
        for folder in components.dropLast() {
            let next = openat(dir, folder, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
            guard next >= 0 else {
                return errno == ENOENT
                    ? .missing : .refused("a folder is a symbolic link or cannot be opened")
            }
            Darwin.close(dir)
            dir = next
            var info = stat()
            guard fstat(dir, &info) == 0, ownedAlone(info) else {
                return .refused("a folder is not this user's alone")
            }
        }
        let fd = openat(dir, name, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        guard fd >= 0 else {
            return errno == ENOENT
                ? .missing : .refused("the file is a symbolic link or cannot be opened")
        }
        defer { Darwin.close(fd) }
        var info = stat()
        guard fstat(fd, &info) == 0, info.st_mode & S_IFMT == S_IFREG else {
            return .refused("the file is not a regular file")
        }
        guard ownedAlone(info) else { return .refused("the file is not this user's alone") }
        guard info.st_size <= maxBytes else { return .refused("the file is too large") }
        // Read one byte past the limit, so a file that grew since `fstat` is still refused.
        var buffer = [UInt8](repeating: 0, count: maxBytes + 1)
        var have = 0
        while have < buffer.count {
            let n = buffer.withUnsafeMutableBytes {
                Darwin.read(fd, $0.baseAddress! + have, $0.count - have)
            }
            if n < 0, errno == EINTR { continue }
            if n < 0 { return .refused("the file cannot be read") }
            if n == 0 { break }
            have += n
        }
        guard have <= maxBytes else { return .refused("the file is too large") }
        return .data(Data(buffer[..<have]))
    }

    /// Owned by this user and writable by no group or other user.
    static func ownedAlone(_ info: stat) -> Bool {
        info.st_uid == geteuid() && info.st_mode & (S_IWGRP | S_IWOTH) == 0
    }
}
