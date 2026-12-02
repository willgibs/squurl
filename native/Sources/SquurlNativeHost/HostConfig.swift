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

/// The extension origins the host serves (native-host.md, "Allowed origins"): the release ids
/// compiled in, plus the ones the app lists in `credentials/extension-origins.json`, which it
/// writes when the person turns on a development extension. Any other caller is refused before a
/// single message is read.
enum ExtensionOrigins {
    /// The Chrome Web Store ids. None yet: the store listing does not exist.
    static let releaseIDs: [String] = []
    static let listFile = ["credentials", "extension-origins.json"]
    static let maxListBytes = 4096

    static func allowed(supportFolder: String) -> Set<String> {
        Set(releaseIDs.map { "chrome-extension://\($0)/" })
            .union(listed(supportFolder: supportFolder))
    }

    /// The app's list; empty when the file is missing, unreadable, too large or malformed in any
    /// way, so a bad file only ever leaves the release ids.
    static func listed(supportFolder: String) -> Set<String> {
        guard
            let bytes = SupportFile.read(
                supportFolder: supportFolder, listFile, maxBytes: maxListBytes),
            bytes.first == 0x7B,  // `{`: no byte-order mark, no other encoding
            JSONGuard.check(bytes, maxBytes: maxListBytes, maxDepth: 2) == nil,
            let object = (try? JSONSerialization.jsonObject(with: bytes)) as? [String: Any],
            object.count == 2, (object["v"] as? NSNumber).map({ $0 == 1 && !isBool($0) }) == true,
            let origins = object["origins"] as? [Any], origins.count <= 16
        else { return [] }
        var out = Set<String>()
        for origin in origins {
            guard let origin = origin as? String, isOrigin(origin) else { return [] }
            out.insert(origin)
        }
        return out
    }

    /// `chrome-extension://` and an extension id (32 letters a to p), then `/`, exactly.
    static func isOrigin(_ text: String) -> Bool {
        let prefix = "chrome-extension://"
        let bytes = Array(text.utf8)
        guard bytes.count == prefix.utf8.count + 33, text.hasPrefix(prefix), bytes.last == 0x2F
        else { return false }
        return bytes[prefix.utf8.count..<(bytes.count - 1)].allSatisfy {
            (0x61...0x70).contains($0)
        }
    }

    private static func isBool(_ n: NSNumber) -> Bool { CFGetTypeID(n) == CFBooleanGetTypeID() }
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
