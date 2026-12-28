import Darwin

/// A failed system call: its name and `errno`.
public struct SystemCallError: Error, Hashable, Sendable, CustomStringConvertible {
    public let call: String
    public let code: Int32

    public init(_ call: String, code: Int32 = errno) {
        self.call = call
        self.code = code
    }

    public var description: String { "\(call): \(String(cString: strerror(code)))" }
}

/// Thin wrappers over the BSD socket calls the transport needs.
enum Posix {
    /// `sun_path` is 104 bytes on macOS including the terminating NUL (`sys/un.h`).
    static let maxSocketPathBytes = 103

    /// A new AF_UNIX stream socket: close-on-exec, no SIGPIPE on writes to a closed peer.
    static func streamSocket() throws(SystemCallError) -> Int32 {
        let fd = socket(AF_UNIX, SOCK_STREAM, 0)
        guard fd >= 0 else { throw SystemCallError("socket") }
        _ = fcntl(fd, F_SETFD, FD_CLOEXEC)
        var on: Int32 = 1
        if setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &on, socklen_t(MemoryLayout<Int32>.size)) != 0 {
            let error = SystemCallError("setsockopt(SO_NOSIGPIPE)")
            close(fd)
            throw error
        }
        return fd
    }

    /// Calls `body` with a `sockaddr_un` for `path`; fails with ENAMETOOLONG past 103 bytes.
    static func withAddress<T>(
        _ path: String, _ body: (UnsafePointer<sockaddr>, socklen_t) -> T
    ) throws(SystemCallError) -> T {
        let bytes = Array(path.utf8)
        guard !bytes.isEmpty, bytes.count <= maxSocketPathBytes, !bytes.contains(0) else {
            throw SystemCallError("sockaddr_un", code: ENAMETOOLONG)
        }
        var address = sockaddr_un()
        address.sun_family = sa_family_t(AF_UNIX)
        withUnsafeMutableBytes(of: &address.sun_path) { raw in
            raw.copyBytes(from: bytes)
            raw[bytes.count] = 0
        }
        let length = socklen_t(MemoryLayout<sockaddr_un>.offset(of: \.sun_path)! + bytes.count + 1)
        address.sun_len = UInt8(length)
        return withUnsafePointer(to: &address) { pointer in
            pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) { body($0, length) }
        }
    }

    /// The user id of the process on the other end of a connected socket.
    static func peerUserID(_ fd: Int32) -> uid_t? {
        var uid: uid_t = 0
        var gid: gid_t = 0
        return getpeereid(fd, &uid, &gid) == 0 ? uid : nil
    }

    /// The pid of the peer (`LOCAL_PEERPID`), for the pairing prompt and the activity log only.
    static func peerProcessID(_ fd: Int32) -> pid_t? {
        var pid: pid_t = 0
        var length = socklen_t(MemoryLayout<pid_t>.size)
        return getsockopt(fd, SOL_LOCAL, LOCAL_PEERPID, &pid, &length) == 0 ? pid : nil
    }

    /// The executable path of a process (`proc_pidpath`, macOS only), for information only.
    static func executablePath(of pid: pid_t) -> String? {
        #if os(macOS)
            // PROC_PIDPATHINFO_MAXSIZE is 4 * MAXPATHLEN; the macro is not imported.
            var buffer = [CChar](repeating: 0, count: 4 * Int(MAXPATHLEN))
            let count = proc_pidpath(pid, &buffer, UInt32(buffer.count))
            guard count > 0 else { return nil }
            return String(
                decoding: buffer.prefix(Int(count)).map { UInt8(bitPattern: $0) }, as: UTF8.self)
        #else
            return nil
        #endif
    }

    /// The process that started `pid`, as the kernel has it: 1 once that one has ended.
    static func parent(of pid: pid_t) -> pid_t? {
        #if os(macOS)
            var info = proc_bsdinfo()
            let size = Int32(MemoryLayout<proc_bsdinfo>.size)
            guard proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, size) == size else { return nil }
            return pid_t(info.pbi_ppid)
        #else
            return nil
        #endif
    }

    /// Shuts both directions. Never `SHUT_RDWR`: once the peer has shut its write side, macOS
    /// fails `shutdown(SHUT_RDWR)` with ENOTCONN and does nothing at all, so a thread blocked
    /// writing to a peer that no longer reads would never wake. `SHUT_WR` always works.
    static func shutdownBoth(_ fd: Int32) {
        _ = shutdown(fd, SHUT_WR)
        _ = shutdown(fd, SHUT_RD)
    }

    /// Writes all of `bytes`, retrying partial writes and EINTR.
    static func writeAll(_ fd: Int32, _ bytes: UnsafeRawBufferPointer) throws(SystemCallError) {
        var offset = 0
        while offset < bytes.count {
            let written = write(fd, bytes.baseAddress! + offset, bytes.count - offset)
            if written < 0 {
                if errno == EINTR { continue }
                throw SystemCallError("write")
            }
            offset += written
        }
    }

    /// Waits until `fd` is readable or `milliseconds` pass (-1: no limit). False on timeout.
    static func waitReadable(_ fd: Int32, milliseconds: Int32) -> Bool {
        var entry = pollfd(fd: fd, events: Int16(POLLIN), revents: 0)
        while true {
            let ready = poll(&entry, 1, milliseconds)
            if ready < 0 && errno == EINTR { continue }
            // An error or hang-up counts as readable: the next read reports it.
            return ready != 0
        }
    }

    /// Waits until `fd` can take more bytes, or `milliseconds` pass.
    static func waitWritable(_ fd: Int32, milliseconds: Int32) {
        var entry = pollfd(fd: fd, events: Int16(POLLOUT), revents: 0)
        while poll(&entry, 1, milliseconds) < 0 && errno == EINTR {}
    }

    /// `lstat` with Swift errors.
    static func lstatus(_ path: String) -> stat? {
        var info = stat()
        return lstat(path, &info) == 0 ? info : nil
    }

    static func isSocket(_ info: stat) -> Bool { (info.st_mode & S_IFMT) == S_IFSOCK }
    static func isDirectory(_ info: stat) -> Bool { (info.st_mode & S_IFMT) == S_IFDIR }
    static func isRegular(_ info: stat) -> Bool { (info.st_mode & S_IFMT) == S_IFREG }
    static func permissions(_ info: stat) -> mode_t { info.st_mode & 0o7777 }
}

extension Duration {
    /// Whole nanoseconds, never negative.
    var nanoseconds: UInt64 {
        let parts = components
        return UInt64(max(parts.seconds, 0)) * 1_000_000_000
            + UInt64(max(parts.attoseconds, 0) / 1_000_000_000)
    }
}
