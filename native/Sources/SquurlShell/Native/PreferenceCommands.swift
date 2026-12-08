import Foundation
import SquurlIPC

/// The person's choices about how this copy of the app shows things (the card size, for one),
/// kept on this Mac in `preferences.json` in the support folder, beside `window.json`, so a debug
/// session (`SQUURL_SUPPORT`) and every check keeps its own. Not library content, so not a Core
/// API command: only the page reaches it, through `shell.loadPreferences` and
/// `shell.setPreference` (BRIDGE.md, "Preferences"). A flat table of text keys and text values;
/// the host never looks inside a value (the page keeps JSON there).
public struct PreferenceFile: Sendable {
    /// A key is 1 to this many characters: a lowercase letter, then letters, digits, `.`, `_`,
    /// `:` or `-` (`^[a-z][A-Za-z0-9._:-]*$`).
    static let maxKey = 80
    /// A value is text of at most this many bytes of UTF-8.
    static let maxValueBytes = 16_384
    static let maxKeys = 128
    /// A larger file reads as empty, so no change may make the file larger than this.
    static let maxFileBytes = 1 << 20

    public let url: URL

    public init(url: URL) { self.url = url }

    /// `preferences.json` in `supportFolder`.
    public static func file(in supportFolder: URL) -> URL {
        supportFolder.appending(path: "preferences.json")
    }

    /// Every stored value. A file that is missing, unreadable, larger than 1 MiB or not a table
    /// within the bounds reads as empty, and the next write replaces it: damage costs the
    /// choices, never a launch, and nothing is said.
    public func load() -> [String: String] {
        // As `window.json`: a regular file of this user's, opened without following a link or
        // blocking (a FIFO), and read no further than the cap.
        let folder = url.deletingLastPathComponent().path(percentEncoded: false)
        guard
            case .data(let data) = PrivateFile.read(
                supportFolder: folder, [url.lastPathComponent], maxBytes: Self.maxFileBytes),
            let values = try? JSONDecoder().decode([String: String].self, from: data),
            values.count <= Self.maxKeys,
            values.allSatisfy({ Self.isKey($0.key) && $0.value.utf8.count <= Self.maxValueBytes })
        else { return [:] }
        return values
    }

    /// Stores `value` under `key`, or removes the key when `value` is nil, and writes the file
    /// whole. A key or a value out of bounds, a 129th key, or a change that would make the file
    /// larger than it may be read is refused (`bad_request`), never cut short, and changes
    /// nothing.
    public func set(_ key: String, to value: String?) throws {
        guard Self.isKey(key) else {
            throw BridgeError.badRequest(
                "a preference key is 1 to \(Self.maxKey) characters: a lowercase letter, then"
                    + " letters, digits, '.', '_', ':' or '-'")
        }
        var values = load()
        if let value {
            guard value.utf8.count <= Self.maxValueBytes else {
                throw BridgeError.badRequest(
                    "a preference value is at most \(Self.maxValueBytes) bytes of UTF-8")
            }
            guard values[key] != nil || values.count < Self.maxKeys else {
                throw BridgeError.badRequest("at most \(Self.maxKeys) preferences are kept")
            }
        }
        values[key] = value
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        guard let data = try? encoder.encode(values) else {
            throw BridgeError.failed("the preferences could not be written")
        }
        guard value == nil || data.count <= Self.maxFileBytes else {
            throw BridgeError.badRequest("the preferences would pass \(Self.maxFileBytes) bytes")
        }
        // Atomic, as `window.json`: a new file renamed over the old one (or over a link in its
        // place, never through it). Only this user may write it, as `load` asks.
        do { try data.write(to: url, options: .atomic) } catch {
            throw BridgeError.failed("the preferences were not saved")
        }
        try? FileManager.default.setAttributes(
            [.posixPermissions: 0o600], ofItemAtPath: url.path(percentEncoded: false))
    }

    static func isKey(_ key: String) -> Bool {
        let scalars = key.unicodeScalars
        guard (1...maxKey).contains(scalars.count), let first = scalars.first,
            ("a"..."z").contains(first)
        else { return false }
        return scalars.allSatisfy { scalar in
            ("a"..."z").contains(scalar) || ("A"..."Z").contains(scalar)
                || ("0"..."9").contains(scalar) || "._:-".unicodeScalars.contains(scalar)
        }
    }
}

extension PreferenceFile {
    /// What the page sends to `shell.setPreference`. `value` must be there: text, or null to
    /// remove the key.
    struct Change: Decodable {
        var key: String
        var value: String?

        enum CodingKeys: String, CodingKey { case key, value }

        init(from decoder: any Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            key = try container.decode(String.self, forKey: .key)
            value = try container.decode(String?.self, forKey: .value)
        }
    }

    /// `shell.loadPreferences` (every stored value) and `shell.setPreference` (one change). They
    /// read and write this one file and nothing else.
    @MainActor func register(on bridge: ShellBridge) {
        bridge.register("shell.loadPreferences") { _ in ShellPayload.encode(["values": load()]) }
        bridge.register("shell.setPreference") { payload in
            let change = try ShellPayload.decode(Change.self, payload)
            try set(change.key, to: change.value)
            return "{}"
        }
    }
}
