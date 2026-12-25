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
            throw CocoaError(.fileWriteUnknown, userInfo: [NSFilePathErrorKey: path])
        }
        guard flock(fd, LOCK_EX | LOCK_NB) == 0 else {
            let code = errno
            Darwin.close(fd)
            if code == EWOULDBLOCK { throw StoreError.libraryLocked }
            throw POSIXError(POSIXErrorCode(rawValue: code) ?? .EIO)
        }
        return LibraryLock(descriptor: fd)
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
