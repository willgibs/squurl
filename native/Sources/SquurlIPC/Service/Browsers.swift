import Darwin
import Foundation
import SquurlModels
import Synchronization

/// A browser the extension runs in (`docs/protocols/native-host.md`, "Host manifest").
public struct KnownBrowser: Sendable, Hashable {
    public let id: API.BrowserId
    /// Its own name, as Settings shows it.
    public let name: String
    /// Its data folder under the browsers' root (`~/Library/Application Support`).
    public let folder: String
    /// Its program, `<any name>.app/Contents/MacOS/<program>`: the native host knows which
    /// browser started it by its parent's program.
    public let program: String

    /// Every browser, in the order of every answer (`API.BrowserId`'s).
    public static let all: [KnownBrowser] = [
        KnownBrowser(
            id: .chrome, name: "Google Chrome", folder: "Google/Chrome", program: "Google Chrome"),
        KnownBrowser(
            id: .chromeBeta, name: "Google Chrome Beta", folder: "Google/Chrome Beta",
            program: "Google Chrome Beta"),
        KnownBrowser(
            id: .chromeCanary, name: "Google Chrome Canary", folder: "Google/Chrome Canary",
            program: "Google Chrome Canary"),
        KnownBrowser(id: .chromium, name: "Chromium", folder: "Chromium", program: "Chromium"),
        KnownBrowser(
            id: .edge, name: "Microsoft Edge", folder: "Microsoft Edge", program: "Microsoft Edge"),
        KnownBrowser(
            id: .brave, name: "Brave", folder: "BraveSoftware/Brave-Browser",
            program: "Brave Browser"),
        KnownBrowser(id: .arc, name: "Arc", folder: "Arc/User Data", program: "Arc"),
    ]

    /// The browser whose program is at `path`, or nil for any other program.
    public static func running(at path: String) -> API.BrowserId? {
        let parts = path.split(separator: "/")
        guard parts.count >= 4, parts[parts.count - 2] == "MacOS",
            parts[parts.count - 3] == "Contents", parts[parts.count - 4].hasSuffix(".app")
        else { return nil }
        return all.first { $0.program == parts[parts.count - 1] }?.id
    }
}

/// Which browsers the extension is on in, and when it was last seen in and saved from each:
/// `credentials/browsers.json`, beside the list of origins and written atomically like it. On
/// means Squurl's native-messaging manifest is in that browser's folder; off means it is not.
public final class BrowserSwitch: Sendable {
    public struct Setup: Sendable {
        /// The folder the browsers keep their data folders in (`~/Library/Application Support`).
        public var root: URL
        /// The native host the manifests point at.
        public var nativeHost: URL
        /// Where the app runs when that place will vanish; nothing is written or removed then.
        public var place: @Sendable () -> API.TransientPlace?

        public init(
            root: URL, nativeHost: URL, place: @escaping @Sendable () -> API.TransientPlace?
        ) {
            self.root = root
            self.nativeHost = nativeHost
            self.place = place
        }
    }

    struct Entry: Equatable, Sendable {
        var enabled = false
        var seen: Date?
        var saved: Date?
    }

    public static let manifestName = "com.squurl.host.json"
    static let fileName = "browsers.json"
    static let maxFileBytes = 4096

    public let setup: Setup
    let support: String
    let origins: @Sendable () -> Set<String>
    let log: @Sendable (String) -> Void
    let entries: Mutex<[API.BrowserId: Entry]>
    let turns = Turnstile()

    init(
        support: String, setup: Setup, origins: @escaping @Sendable () -> Set<String>,
        log: @escaping @Sendable (String) -> Void
    ) {
        self.support = support
        self.setup = setup
        self.origins = origins
        self.log = log
        entries = Mutex(Self.load(support: support, log: log))
    }

    /// The browsers whose data folder is on this Mac, in the list's order.
    public func found() -> [KnownBrowser] {
        KnownBrowser.all.filter {
            var folder: ObjCBool = false
            return FileManager.default.fileExists(
                atPath: dataFolder($0).path(percentEncoded: false), isDirectory: &folder)
                && folder.boolValue
        }
    }

