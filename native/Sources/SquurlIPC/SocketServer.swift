import Darwin
import Foundation
import Synchronization

/// The app's end of the local socket: binds `core.sock` (or the fallback), accepts
/// connections, checks each peer's user id and runs the handshake, then serves each client's
/// session (`docs/protocols/socket.md`).
public final class SocketServer: Sendable {
    public struct Configuration: Sendable {
        /// The longest request line read; a longer one gets INVALID `too_large`.
        public var maxFrameBytes = SocketProtocol.maxFrameBytes
        /// A line unfinished at this length gets `bye frame_too_large` and the connection closes.
        public var hardCapBytes = SocketProtocol.hardCapBytes
        /// The longest `hello` line. A longer one gets `bye frame_too_large`.
        public var helloMaxBytes = 64 * 1024
        /// How long the app waits for `hello`.
        public var helloTimeout: Duration = .seconds(10)
        public var maxInFlight = SocketProtocol.maxInFlight
        /// Above this many unwritten bytes the connection stops reading requests and pulling
        /// events until the peer has read down to `lowWaterBytes`.
        public var highWaterBytes = 8 * 1024 * 1024
        public var lowWaterBytes = 1024 * 1024
        /// How long a closing connection may take to deliver its last lines to a peer that
        /// does not read.
        public var closeGrace: Duration = .seconds(5)

        public init() {}
    }

    /// A connection that passed the handshake or ended.
    public enum Change: Sendable {
        case opened(SocketConnection)
        case closed(SocketConnection)
    }

    /// The path actually bound (primary, fallback or override).
    public let path: String
    let configuration: Configuration
    let authenticator: any SocketAuthenticator
    let sessions: any SocketSessionProvider
    let onChange: (@Sendable (Change) -> Void)?
    private let lock: InstanceLock
    private let listener: Int32
    private let wake: (read: Int32, write: Int32)
    private let boundFile: (device: dev_t, inode: ino_t)
    private let state = Mutex(State())

    private struct State {
        var connections: [ObjectIdentifier: SocketConnection] = [:]
        var stopped = false
    }

    private init(
        path: String, listener: Int32, boundFile: (dev_t, ino_t), wake: (Int32, Int32),
        lock: InstanceLock, configuration: Configuration, authenticator: any SocketAuthenticator,
        sessions: any SocketSessionProvider, onChange: (@Sendable (Change) -> Void)?
    ) {
        self.path = path
        self.listener = listener
        self.boundFile = boundFile
        self.wake = wake
        self.lock = lock
        self.configuration = configuration
        self.authenticator = authenticator
        self.sessions = sessions
        self.onChange = onChange
    }

    /// Binds and starts accepting. Only the holder of the instance lock may replace the socket
    /// file, so the lock is required and kept for the server's life.
    public static func start(
        location: SocketLocation, lock: InstanceLock, authenticator: any SocketAuthenticator,
        sessions: any SocketSessionProvider, configuration: Configuration = Configuration(),
        onChange: (@Sendable (Change) -> Void)? = nil
    ) throws(SocketSetupError) -> SocketServer {
        try location.prepareRunFolder()
        var failures: [String] = []
        if location.override == nil,
            location.primarySocket.utf8.count > Posix.maxSocketPathBytes
        {
            failures.append("\(location.primarySocket): longer than 103 bytes")
        }
        for candidate in location.candidates {
            do {
                let folder = (candidate as NSString).deletingLastPathComponent
                if candidate == location.fallbackSocket {
                    try SocketLocation.preparePrivateFolder(folder)
                } else if location.override != nil {
                    try checkOverrideFolder(folder)
                }
                let (fd, file) = try bindAtomically(candidate)
                var pipeEnds: [Int32] = [0, 0]
                guard pipe(&pipeEnds) == 0 else {
                    close(fd)
                    throw SocketSetupError.system(SystemCallError("pipe"), path: candidate)
                }
                for end in pipeEnds { _ = fcntl(end, F_SETFD, FD_CLOEXEC) }
                let server = SocketServer(
                    path: candidate, listener: fd, boundFile: file,
                    wake: (pipeEnds[0], pipeEnds[1]), lock: lock, configuration: configuration,
                    authenticator: authenticator, sessions: sessions, onChange: onChange)
                let thread = Thread { [server] in server.acceptLoop() }
                thread.name = "squurl.socket.accept"
                thread.start()
                return server
            } catch let error as SocketSetupError {
                if case .unsafeFolder = error { throw error }
                failures.append("\(candidate): \(error)")
            } catch {
                failures.append("\(candidate): \(error)")
            }
        }
        throw .cannotBind(failures)
    }

