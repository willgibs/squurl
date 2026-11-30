import Darwin
import Foundation
import Synchronization

/// The browser extension's side of the app (`docs/protocols/native-host.md`): the `extension`
/// client and its token, the app's list of allowed origins in
/// `credentials/extension-origins.json`, and the native-messaging manifests that point the
/// browsers at the bundled `SquurlNativeHost`.
public final class BrowserExtension: Sendable {
    /// The one extension client's label (and kind).
    public static let label = "extension"
    /// The Chrome Web Store ids. None yet; keep in step with `SquurlNativeHost`'s list.
    public static let releaseIDs: [String] = []
    /// The unpacked development extension, pinned by its manifest's `key`.
    public static let developmentID = "kgeiakilgojlhohfecjofdodmhpgbmaf"
    /// Launch with `SQUURL_DEV_EXTENSION=1` to put the development extension on the list;
    /// without it, the next launch takes it off.
    public static let developmentEnvironment = "SQUURL_DEV_EXTENSION"
    public static let manifestName = "com.squurl.host.json"

    /// Each browser's data folder under `ServicePaths.browserRoot` (native-host.md's table).
    public static let browsers: [(name: String, folder: String)] = [
        ("Google Chrome", "Google/Chrome"),
        ("Google Chrome Beta", "Google/Chrome Beta"),
        ("Google Chrome Canary", "Google/Chrome Canary"),
        ("Chromium", "Chromium"),
        ("Microsoft Edge", "Microsoft Edge"),
        ("Brave", "BraveSoftware/Brave-Browser"),
        ("Arc", "Arc/User Data"),
    ]

    public static func origin(_ id: String) -> String { "chrome-extension://\(id)/" }

    let paths: ServicePaths
    private let allowed: Mutex<Set<String>>

    init(paths: ServicePaths) {
        self.paths = paths
        allowed = Mutex(Self.releaseOrigins.union(Self.readList(paths.originsFile)))
    }

    static var releaseOrigins: Set<String> { Set(releaseIDs.map(origin)) }

    /// The origins the service accepts and every manifest lists: the release ids plus the list.
    public func origins() -> Set<String> { allowed.withLock { $0 } }

    /// At launch: puts the development origin on the list or takes it off, then turns the
    /// extension on (development) or rewrites the manifests where it is already on, since the app
    /// may have moved.
    func launch(developmentExtension: Bool, service: AppService) async {
        let before = Self.readList(paths.originsFile)
        var listed = before
        let dev = Self.origin(Self.developmentID)
        if developmentExtension { listed.insert(dev) } else { listed.remove(dev) }
        if listed != before {
            do { try writeList(listed) } catch {
                AppService.log.error("extension origins not written: \(error, privacy: .public)")
            }
        }
        allowed.withLock { $0 = Self.releaseOrigins.union(Self.readList(paths.originsFile)) }
        if developmentExtension {
            await turnOn(service)
        } else if origins().isEmpty {
            // No extension may connect, so its credential should not stay at rest.
            await turnOff(service)
        } else if await isOn(service) {
            rewriteManifests(service)
        }
    }

    /// Revokes the `extension` client (which deletes its token) and removes its record, through
    /// the registry's own commands. Switching the extension on again makes a fresh client.
    func turnOff(_ service: AppService) async {
        let clients =
            await service.appCall("clients.list", [:])?["clients"] as? [[String: Any]] ?? []
        for record in clients where record["label"] as? String == Self.label {
            guard let id = record["id"] as? String else { continue }
            if record["state"] as? String != "revoked",
                await service.appCall("clients.revoke", ["id": id]) == nil
            {
                AppService.log.error("the extension client was not revoked")
                continue
            }
            if await service.appCall("clients.remove", ["id": id]) == nil {
                AppService.log.error("the extension client was revoked but not removed")
            } else {
                AppService.log.notice("the extension is off: its client and token were removed")
            }
        }
    }

    /// Whether the `extension` client is active.
    func isOn(_ service: AppService) async -> Bool {
        await AppService.inboxClient(
            .extension, service: service.service, app: service.appIdentity) != nil
    }

    /// Creates the `extension` client and its token when there is none, then writes the
    /// manifests.
    public func turnOn(_ service: AppService) async {
        if await !isOn(service) {
            let created = await service.appCall(
                "clients.create",
                [
                    "kind": "extension", "label": Self.label, "name": "Browser extension",
                    "scopes": ["read", "add"], "setup": "extension",
                ])
            if created == nil { AppService.log.error("the extension client was not created") }
        }
        rewriteManifests(service)
    }