    /// The browsers that can be turned on or off: those found, and those the extension is on in though
    /// their data folder is not there (a disk that is away, a browser that was deleted), which can
    /// still be turned off.
    func listed() -> [KnownBrowser] {
        let known = Set(found().map(\.id)).union(on())
        return KnownBrowser.all.filter { known.contains($0.id) }
    }

    /// Where the extension is on, as `browsers.json` alone says.
    private func on() -> Set<API.BrowserId> {
        entries.withLock { Set($0.filter(\.value.enabled).keys) }
    }

    public func list() -> API.ExtensionBrowsersResult {
        API.ExtensionBrowsersResult(
            browsers: listed().map(record), blocked: setup.place() == nil ? nil : .transientPlace)
    }

    func record(_ browser: KnownBrowser) -> API.ExtensionBrowser {
        let entry = entries.withLock { $0[browser.id] } ?? Entry()
        return API.ExtensionBrowser(
            id: browser.id, name: browser.name, enabled: entry.enabled,
            extensionSeenAt: entry.seen, lastSaveAt: entry.saved)
    }

    /// Whether the extension is on in any browser, its data folder there or not.
    public var anyOn: Bool { !on().isEmpty }

    public func manifestFile(_ browser: KnownBrowser) -> URL {
        dataFolder(browser).appending(path: "NativeMessagingHosts/\(Self.manifestName)")
    }

    func dataFolder(_ browser: KnownBrowser) -> URL {
        setup.root.appending(path: browser.folder, directoryHint: .isDirectory)
    }

    /// Writes (on) or removes (off) the browser's manifest, then remembers the choice.
    func set(_ browser: KnownBrowser, on: Bool) throws {
        if on { try writeManifest(browser) } else { try removeManifest(browser) }
        try update { $0[browser.id, default: Entry()].enabled = on }
    }

    /// Writes the manifest of every browser that is on again, since the app may have moved, and
    /// removes one left in a browser that was turned off while its data folder was away. In a
    /// browser `browsers.json` does not name, nothing is touched. False, changing nothing, while the app runs from a place that will vanish.
    func rewrite() -> Bool {
        guard setup.place() == nil else { return false }
        let known = entries.withLock { $0 }
        for browser in found() {
            guard let entry = known[browser.id] else { continue }
            do {
                if entry.enabled { try writeManifest(browser) } else { try removeManifest(browser) }
            } catch {
                log("the manifest of \(browser.name) is not as it should be: \(error)")
            }
        }
        return true
    }

