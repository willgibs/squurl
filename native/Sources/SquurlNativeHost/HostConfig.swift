import Darwin
import Foundation
import SquurlIPC
import SquurlSpool

/// Where the host finds the app and what it accepts. `standard` is the real one; tests build
/// their own over temporary folders.
struct HostConfig: Sendable {
    /// The caller, `chrome-extension://<id>/` (Chrome's first argument).
    var origin: String
    var socket: SocketLocation
    /// `<support folder>/credentials/extension.token`.
    var tokenPath: String
    var spool: Spool
    /// How long the app has to answer `hello`.
    var handshakeTimeout: Duration = .seconds(10)

    static func standard(origin: String) -> HostConfig {
        let socket = SocketLocation.standard()
        return HostConfig(
            origin: origin, socket: socket,
            tokenPath: socket.supportFolder + "/credentials/extension.token",
            spool: Spool(
                root: URL(fileURLWithPath: socket.supportFolder + "/Inbox", isDirectory: true)))
    }
}

/// The extension ids this build answers. Chrome starts the host only for the origins in its
/// manifest; this check keeps a release build from serving the development extension even if a
/// manifest lists it.
enum ExtensionOrigins {
    /// The unpacked development extension, pinned by `apps/extension/dev-public-key.txt`.
    static let developmentID = "kgeiakilgojlhohfecjofdodmhpgbmaf"
    /// The Chrome Web Store ids. None yet: the store listing does not exist.
    static let storeIDs: [String] = []

    #if DEBUG
        static let isDevelopmentBuild = true
    #else
        static let isDevelopmentBuild = false
    #endif

    static func allowed(development: Bool = isDevelopmentBuild) -> Set<String> {
        Set((storeIDs + (development ? [developmentID] : [])).map { "chrome-extension://\($0)/" })
    }
}

/// The extension's token, read as socket.md says: no following links, a regular file owned by
/// this user, at most 256 bytes. Anything else counts as no token.
enum TokenFile {
    static func read(_ path: String) -> String? {
        let fd = open(path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        guard fd >= 0 else { return nil }
        defer { close(fd) }
        var info = stat()
        guard fstat(fd, &info) == 0, info.st_mode & S_IFMT == S_IFREG, info.st_uid == geteuid(),
            info.st_size <= 256
        else { return nil }
        var buffer = [UInt8](repeating: 0, count: 257)
        let n = Darwin.read(fd, &buffer, 257)
        guard n > 0, n <= 256 else { return nil }
        let text = String(decoding: buffer[..<n], as: UTF8.self)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return text.isEmpty ? nil : text
    }
}
