import Darwin
import Foundation
import Synchronization

/// An advisory `flock` on `squurl.lock` inside the package, held while a store has the library
/// open. Locks belong to the open file, so a second open in the same process is refused too.
/// The lock file itself is never deleted (deleting it would let two holders race).
final class LibraryLock: Sendable {
    private let descriptor: Mutex<Int32>

    private init(descriptor: Int32) { self.descriptor = Mutex(descriptor) }

    /// Takes the lock, or throws `libraryLocked` if someone else holds it.
    static func acquire(_ package: LibraryPackage) throws -> LibraryLock {
        let path = package.lockURL.path
        let fd = open(path, O_RDWR | O_CREAT | O_NOFOLLOW | O_CLOEXEC, 0o644)
        guard fd >= 0 else {
            let code = errno
            if code == EROFS { throw StoreError.diskReadOnly }
            let isRefused = code == EACCES || code == EPERM
            throw CocoaError(
                isRefused ? .fileWriteNoPermission : .fileWriteUnknown,
                userInfo: [NSFilePathErrorKey: path])
        }
        guard flock(fd, LOCK_EX | LOCK_NB) == 0 else {
            let code = errno
            Darwin.close(fd)
            if code == EWOULDBLOCK { throw StoreError.libraryLocked }
            throw POSIXError(POSIXErrorCode(rawValue: code) ?? .EIO)
        }
        return LibraryLock(descriptor: fd)
    }

    /// Whether the file at `path` is the very one that is held. A file that is open on a disk that
    /// went answers nothing, whatever has come to its path since. Where only the path cannot be
    /// looked at just now, nothing speaks against it.
    func isHeld(at path: String) -> Bool {
        descriptor.withLock { fd in
            var (held, there) = (stat(), stat())
            guard fd >= 0, fstat(fd, &held) == 0 else { return false }
            guard stat(path, &there) == 0 else { return errno != ENOENT && errno != ENOTDIR }
            return held.st_dev == there.st_dev && held.st_ino == there.st_ino
        }
    }

    /// Releases the lock. Safe to call more than once.
    func release() {
        descriptor.withLock { fd in
            guard fd >= 0 else { return }
            flock(fd, LOCK_UN)
            Darwin.close(fd)
            fd = -1
        }
    }

    deinit { release() }
}
