import Darwin
import Foundation

/// Why the socket service cannot start. The app shows these; nothing is written through an
/// unsafe folder.
public enum SocketSetupError: Error, Hashable, Sendable, CustomStringConvertible {
    /// A folder is a symbolic link, not a directory, or owned by someone else.
    case unsafeFolder(path: String, why: String)
    /// Another copy of the app holds `run/app.lock`.
    case alreadyRunning
    /// A system call failed.
    case system(SystemCallError, path: String)
    /// No candidate path could be bound (each failure, in order).
    case cannotBind([String])

    public var description: String {
        switch self {
        case .unsafeFolder(let path, let why): "unsafe folder \(path): \(why)"
        case .alreadyRunning: "another copy of Squurl is running"
        case .system(let error, let path): "\(error) (\(path))"
        case .cannotBind(let reasons): "cannot bind the socket: \(reasons.joined(separator: "; "))"
        }
    }
}

#if DEBUG
    /// The debug-only environment names. `StaticString`, so each name sits in the binary as
    /// plain bytes: the build checks the release helpers do not contain them, and a test checks
    /// the debug ones do (a short `String` literal would be packed into instructions instead).
    public enum DebugOverride {
        public static let support: StaticString = "SQUURL_SUPPORT"
        public static let socket: StaticString = "SQUURL_SOCKET"
        /// The update feed a debug app checks instead of squurl.com (`just update-test`).
        public static let updateFeed: StaticString = "SQUURL_UPDATE_FEED"
        /// A debug build's own support folder when `SQUURL_SUPPORT` is not set.
        public static let ownFolder = "Squurl Debug"
    }
#endif

/// Where the socket, the instance lock and the fallback live (`docs/protocols/socket.md`,
/// Location). Plain paths: building one touches nothing on disk.
public struct SocketLocation: Sendable, Hashable {
    /// `~/Library/Application Support/<app folder>`. Mode 0700.
    public var supportFolder: String
    /// `<DARWIN_USER_TEMP_DIR><bundle id>`, used when the primary path is too long or `bind`
    /// fails on it. Nil when the system has no per-user temporary folder.
    public var fallbackFolder: String?
    /// `SQUURL_SOCKET` (debug builds only): the one socket path, no fallback.
    public var override: String?

    public init(supportFolder: String, fallbackFolder: String?, override: String? = nil) {
        self.supportFolder = supportFolder
        self.fallbackFolder = fallbackFolder
        self.override = override
    }

    /// The standard location. In a release build, the person's: `appFolder` and `bundleID`
    /// follow the bundle (see `personal`). In a debug build, never the person's: the folder
    /// `SQUURL_SUPPORT` names, or else the debug build's own folder (see `supportOverride`), with
    /// no fallback; `SQUURL_SOCKET` names the one socket path.
    public static func standard(
        home: String = NSHomeDirectory(),
        appFolder: String = "Squurl", bundleID: String = "com.squurl.app",
        environment: [String: String] = ProcessInfo.processInfo.environment
    ) -> SocketLocation {
        if let folder = supportOverride(environment: environment, home: home) {
            var location = SocketLocation(supportFolder: folder, fallbackFolder: nil)
            location.override = socketOverride(environment: environment)
            return location
        }
        return personal(home: home, appFolder: appFolder, bundleID: bundleID)
    }

    /// The person's own location, which only a release build serves from.
    static func personal(
        home: String, appFolder: String = "Squurl", bundleID: String = "com.squurl.app"
    ) -> SocketLocation {
        SocketLocation(
            supportFolder: home + "/Library/Application Support/" + appFolder,
            fallbackFolder: userTemporaryFolder().map { $0 + bundleID })
    }

