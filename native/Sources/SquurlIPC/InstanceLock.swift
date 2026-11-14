import Darwin

/// `run/app.lock`, held with `flock(LOCK_EX | LOCK_NB)` for the life of the app. Holding it is
/// the only licence to replace the socket file. The lock file is never deleted.
///
/// `flock` belongs to the open file description, so a second `acquire` in the same process is
/// refused as well.
public final class InstanceLock: Sendable {
    public let path: String
    private let fd: Int32

    private init(path: String, fd: Int32) {
        self.path = path
        self.fd = fd
    }

    deinit { close(fd) }

    /// Prepares the support and run folders, then takes the lock. Throws `.alreadyRunning` when
    /// another instance holds it: the app then activates that copy and quits.
    public static func acquire(_ location: SocketLocation) throws(SocketSetupError) -> InstanceLock
    {
        try location.prepareRunFolder()
        let path = location.lockFile
        let fd = open(path, O_RDWR | O_CREAT | O_NOFOLLOW | O_CLOEXEC, 0o600)
        guard fd >= 0 else {
            let error = SystemCallError("open")
            if error.code == ELOOP {
                throw .unsafeFolder(path: path, why: "the lock file is a symbolic link")
            }
            throw .system(error, path: path)
        }
        var info = stat()
        guard fstat(fd, &info) == 0, Posix.isRegular(info), info.st_uid == geteuid() else {
            close(fd)
            throw .unsafeFolder(path: path, why: "the lock file is not a regular file of this user")
        }
        if flock(fd, LOCK_EX | LOCK_NB) != 0 {
            let error = SystemCallError("flock")
            close(fd)
            if error.code == EWOULDBLOCK { throw .alreadyRunning }
            throw .system(error, path: path)
        }
        if Posix.permissions(info) != 0o600 { _ = fchmod(fd, 0o600) }
        return InstanceLock(path: path, fd: fd)
    }
}
