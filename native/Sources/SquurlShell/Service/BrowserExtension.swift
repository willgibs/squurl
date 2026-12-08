import Darwin
import Foundation
import SquurlIPC
import SquurlModels
import Synchronization

/// The browser extension's side of the app (`docs/protocols/native-host.md`): the app's list of
/// allowed origins in `credentials/extension-origins.json`, and the launch step that brings the
/// browsers' manifests in line with it. Which browsers the extension is on in, and the one
/// `extension` client they share, are the service's (`ClientService.browsers`, `extension.*`).
public final class BrowserExtension: Sendable {
    /// The one extension client's label (and kind).
    public static let label = "extension"
    /// The Chrome Web Store ids. None yet; keep in step with `SquurlNativeHost`'s list.
    public static let releaseIDs: [String] = []
    /// The unpacked development extension, pinned by its manifest's `key`.
    public static let developmentID = "kgeiakilgojlhohfecjofdodmhpgbmaf"
    /// Launch with `SQUURL_DEV_EXTENSION=1` to put the development extension on the list and turn
    /// the extension on in every browser found; without it, the next launch takes the origin off
    /// the list and leaves each browser as it is.
    public static let developmentEnvironment = "SQUURL_DEV_EXTENSION"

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

    /// At launch: puts the development origin on the list or takes it off, then lets the service
    /// turn every browser on (development) or write the manifests of those that are on again,
    /// since the app may have moved. Rewritten manifests close the extension's connections.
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
        let browsers = service.service.browsers
        if let place = browsers.setup.place(), developmentExtension || browsers.anyOn {
            AppService.log.notice(
                "no browser manifests written: the app is \(Self.words(place), privacy: .public); move it to Applications"
            )
        }
        if await service.service.launchBrowsers(development: developmentExtension) {
            service.join.browserManifestsRewritten()
        }
    }

    /// Whether the `extension` client is active.
    func isOn(_ service: AppService) async -> Bool {
        guard let app = service.appIdentity else { return false }
        return await AppService.inboxClient(.extension, service: service.service, app: app) != nil
    }

    /// How the log names each place the app runs from that will vanish (`AppPlace.transient`).
    static func words(_ place: API.TransientPlace) -> String {
        switch place {
        case .translocated: "translocated"
        case .temporary: "in a temporary folder"
        case .diskImage: "on a read-only disk image"
        }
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
        try BrowserSwitch.writeAtomically(body, to: file, mode: 0o600)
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
}

extension ServicePaths {
    /// `credentials/extension-origins.json`, beside the extension's token.
    var originsFile: URL {
        supportFolder.appending(path: "credentials/extension-origins.json")
    }
}
