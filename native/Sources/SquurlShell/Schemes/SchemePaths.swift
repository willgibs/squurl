import Foundation
import UniformTypeIdentifiers

/// The two custom schemes the shell registers.
public enum ShellScheme {
    /// `squurl-app://app/<path>` serves the bundled interface and is the page origin.
    public static let app = "squurl-app"
    public static let appHost = "app"
    /// `squurl-media://media/<item id>/<variant>` serves library files with Range support.
    public static let media = "squurl-media"
    public static let mediaHost = "media"
    /// `squurl-media://opened/<item id>/<variant>` serves those of a collection file that is looked around
    /// in, and of nothing else.
    public static let openedHost = "opened"

    public static var appOrigin: String { "\(app)://\(appHost)" }
    public static var indexURL: URL { URL(string: "\(appOrigin)/index.html")! }

    public static func mediaURL(itemID: String, variant: String) -> URL? {
        guard MediaRef.isValidToken(itemID), MediaRef.isValidToken(variant) else { return nil }
        return URL(string: "\(media)://\(mediaHost)/\(itemID)/\(variant)")
    }
}

/// An item id plus a variant (for example `original`, `thumb`, `poster`).
public struct MediaRef: Hashable, Sendable, Codable {
    public var id: String
    public var variant: String
    /// The item is in a collection file that is looked around in, not in the library. Only a request for
    /// a picture can say so: what is dragged, copied or shown in Finder is the library's.
    public internal(set) var isOpened = false

    private enum CodingKeys: String, CodingKey { case id, variant }

    public init(id: String, variant: String) {
        self.id = id
        self.variant = variant
    }

    /// Ids and variants are short tokens: letters, digits, `_`, `-` and `.`, never starting with
    /// a dot. That rules out `..`, separators and hidden files before anything touches the disk.
    public static func isValidToken(_ token: String) -> Bool {
        guard (1...128).contains(token.utf8.count), !token.hasPrefix(".") else { return false }
        return token.unicodeScalars.allSatisfy { scalar in
            switch scalar {
            case "a"..."z", "A"..."Z", "0"..."9", "_", "-", ".": true
            default: false
            }
        }
    }

    public var isValid: Bool { Self.isValidToken(id) && Self.isValidToken(variant) }

    /// Parses `squurl-media://media/<id>/<variant>`, or `opened` in place of `media`. Anything else, including encoded separators
    /// or dot segments, returns nil.
    public static func parse(_ url: URL) -> MediaRef? {
        let host = url.host()
        guard url.scheme == ShellScheme.media,
            host == ShellScheme.mediaHost || host == ShellScheme.openedHost
        else { return nil }
        let parts = url.path(percentEncoded: true).split(
            separator: "/", omittingEmptySubsequences: false)
        // A leading "/" gives an empty first part: ["", id, variant].
        guard parts.count == 3, parts[0].isEmpty,
            let id = String(parts[1]).removingPercentEncoding,
            let variant = String(parts[2]).removingPercentEncoding
        else { return nil }
        var ref = MediaRef(id: id, variant: variant)
        ref.isOpened = host == ShellScheme.openedHost
        return ref.isValid ? ref : nil
    }
}

/// Many small pictures in one answer, for a library seen whole:
/// `squurl-media://media/small/<side>?ids=<item id>,<item id>,...`.
public struct SmallPicturesAsk: Hashable, Sendable {
    public var ids: [String]
    /// Of each picture, in pixels: one of `sides`.
    public var side: Int
    public static let sides = [8, 16, 32, 64]

    /// `isOne` when the address asks for some; `ask` is nil then where it asks wrongly.
    public static func parse(_ url: URL, most: Int) -> (ask: SmallPicturesAsk?, isOne: Bool) {
        guard url.scheme == ShellScheme.media, url.host() == ShellScheme.mediaHost else {
            return (nil, false)
        }
        let parts = url.path(percentEncoded: true).split(
            separator: "/", omittingEmptySubsequences: false)
        guard parts.count == 3, parts[0].isEmpty, parts[1] == "small" else { return (nil, false) }
        guard let side = Int(parts[2]), sides.contains(side),
            let query = url.query(percentEncoded: true), query.hasPrefix("ids=")
        else { return (nil, true) }
        let ids = query.dropFirst(4).split(separator: ",", omittingEmptySubsequences: false)
            .map(String.init)
        guard (1...most).contains(ids.count), ids.allSatisfy(MediaRef.isValidToken) else {
            return (nil, true)
        }
        return (SmallPicturesAsk(ids: ids, side: side), true)
    }
}

/// Maps `squurl-app://app/<path>` onto a file inside the bundled interface folder.
public enum AppPath {
    /// The file a request names, or nil when the request is not for this origin or tries to
    /// leave `root`. The file may not exist; the handler decides what to do then.
    public static func resolve(_ url: URL, root: URL) -> URL? {
        guard url.scheme == ShellScheme.app, url.host() == ShellScheme.appHost else { return nil }
        var components: [String] = []
        for raw in url.path(percentEncoded: true).split(separator: "/") {
            guard let part = String(raw).removingPercentEncoding,
                part != ".", part != "..", !part.contains("/"), !part.contains("\\"),
                !part.contains("\0")
            else { return nil }
            components.append(part)
        }
        if components.isEmpty { components = ["index.html"] }
        let base = root.standardizedFileURL.resolvingSymlinksInPath()
        var file = base
        for part in components { file.append(path: part, directoryHint: .notDirectory) }
        file = file.standardizedFileURL.resolvingSymlinksInPath()
        return contains(file, in: base) ? file : nil
    }

    /// Single-page-app fallback: an extensionless path that is not a file serves `index.html`, so
    /// client-side routes survive a reload.
    public static func isClientRoute(_ url: URL) -> Bool {
        url.lastPathComponent != "/" && url.pathExtension.isEmpty
    }

    package static func contains(_ file: URL, in root: URL) -> Bool {
        let rootPath = root.path(percentEncoded: false)
        let prefix = rootPath.hasSuffix("/") ? rootPath : rootPath + "/"
        return file.path(percentEncoded: false).hasPrefix(prefix)
    }
}

/// MIME types for files the schemes serve.
public enum MIMEType {
    public static func forFile(_ url: URL) -> String {
        let ext = url.pathExtension.lowercased()
        let base: String
        switch ext {
        case "js", "mjs": base = "text/javascript"
        case "css": base = "text/css"
        case "html", "htm": base = "text/html"
        case "json", "map": base = "application/json"
        case "wasm": base = "application/wasm"
        case "svg": base = "image/svg+xml"
        case "heic": base = "image/heic"
        case "woff2": base = "font/woff2"
        default:
            base = UTType(filenameExtension: ext)?.preferredMIMEType ?? "application/octet-stream"
        }
        let textual =
            base.hasPrefix("text/") || base == "application/json" || base == "image/svg+xml"
        return textual ? "\(base); charset=utf-8" : base
    }
}