    /// Writes a manifest for every browser whose data folder exists and tells the join.
    /// Writes nothing, and removes nothing, while the app runs from a place that will vanish: a
    /// manifest pointing there would have the browser start a host that is gone.
    func rewriteManifests(_ service: AppService) {
        if paths.judgesAppPlace, let place = Self.transientPlace(of: paths.helpers) {
            AppService.log.notice(
                "no browser manifests written: the app is \(place, privacy: .public); move it to Applications"
            )
            return
        }
        let origins = origins().sorted()
        for browser in Self.browsers {
            let data = paths.browserRoot.appending(
                path: browser.folder, directoryHint: .isDirectory)
            guard FileManager.default.fileExists(atPath: data.path(percentEncoded: false)) else {
                continue
            }
            let folder = data.appending(path: "NativeMessagingHosts", directoryHint: .isDirectory)
            do {
                try FileManager.default.createDirectory(
                    at: folder, withIntermediateDirectories: true)
                try Self.writeAtomically(
                    try Self.manifest(host: paths.nativeHost, origins: origins),
                    to: folder.appending(path: Self.manifestName), mode: 0o644)
            } catch {
                AppService.log.error(
                    "no manifest for \(browser.name, privacy: .public): \(error, privacy: .public)")
            }
        }
        service.join.browserManifestsRewritten()
    }

    /// Why the app at `helpers` runs from a place that will vanish, or nil when it stays put:
    /// translocated by Gatekeeper, inside a temporary folder, or on a read-only disk image.
    static func transientPlace(of helpers: URL) -> String? {
        let given = helpers.path(percentEncoded: false)
        var paths = [given]
        if let real = realpath(given, nil) {
            paths.append(String(cString: real))
            free(real)
        }
        if paths.contains(where: { $0.split(separator: "/").contains("AppTranslocation") }) {
            return "translocated"
        }
        let temporary = FileManager.default.temporaryDirectory.path(percentEncoded: false)
        let roots = ["/private/var/folders/", "/var/folders/", "/private/tmp/", "/tmp/", temporary]
        if paths.contains(where: { path in roots.contains { path.hasPrefix($0) } }) {
            return "in a temporary folder"
        }
        if paths.contains(where: { $0.hasPrefix("/Volumes/") }),
            (try? helpers.resourceValues(forKeys: [.volumeIsReadOnlyKey]))?.volumeIsReadOnly
                == true
        {
            return "on a read-only disk image"
        }
        return nil
    }

    static func manifest(host: URL, origins: [String]) throws -> Data {
        let object: [String: Any] = [
            "name": "com.squurl.host", "description": "Squurl",
            "path": host.path(percentEncoded: false), "type": "stdio",
            "allowed_origins": origins,
        ]
        return try JSONSerialization.data(
            withJSONObject: object, options: [.sortedKeys, .withoutEscapingSlashes])
    }

    func writeList(_ origins: Set<String>) throws {
        let file = paths.originsFile
        if origins.isEmpty {
            if unlink(file.path(percentEncoded: false)) != 0, errno != ENOENT {
                throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO)
            }
            return
        }
        let folder = file.deletingLastPathComponent()
        try FileManager.default.createDirectory(
            at: folder, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        let body = try JSONSerialization.data(
            withJSONObject: ["v": 1, "origins": origins.sorted()] as [String: Any],
            options: [.sortedKeys, .withoutEscapingSlashes])
        try Self.writeAtomically(body, to: file, mode: 0o600)
    }

    /// The list as the host reads it; empty when missing or not exactly the documented shape.
    static func readList(_ file: URL) -> Set<String> {
        guard let data = try? Data(contentsOf: file), data.count <= 4096,
            let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
            object.count == 2, let v = object["v"] as? NSNumber,
            CFGetTypeID(v) != CFBooleanGetTypeID(), v == 1,
            let origins = object["origins"] as? [String], origins.count <= 16,
            origins.allSatisfy(isOrigin)
        else { return [] }
        return Set(origins)
    }

    static func isOrigin(_ text: String) -> Bool {
        let prefix = "chrome-extension://"
        guard text.hasPrefix(prefix), text.hasSuffix("/") else { return false }
        let id = text.utf8.dropFirst(prefix.utf8.count).dropLast()
        return id.count == 32 && id.allSatisfy { (0x61...0x70).contains($0) }
    }

    /// A temporary file in the same folder, then `rename` over the target, so a link planted at
    /// the target is replaced rather than written through.
    static func writeAtomically(_ data: Data, to target: URL, mode: mode_t) throws {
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

extension ServicePaths {
    /// `credentials/extension-origins.json`, beside the extension's token.
    var originsFile: URL {
        supportFolder.appending(path: "credentials/extension-origins.json")
    }
}
