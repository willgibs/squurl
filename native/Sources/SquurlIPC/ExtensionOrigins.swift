import CoreFoundation
import Foundation
import SquurlModels

/// The extensions that the app and its native host serve (docs/protocols/native-host.md, "Allowed
/// origins"): the release ids compiled in, plus the ones the app lists in a file of its own, which
/// it writes when the person turns on a development extension. Both programs ask here, so neither
/// can serve one that the other refuses.
public enum ExtensionOrigins {
    /// The Chrome Web Store ids. None yet: the store listing does not exist.
    public static let releaseIDs: [String] = []
    /// The app's list, below its support folder.
    public static let listFile = ["credentials", "extension-origins.json"]
    public static let maxListBytes = 4096

    public static var released: Set<String> { Set(releaseIDs.map(origin)) }

    public static func origin(_ id: String) -> String { "chrome-extension://\(id)/" }

    /// What the app's list holds; nothing when it is too large or malformed in any way, so a bad
    /// list only ever leaves the release ids.
    public static func listed(_ bytes: Data) -> Set<String> {
        guard
            bytes.first == 0x7B,  // `{`: no byte-order mark, no other encoding
            JSONGuard.check(bytes, maxBytes: maxListBytes, maxDepth: 2) == nil,
            let object = (try? JSONSerialization.jsonObject(with: bytes)) as? [String: Any],
            object.count == 2, let version = object["v"] as? NSNumber, version == 1,
            CFGetTypeID(version) != CFBooleanGetTypeID(),
            let origins = object["origins"] as? [String], origins.count <= 16,
            origins.allSatisfy(isOrigin)
        else { return [] }
        return Set(origins)
    }

    /// `chrome-extension://` and an extension id (32 letters a to p), then `/`, exactly.
    public static func isOrigin(_ text: String) -> Bool {
        let prefix = "chrome-extension://"
        let bytes = Array(text.utf8)
        guard bytes.count == prefix.utf8.count + 33, text.hasPrefix(prefix), bytes.last == 0x2F
        else { return false }
        return bytes[prefix.utf8.count..<(bytes.count - 1)].allSatisfy {
            (0x61...0x70).contains($0)
        }
    }
}
