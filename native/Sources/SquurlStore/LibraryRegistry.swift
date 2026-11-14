import Foundation
import SquurlModels

/// The libraries this Mac knows about, kept as a small JSON file (by default in Application
/// Support). The registry is a convenience list: the package on disk stays the source of truth.
public struct LibraryRegistry: Sendable {
    /// The largest `libraries.json` read.
    static let maxFileBytes = 4 << 20

    public struct Entry: Codable, Hashable, Sendable {
        public var id: LibraryID
        public var name: String
        /// The package location. Local to this Mac; never synced or committed.
        public var path: String
        public var lastOpenedAt: Date?

        public var url: URL { URL(filePath: path, directoryHint: .isDirectory) }
    }

    private struct File: Codable {
        var version = 1
        var libraries: [Entry] = []
        var lastOpened: LibraryID?
    }

    public let fileURL: URL

    public init(fileURL: URL) { self.fileURL = fileURL }

    /// `~/Library/Application Support/Squurl/libraries.json`.
    public static func standard() throws -> LibraryRegistry {
        let support = try FileManager.default.url(
            for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil,
            create: true)
        return LibraryRegistry(fileURL: support.appending(path: "Squurl/libraries.json"))
    }

    public func entries() throws -> [Entry] { try load().libraries }

    /// The library opened most recently, if it is still registered.
    public func lastOpened() throws -> Entry? {
        let file = try load()
        return file.libraries.first { $0.id == file.lastOpened }
    }

    /// Adds or refreshes a library and marks it as the last one opened.
    public func register(_ manifest: LibraryManifest, at root: URL, openedAt: Date = Date())
        throws
    {
        var file = try load()
        let entry = Entry(
            id: manifest.id, name: manifest.name, path: root.standardizedFileURL.path,
            lastOpenedAt: openedAt)
        if let index = file.libraries.firstIndex(where: { $0.id == manifest.id }) {
            file.libraries[index] = entry
        } else {
            file.libraries.append(entry)
        }
        file.lastOpened = manifest.id
        try save(file)
    }

    /// Forgets a library. The package itself is left alone.
    public func remove(_ id: LibraryID) throws {
        var file = try load()
        file.libraries.removeAll { $0.id == id }
        if file.lastOpened == id { file.lastOpened = nil }
        try save(file)
    }

    private func load() throws -> File {
        guard FileManager.default.fileExists(atPath: fileURL.path) else { return File() }
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        // Bounded and counted before decoding: any process of this user can write the file.
        let data = try LibraryPackage.read(fileURL, maxBytes: Self.maxFileBytes)
        guard JSONGuard.check(data, maxBytes: Self.maxFileBytes) == nil else {
            throw CocoaError(.fileReadCorruptFile, userInfo: [NSFilePathErrorKey: fileURL.path])
        }
        return try decoder.decode(File.self, from: data)
    }

    private func save(_ file: File) throws {
        try FileManager.default.createDirectory(
            at: fileURL.deletingLastPathComponent(), withIntermediateDirectories: true)
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        try encoder.encode(file).write(to: fileURL, options: .atomic)
    }
}