    /// The support folder of a debug build, which never shares the person's: `SQUURL_SUPPORT`
    /// for a whole session in a folder of its own (socket, lock, clients, credentials, Inbox),
    /// or else `~/Library/Application Support/Squurl Debug`, so a debug build started without
    /// the variable (by a person, a script or an agent) still keeps out of the real folder. A
    /// relative path is taken from the working folder. Always nil in a release build, which does
    /// not contain the name (the build checks).
    public static func supportOverride(
        environment: [String: String] = ProcessInfo.processInfo.environment,
        home: String = NSHomeDirectory()
    ) -> String? {
        #if DEBUG
            guard let path = environment[DebugOverride.support.description], !path.isEmpty
            else { return home + "/Library/Application Support/" + DebugOverride.ownFolder }
            return path.hasPrefix("/")
                ? path : FileManager.default.currentDirectoryPath + "/" + path
        #else
            return nil
        #endif
    }

    /// `SQUURL_SOCKET=<absolute path>` in a debug build; nil in a release build.
    static func socketOverride(environment: [String: String]) -> String? {
        #if DEBUG
            if let path = environment[DebugOverride.socket.description], path.hasPrefix("/") {
                return path
            }
        #endif
        return nil
    }

    public var runFolder: String { supportFolder + "/run" }
    public var primarySocket: String { runFolder + "/core.sock" }
    public var lockFile: String { runFolder + "/app.lock" }
    public var fallbackSocket: String? { fallbackFolder.map { $0 + "/core.sock" } }

    /// The paths a server tries to bind, in order: the override alone, or the primary path
    /// (when it fits in `sun_path`) and then the fallback.
    public var candidates: [String] {
        if let override { return [override] }
        var paths: [String] = []
        if primarySocket.utf8.count <= Posix.maxSocketPathBytes { paths.append(primarySocket) }
        if let fallbackSocket { paths.append(fallbackSocket) }
        return paths
    }

    /// `confstr(_CS_DARWIN_USER_TEMP_DIR)`, with its trailing slash.
    static func userTemporaryFolder() -> String? {
        let size = confstr(_CS_DARWIN_USER_TEMP_DIR, nil, 0)
        guard size > 0 else { return nil }
        var buffer = [CChar](repeating: 0, count: size)
        guard confstr(_CS_DARWIN_USER_TEMP_DIR, &buffer, size) > 0 else { return nil }
        let path = String(
            decoding: buffer.prefix { $0 != 0 }.map { UInt8(bitPattern: $0) }, as: UTF8.self)
        return path.hasSuffix("/") ? path : path + "/"
    }

    /// Creates `path` with mode 0700 if missing, then checks it without following links: a
    /// real directory owned by this user. A wrong mode is reset to 0700; a link or a foreign
    /// owner is an error. Phase 2 uses the same check for `credentials/`.
    public static func preparePrivateFolder(_ path: String) throws(SocketSetupError) {
        if mkdir(path, 0o700) != 0 && errno != EEXIST {
            throw .system(SystemCallError("mkdir"), path: path)
        }
        // Opened without following a link, so the checks and the chmod hit the same folder.
        let fd = open(path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
        guard fd >= 0 else {
            let error = SystemCallError("open")
            if error.code == ELOOP || error.code == ENOTDIR {
                throw .unsafeFolder(path: path, why: "not a directory (or a symbolic link)")
            }
            throw .system(error, path: path)
        }
        defer { close(fd) }
        var info = stat()
        guard fstat(fd, &info) == 0 else { throw .system(SystemCallError("fstat"), path: path) }
        guard Posix.isDirectory(info) else {
            throw .unsafeFolder(path: path, why: "not a directory")
        }
        guard info.st_uid == geteuid() else {
            throw .unsafeFolder(path: path, why: "owned by another user")
        }
        if Posix.permissions(info) != 0o700, fchmod(fd, 0o700) != 0 {
            throw .system(SystemCallError("fchmod"), path: path)
        }
    }

    /// Prepares the support and run folders (creating `Application Support` itself if a fresh
    /// home lacks it).
    func prepareRunFolder() throws(SocketSetupError) {
        let parent = (supportFolder as NSString).deletingLastPathComponent
        if Posix.lstatus(parent) == nil {
            do {
                try FileManager.default.createDirectory(
                    atPath: parent, withIntermediateDirectories: true)
            } catch {
                throw .system(SystemCallError("mkdir", code: ENOENT), path: parent)
            }
        }
        try Self.preparePrivateFolder(supportFolder)
        try Self.preparePrivateFolder(runFolder)
    }
}