    private func removeManifest(_ browser: KnownBrowser) throws {
        if unlink(manifestFile(browser).path(percentEncoded: false)) != 0, errno != ENOENT {
            throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO)
        }
    }

    private func writeManifest(_ browser: KnownBrowser) throws {
        let file = manifestFile(browser)
        try FileManager.default.createDirectory(
            at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Self.writeAtomically(
            try Self.manifest(host: setup.nativeHost, origins: origins().sorted()), to: file,
            mode: 0o644)
    }

    /// Moves one of the browser's times forward to `at`, if it is newer by `interval` or more,
    /// so a reconnect loop does not turn every connection into a synced write.
    func remember(
        _ id: API.BrowserId, _ time: WritableKeyPath<Entry, Date?> & Sendable, at: Date,
        after interval: TimeInterval
    ) {
        do {
            try update { entries in
                var entry = entries[id] ?? Entry()
                if let old = entry[keyPath: time], at.timeIntervalSince(old) < interval { return }
                entry[keyPath: time] = at
                entries[id] = entry
            }
        } catch {
            log("browsers.json: a time was not saved: \(error)")
        }
    }

    /// Changes the entries and saves them; when the save fails nothing changes.
    private func update(_ change: (inout [API.BrowserId: Entry]) -> Void) throws {
        try entries.withLock { current in
            var next = current
            change(&next)
            guard next != current else { return }
            try save(next)
            current = next
        }
    }

    private func save(_ entries: [API.BrowserId: Entry]) throws {
        var browsers: [String: Any] = [:]
        for (id, entry) in entries {
            var object: [String: Any] = ["enabled": entry.enabled]
            if let seen = entry.seen { object["extensionSeenAt"] = APITimestamp.format(seen) }
            if let saved = entry.saved { object["lastSaveAt"] = APITimestamp.format(saved) }
            browsers[id.rawValue] = object
        }
        let data = try JSONSerialization.data(
            withJSONObject: ["v": 1, "browsers": browsers] as [String: Any],
            options: [.sortedKeys])
        try Folder.open(path: support, fault: nil).child("credentials").write(
            data, to: Self.fileName)
    }

    /// The file as saved; every browser off when it is missing or not exactly that shape.
    static func load(support: String, log: @Sendable (String) -> Void) -> [API.BrowserId: Entry] {
        let data: Data
        do {
            switch try Folder.open(path: support, fault: nil).child("credentials").read(
                fileName, maxBytes: maxFileBytes)
            {
            case .missing: return [:]
            case .contents(let contents): data = contents
            }
        } catch {
            log("browsers.json cannot be read, so every browser counts as off: \(error)")
            return [:]
        }
        guard JSONGuard.check(data, maxBytes: maxFileBytes) == nil,
            let top = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
            let v = top["v"] as? NSNumber, !isBool(v), v == 1,
            let browsers = top["browsers"] as? [String: Any]
        else {
            log("browsers.json is malformed, so every browser counts as off")
            return [:]
        }
        var out: [API.BrowserId: Entry] = [:]
        for (key, value) in browsers {
            guard let id = API.BrowserId(rawValue: key), let object = value as? [String: Any],
                let enabled = object["enabled"] as? NSNumber, isBool(enabled)
            else { continue }
            out[id] = Entry(
                enabled: enabled.boolValue,
                seen: (object["extensionSeenAt"] as? String).flatMap(APITimestamp.parse),
                saved: (object["lastSaveAt"] as? String).flatMap(APITimestamp.parse))
        }
        return out
    }

    private static func isBool(_ n: NSNumber) -> Bool { CFGetTypeID(n) == CFBooleanGetTypeID() }

    /// Runs one change after another, in the order they came.
    func serially<T: Sendable>(_ body: () async throws -> T) async throws -> T {
        await turns.enter()
        do {
            let result = try await body()
            await turns.leave()
            return result
        } catch {
            await turns.leave()
            throw error
        }
    }

    public static func manifest(host: URL, origins: [String]) throws -> Data {
        let object: [String: Any] = [
            "name": "com.squurl.host", "description": "Squurl",
            "path": host.path(percentEncoded: false), "type": "stdio",
            "allowed_origins": origins,
        ]
        return try JSONSerialization.data(
            withJSONObject: object, options: [.sortedKeys, .withoutEscapingSlashes])
    }

    /// A temporary file in the same folder, then `rename` over the target, so a link planted at
    /// the target is replaced rather than written through.
    public static func writeAtomically(_ data: Data, to target: URL, mode: mode_t) throws {
        let temporary = target.deletingLastPathComponent().appending(
            path: ".\(target.lastPathComponent).\(UUID().uuidString).tmp")
        let path = temporary.path(percentEncoded: false)
        let fd = open(path, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, mode)
        guard fd >= 0 else { throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO) }
        let written = data.withUnsafeBytes { write(fd, $0.baseAddress, $0.count) }
        let synced = fsync(fd) == 0
        close(fd)
        guard written == data.count, synced,
            rename(path, target.path(percentEncoded: false)) == 0
        else {
            let code = POSIXErrorCode(rawValue: errno) ?? .EIO
            unlink(path)
            throw POSIXError(code)
        }
    }
}

/// One at a time, in order: turning a browser on or off waits on the Inbox and the registry.
actor Turnstile {
    private var busy = false
    private var waiting: [CheckedContinuation<Void, Never>] = []

    func enter() async {
        guard busy else {
            busy = true
            return
        }
        await withCheckedContinuation { waiting.append($0) }
    }

    func leave() {
        if waiting.isEmpty { busy = false } else { waiting.removeFirst().resume() }
    }
}
