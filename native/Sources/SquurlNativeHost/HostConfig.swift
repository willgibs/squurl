import Darwin
import Foundation
import SquurlIPC
import SquurlModels
import SquurlSpool

/// Where the host finds the app and what it accepts. `standard` is the real one; tests build
/// their own over temporary folders.
struct HostConfig: Sendable {
    /// The caller, `chrome-extension://<id>/` (Chrome's first argument).
    var origin: String
    /// The browser that started the host, named in `hello` and in each queued save; nil when
    /// its parent is no browser on the list.
    var browser: API.BrowserId?
    var socket: SocketLocation
    var spool: Spool
    /// How long the app has to answer `hello`.
    var handshakeTimeout: Duration = .seconds(10)

    /// The app's support folder, which holds `credentials/`.
    var supportFolder: String { socket.supportFolder }

    /// The extension's token, read fresh on each use (revoke deletes the file).
    func token() -> String? { TokenFile.read(supportFolder: supportFolder) }

    /// The socket, the token, the origin list and the Inbox spool all come from one support
    /// folder: the person's, or `SQUURL_SUPPORT` in a debug build.
    static func standard(
        origin: String, environment: [String: String] = ProcessInfo.processInfo.environment
    ) -> HostConfig {
        let socket = SocketLocation.standard(environment: environment)
        return HostConfig(
            origin: origin, browser: parentProgram().flatMap(KnownBrowser.running(at:)),
            socket: socket,
            spool: Spool(
                root: URL(fileURLWithPath: socket.supportFolder + "/Inbox", isDirectory: true)))
    }
}

/// The path of the program that started this process (Chrome starts the host from its browser
/// process), through the public process interface; nil when it cannot be read.
func parentProgram(of pid: pid_t = getppid()) -> String? {
    guard pid > 1 else { return nil }
    var buffer = [CChar](repeating: 0, count: 4 * Int(MAXPATHLEN))
    let length = proc_pidpath(pid, &buffer, UInt32(buffer.count))
    guard length > 0 else { return nil }
    return String(decoding: buffer.prefix(Int(length)).map { UInt8(bitPattern: $0) }, as: UTF8.self)
}

extension ExtensionOrigins {
    /// The origins the host serves. Any other caller is refused before a single message is read.
    static func allowed(supportFolder: String) -> Set<String> {
        let bytes = SupportFile.read(
            supportFolder: supportFolder, listFile, maxBytes: maxListBytes)
        return released.union(bytes.map(listed) ?? [])
    }
}

/// A small file below the app's support folder, read by the same rule as every client's token
/// (`PrivateFile`): no symbolic link below the support folder, every folder below it and the file
/// this user's and writable by no group or other user, a regular file of at most `maxBytes`. A
/// file that is there but fails the rule is refused with one log line (no path, no contents).
enum SupportFile {
    static func read(
        supportFolder: String, _ components: [String], maxBytes: Int,
        log: (String) -> Void = Main.log
    ) -> Data? {
        switch PrivateFile.read(supportFolder: supportFolder, components, maxBytes: maxBytes) {
        case .data(let bytes): return bytes
        case .missing: return nil
        case .refused(let why):
            log("not using \(components.last ?? "a file"): \(why)")
            return nil
        }
    }
}

/// The extension's token, as socket.md says: `credentials/extension.token`, at most 256 bytes of
/// printable ASCII once trimmed. Anything else counts as no token.
enum TokenFile {
    static func read(supportFolder: String) -> String? {
        guard
            let bytes = SupportFile.read(
                supportFolder: supportFolder, ["credentials", "extension.token"], maxBytes: 256)
        else { return nil }
        let text = String(decoding: bytes, as: UTF8.self)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, text.utf8.allSatisfy({ (0x21...0x7E).contains($0) }) else {
            return nil
        }
        return text
    }
}
