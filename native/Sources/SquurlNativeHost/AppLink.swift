import Darwin
import Foundation

/// The two things the extension's popup may ask of the app itself (native-host.md, "Show and
/// open"): bring the window forward with a save shown, and, only on the person's click on Open
/// Squurl, start the app in plain sight. Nothing else here starts or reaches the app.
struct AppLink: Sendable {
    /// The app bundle this host lives in (`Squurl.app/Contents/Helpers/SquurlNativeHost`); nil
    /// for a host outside an app bundle (a test, a development build), which opens nothing.
    var bundle: URL?
    /// The bundle's identifier, which names the show notification (as `SingleInstance` does).
    var bundleID: String?
    /// Posts the show notification: its name, its object (the support folder) and the item.
    var post: @Sendable (_ name: String, _ folder: String, _ item: String) -> Void = AppLink
        .postShow
    /// Starts the app bundle in front; true when the system took the request.
    var launch: @Sendable (URL) -> Bool = AppLink.openInFront

    /// The key beside the folder that carries the item to show (read by `SingleInstance`).
    static let itemKey = "item"

    /// `SingleInstance.showWindowName`: per bundle, the same rule in both places.
    static func showWindowName(bundleID: String?) -> String {
        (bundleID ?? "com.squurl.app") + ".show-window"
    }

    /// The bundle around an executable at `Contents/Helpers/<name>` of an `.app`, with its id.
    static func enclosing(executable: URL?) -> (bundle: URL, id: String?)? {
        guard let executable = executable?.resolvingSymlinksInPath() else { return nil }
        let helpers = executable.deletingLastPathComponent()
        let contents = helpers.deletingLastPathComponent()
        let app = contents.deletingLastPathComponent()
        guard helpers.lastPathComponent == "Helpers", contents.lastPathComponent == "Contents",
            app.pathExtension == "app",
            FileManager.default.fileExists(atPath: contents.appending(path: "Info.plist").path)
        else { return nil }
        return (app, Bundle(url: app)?.bundleIdentifier)
    }

    /// The real one: the bundle this process's executable is in.
    static func standard() -> AppLink {
        let found = enclosing(executable: Bundle.main.executableURL)
        return AppLink(bundle: found?.bundle, bundleID: found?.id)
    }

    /// An item id as the contract writes it: `itm_` and a 26-character ULID.
    static func isItemID(_ text: String) -> Bool {
        let bytes = Array(text.utf8)
        guard bytes.count == 30, text.hasPrefix("itm_") else { return false }
        let alphabet = Set("0123456789ABCDEFGHJKMNPQRSTVWXYZ".utf8)
        let body = bytes[4...]
        return (0x30...0x37).contains(body.first ?? 0) && body.allSatisfy(alphabet.contains)
    }

    /// The folder as the app names it in `SingleInstance.canonical`: links resolved.
    static func canonical(_ folder: String) -> String {
        guard let resolved = realpath(folder, nil) else {
            return URL(filePath: folder).standardizedFileURL.path(percentEncoded: false)
        }
        defer { free(resolved) }
        return String(cString: resolved)
    }

    static func postShow(name: String, folder: String, item: String) {
        DistributedNotificationCenter.default().postNotificationName(
            Notification.Name(name), object: folder, userInfo: [itemKey: item],
            deliverImmediately: true)
    }

    /// `/usr/bin/open <bundle>`: Launch Services starts the app, or brings it forward, in front.
    static func openInFront(_ bundle: URL) -> Bool {
        let process = Process()
        process.executableURL = URL(filePath: "/usr/bin/open")
        process.arguments = [bundle.path(percentEncoded: false)]
        process.standardInput = FileHandle.nullDevice
        process.standardOutput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        do { try process.run() } catch { return false }
        process.waitUntilExit()
        return process.terminationStatus == 0
    }
}