    /// Connections that passed the handshake and have not ended.
    public var connections: [SocketConnection] {
        state.withLock { Array($0.connections.values) }.filter { $0.client != nil }
    }

    /// Stops accepting, removes the socket file if it is still ours, and closes every
    /// connection with `bye` (default `quitting`). Requests still running finish; their answers
    /// are dropped.
    public func stop(reason: String = "quitting", message: String? = nil) {
        let open = state.withLock { state -> [SocketConnection]? in
            guard !state.stopped else { return nil }
            state.stopped = true
            return Array(state.connections.values)
        }
        guard let open else { return }
        var byte: UInt8 = 1
        _ = write(wake.write, &byte, 1)
        if let info = Posix.lstatus(path), info.st_dev == boundFile.device,
            info.st_ino == boundFile.inode
        {
            unlink(path)
        }
        for connection in open { connection.bye(reason: reason, message: message) }
    }

    // MARK: Internals

    func connectionEnded(_ connection: SocketConnection) {
        state.withLock { _ = $0.connections.removeValue(forKey: ObjectIdentifier(connection)) }
    }

    private func acceptLoop() {
        var entries = [
            pollfd(fd: listener, events: Int16(POLLIN), revents: 0),
            pollfd(fd: wake.read, events: Int16(POLLIN), revents: 0),
        ]
        while true {
            let ready = poll(&entries, 2, -1)
            if ready < 0 && errno == EINTR { continue }
            if ready < 0 || entries[1].revents != 0 { break }
            guard entries[0].revents != 0 else { continue }
            let fd = accept(listener, nil, nil)
            guard fd >= 0 else { continue }
            _ = fcntl(fd, F_SETFD, FD_CLOEXEC)
            var on: Int32 = 1
            setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &on, socklen_t(MemoryLayout<Int32>.size))
            let connection = SocketConnection(fd: fd, server: self)
            let admitted = state.withLock { state -> Bool in
                guard !state.stopped else { return false }
                state.connections[ObjectIdentifier(connection)] = connection
                return true
            }
            if admitted { connection.start() } else { connection.discard() }
        }
        close(listener)
        close(wake.read)
        close(wake.write)
        _ = lock  // the lock lives as long as the server
    }

    /// Binds a socket under a temporary name in the same folder, sets its mode to 0600, starts
    /// listening and then renames it over `path`. The socket appears with its final mode and
    /// replaces a stale file in one step; nothing is written through a link (rename replaces
    /// the link itself). Fails if `path` is a directory.
    static func bindAtomically(_ path: String) throws -> (Int32, (dev_t, ino_t)) {
        let folder = (path as NSString).deletingLastPathComponent
        let alphabet = Array("abcdefghijklmnopqrstuvwxyz0123456789".utf8)
        let suffix = String(decoding: (0..<7).map { _ in alphabet.randomElement()! }, as: UTF8.self)
        let temporary = folder + "/.s" + suffix
        let fd = try Posix.streamSocket()
        do {
            let bound = try Posix.withAddress(temporary) { bind(fd, $0, $1) }
            guard bound == 0 else { throw SystemCallError("bind") }
            guard chmod(temporary, 0o600) == 0 else {
                let error = SystemCallError("chmod")
                unlink(temporary)
                throw error
            }
            guard listen(fd, 64) == 0, rename(temporary, path) == 0 else {
                let error = SystemCallError("listen/rename")
                unlink(temporary)
                throw error
            }
            guard let info = Posix.lstatus(path), Posix.isSocket(info) else {
                throw SystemCallError("lstat", code: ENOTSOCK)
            }
            return (fd, (info.st_dev, info.st_ino))
        } catch {
            close(fd)
            throw error
        }
    }

    private static func checkOverrideFolder(_ folder: String) throws(SocketSetupError) {
        guard let info = Posix.lstatus(folder), Posix.isDirectory(info),
            info.st_uid == geteuid()
        else {
            throw .unsafeFolder(path: folder, why: "not a directory of this user")
        }
    }
}
