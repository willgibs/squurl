import Foundation
import SquurlIPC

/// What the page is told about updates: the reply of `shell.updateState` and the payload of
/// `shell.updateChanged` (BRIDGE.md, "Updates"). About the app, not the library, so never a
/// Core API command. Every optional is written as `null`, never left out.
public struct UpdateState: Equatable, Sendable, Encodable {
    public enum Phase: String, Sendable, Encodable {
        case off, idle, checking, downloading, ready, installing, failed
    }
    /// Why the phase is `off`.
    public enum Reason: String, Sendable, Encodable {
        /// The bundle carries no update key (every build until the key is made, and the checks').
        case notSetUp = "not-set-up"
        /// `AppPlace.transient` says the app runs from a disk image, translocated or a temporary folder.
        case notInApplications = "not-in-applications"
    }
    /// Why the phase is `failed`. With `available` set, that version failed to download or
    /// install; with `available` null, the check itself failed.
    public enum Failure: String, Sendable, Encodable {
        case offline
        case badSignature = "bad-signature"
        case other
    }

    public var phase: Phase
    public var reason: Reason?
    public var automatic: Bool
    public var current: String
    public var available: String?
    /// The end of the last attempt, failed or not (ISO 8601).
    public var lastChecked: String?
    public var error: Failure?
    /// The note for `available` was dismissed.
    public var noteDismissed: Bool
    /// The version before this one, on the first runs after an update until acknowledged.
    public var updatedFrom: String?

    enum CodingKeys: String, CodingKey {
        case phase, reason, automatic, current, available, lastChecked, error, noteDismissed
        case updatedFrom
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(phase, forKey: .phase)
        try c.encode(reason, forKey: .reason)
        try c.encode(automatic, forKey: .automatic)
        try c.encode(current, forKey: .current)
        try c.encode(available, forKey: .available)
        try c.encode(lastChecked, forKey: .lastChecked)
        try c.encode(error, forKey: .error)
        try c.encode(noteDismissed, forKey: .noteDismissed)
        try c.encode(updatedFrom, forKey: .updatedFrom)
    }

    /// The state as JSON text, for a reply or an event.
    public var json: String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        return (try? encoder.encode(self)).map { String(decoding: $0, as: UTF8.self) } ?? "null"
    }

    /// Whether version `a` is older than `b`, comparing dotted numbers ("1.0" is "1.0.0").
    /// Text that is not dotted numbers is never older.
    static func isOlder(_ a: String, than b: String) -> Bool {
        func numbers(_ v: String) -> [Int]? {
            let parts = v.split(separator: ".", omittingEmptySubsequences: false)
            let values = parts.map { part in
                part.allSatisfy(\.isASCII) ? Int(part) : nil
            }
            guard (1...4).contains(values.count), values.allSatisfy({ ($0 ?? -1) >= 0 })
            else { return nil }
            return values.compactMap { $0 } + Array(repeating: 0, count: 4 - values.count)
        }
        guard let x = numbers(a), let y = numbers(b) else { return false }
        return x.lexicographicallyPrecedes(y)
    }
}

/// `updates.json` in the support folder: the version whose note was dismissed, the last version
/// that ran, and the version that was ready when Squurl quit. Sparkle keeps its own settings in
/// the app's defaults; nothing else of the updater is kept here.
public struct UpdatesFile: Sendable {
    public struct Record: Codable, Equatable, Sendable {
        public var noteDismissed: String?
        public var lastRun: String?
        public var readyAtQuit: String?

        public init(
            noteDismissed: String? = nil, lastRun: String? = nil, readyAtQuit: String? = nil
        ) {
            self.noteDismissed = noteDismissed
            self.lastRun = lastRun
            self.readyAtQuit = readyAtQuit
        }

        public func encode(to encoder: any Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(noteDismissed, forKey: .noteDismissed)
            try c.encode(lastRun, forKey: .lastRun)
            try c.encode(readyAtQuit, forKey: .readyAtQuit)
        }
    }

    /// A version kept here is at most this long; anything longer reads as nothing.
    static let maxVersion = 32

    public let url: URL

    public init(url: URL) { self.url = url }

    /// `updates.json` in `supportFolder`.
    public static func file(in supportFolder: URL) -> URL {
        supportFolder.appending(path: "updates.json")
    }

    /// What the file holds; a file that is missing, damaged or another's reads as empty.
    public func load() -> Record {
        let folder = url.deletingLastPathComponent().path(percentEncoded: false)
        guard
            case .data(let data) = PrivateFile.read(
                supportFolder: folder, [url.lastPathComponent], maxBytes: 4096),
            var record = try? JSONDecoder().decode(Record.self, from: data)
        else { return Record() }
        func kept(_ v: String?) -> String? {
            v.flatMap { (1...Self.maxVersion).contains($0.unicodeScalars.count) ? $0 : nil }
        }
        record.noteDismissed = kept(record.noteDismissed)
        record.lastRun = kept(record.lastRun)
        record.readyAtQuit = kept(record.readyAtQuit)
        return record
    }

    /// Writes the record atomically, readable by this user only. A failure costs only the note's
    /// memory, so it is not reported.
    public func save(_ record: Record) {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        guard let data = try? encoder.encode(record) else { return }
        try? FileManager.default.createDirectory(
            at: url.deletingLastPathComponent(), withIntermediateDirectories: true,
            attributes: [.posixPermissions: 0o700])
        try? data.write(to: url, options: .atomic)
        try? FileManager.default.setAttributes(
            [.posixPermissions: 0o600], ofItemAtPath: url.path(percentEncoded: false))
    }
}
