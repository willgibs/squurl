import Foundation
import SquurlModels

/// The contents of `library.json`.
public struct LibraryManifest: Codable, Hashable, Sendable {
    public var id: LibraryID
    public var name: String
    public var formatVersion: Int
    public var createdAt: Date

    public init(id: LibraryID, name: String, formatVersion: Int, createdAt: Date) {
        self.id = id
        self.name = name
        self.formatVersion = formatVersion
        self.createdAt = createdAt
    }
}

/// Something the user should know about a library that does not stop it opening.
public enum LibraryWarning: Hashable, Sendable {
    /// The library sits in a folder a sync service rewrites (iCloud Drive, Dropbox...). SQLite
    /// files there can be corrupted or forked by the sync client.
    case cloudSynced(provider: String)
}

/// Paths inside a `.squurllibrary` package:
///
/// ```
/// Name.squurllibrary/
///   library.json        id, name, formatVersion, createdAt
///   squurl.db           SQLite in WAL mode
///   squurl.lock         advisory lock held while the library is open
///   originals/YYYY/MM/  the user's files, never rewritten
///   derived/            thumbnails, posters, vectors: regenerable
///   snapshots/          database snapshots
/// ```
public struct LibraryPackage: Hashable, Sendable {
    public static let pathExtension = "squurllibrary"
    /// The largest manifest read; the app writes a few hundred bytes.
    static let manifestMaxBytes = 1 << 20

    /// At most `maxBytes + 1` bytes of a file: enough to refuse an oversized one unread.
    /// An ordinary file alone: a link can name any file, and a pipe keeps its reader waiting.
    static func read(_ url: URL, maxBytes: Int) throws -> Data {
        let file = open(
            url.path(percentEncoded: false), O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        guard file >= 0 else {
            let code = POSIXErrorCode(rawValue: errno) ?? .EIO
            // As a `FileHandle` says it: that nobody allowed it is no word about the file.
            if [.EACCES, .EPERM].contains(code) { throw CocoaError(.fileReadNoPermission) }
            throw POSIXError(code)
        }
        let handle = FileHandle(fileDescriptor: file, closeOnDealloc: true)
        defer { try? handle.close() }
        var info = stat()
        guard fstat(file, &info) == 0, info.st_mode & S_IFMT == S_IFREG else {
            throw POSIXError(.EFTYPE)
        }
        return try handle.read(upToCount: maxBytes + 1) ?? Data()
    }

    public let root: URL

    public init(root: URL) { self.root = root.standardizedFileURL }

    public var manifestURL: URL { root.appending(path: "library.json") }
    public var databaseURL: URL { root.appending(path: "squurl.db") }
    /// Held (with `flock`) while a store has the library open.
    var lockURL: URL { root.appending(path: "squurl.lock") }
    /// Present only between a clean close and the next open. Holds when the library was last changed
    /// (`LibraryStore.lastChanged`), in milliseconds; empty where nothing was, and from an earlier Squurl.
    var cleanCloseURL: URL { root.appending(path: "squurl.closed") }
    public var originalsURL: URL { root.appending(path: "originals", directoryHint: .isDirectory) }
    public var derivedURL: URL { root.appending(path: "derived", directoryHint: .isDirectory) }
    public var snapshotsURL: URL { root.appending(path: "snapshots", directoryHint: .isDirectory) }

    /// Resolves a path stored in the database (relative to the package root).
    public func url(forRelativePath path: String) -> URL { root.appending(path: path) }

    /// Creates the folder structure and `library.json`. Fails if anything is already there.
    func create(name: String, now: Date) throws -> LibraryManifest {
        let files = FileManager.default
        if files.fileExists(atPath: root.path) {
            throw StoreError.alreadyExists(root.lastPathComponent)
        }
        let manifest = LibraryManifest(
            id: .generate(at: now), name: name, formatVersion: Schema.formatVersion,
            createdAt: Date(timeIntervalSince1970: (now.timeIntervalSince1970).rounded(.down)))
        // The package's own folder fails when somebody made it a moment ago: what goes when the rest
        // fails is only ever what was made here.
        try files.createDirectory(
            at: root.deletingLastPathComponent(), withIntermediateDirectories: true)
        try files.createDirectory(at: root, withIntermediateDirectories: false)
        do {
            for url in [originalsURL, derivedURL, snapshotsURL] {
                try files.createDirectory(at: url, withIntermediateDirectories: true)
            }
            try writeManifest(manifest)
        } catch {
            try? files.removeItem(at: root)
            throw error
        }
        return manifest
    }

    func readManifest() throws -> LibraryManifest {
        // A package someone else made may be opened, so the manifest is bounded and counted
        // before it is decoded (it is a few hundred bytes when the app writes it).
        let data: Data
        do { data = try Self.read(manifestURL, maxBytes: Self.manifestMaxBytes) } catch let error
            as CocoaError
            where [.fileReadNoPermission, .fileWriteNoPermission].contains(error.code)
        {
            // It may well be one: macOS did not allow its disk, or its folder is somebody else's. A
            // `FileHandle` says "write" for a file it may not read.
            throw error
        } catch { throw StoreError.notALibrary(root.lastPathComponent) }
        guard JSONGuard.check(data, maxBytes: Self.manifestMaxBytes) == nil else {
            throw StoreError.notALibrary(root.lastPathComponent)
        }
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        do {
            return try decoder.decode(LibraryManifest.self, from: data)
        } catch {
            throw StoreError.notALibrary(root.lastPathComponent)
        }
    }

    func writeManifest(_ manifest: LibraryManifest) throws {
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        try encoder.encode(manifest).write(to: manifestURL, options: .atomic)
    }

    /// Refuses a library whose `originals`, `derived` or `snapshots` entry is a symbolic link
    /// (the store would read, write and prune through it, outside the library), a plain file, or
    /// a folder this user cannot read and write. Read with `lstat`, so the link itself is judged.
    /// Who owns a folder is not a reason: a library on a shared drive opens when it can be used.
    /// A missing folder passes (`ensureFolders` makes it).
    func checkFolders() throws {
        for url in [originalsURL, derivedURL, snapshotsURL] {
            // No trailing slash: `lstat("snapshots/")` would follow the link.
            let entry = root.appending(path: url.lastPathComponent, directoryHint: .notDirectory)
            var info = stat()
            guard lstat(entry.path(percentEncoded: false), &info) == 0 else { continue }
            let name = url.lastPathComponent
            switch info.st_mode & S_IFMT {
            case S_IFLNK: throw StoreError.unsafeFolder(name)
            case S_IFDIR:
                if access(entry.path(percentEncoded: false), R_OK | W_OK | X_OK) != 0 {
                    throw StoreError.folderNotUsable(name)
                }
            default: throw StoreError.folderIsAFile(name)
            }
        }
    }

    /// Makes a folder inside the package, with those it lies in. A link inside the library can lead out
    /// of it, so what is there already is looked at first: nothing is made through one.
    public func makeFolder(_ folder: URL) throws {
        var there = folder.standardizedFileURL
        var info = stat()
        while lstat(there.path, &info) != 0 {
            guard errno == ENOENT, there.path.utf8.count > root.path.utf8.count else { break }
            there.deleteLastPathComponent()
        }
        // Its disk can have gone, or its folder was moved while it is open. No folder is made in the
        // library's place then: what is saved would lie there, apart from the library that names it.
        guard let base = Self.real(root) else { throw CocoaError(.fileNoSuchFile) }
        guard let real = Self.real(there), real == base || real.hasPrefix(base + "/") else {
            throw StoreError.unsafeFolder(folder.lastPathComponent)
        }
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    }

    /// Where a path leads once every link in it is followed; nil when that is nowhere.
    static func real(_ url: URL) -> String? {
        guard let path = realpath(url.path(percentEncoded: false), nil) else { return nil }
        defer { free(path) }
        return String(cString: path)
    }

    /// Deletes a folder of `tmp`, whatever is in it. Never through a link: with one in `tmp`'s place
    /// the folder of that name lies outside the library and is someone else's. A link in the
    /// folder's own place only goes itself.
    public func removeTemporary(_ name: String) {
        let tmp = root.appending(path: "tmp", directoryHint: .notDirectory)
        var info = stat()
        guard lstat(tmp.path(percentEncoded: false), &info) == 0, info.st_mode & S_IFMT == S_IFDIR
        else { return }
        try? FileManager.default.removeItem(
            at: tmp.appending(path: name, directoryHint: .notDirectory))
    }

    /// Ensures the regenerable folders exist (they may be deleted to save space).
    func ensureFolders() throws {
        for url in [originalsURL, derivedURL, snapshotsURL] {
            try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        }
    }

    /// Warnings about where the library lives.
    func warnings() -> [LibraryWarning] {
        if let provider = Self.cloudProvider(for: root) {
            return [.cloudSynced(provider: provider)]
        }
        return []
    }

    /// The sync service that manages a path, if any. Checks the path first (cheap, and works
    /// for folders that do not exist yet), then asks the file system about ubiquity.
    static func cloudProvider(for url: URL) -> String? {
        let path = url.standardizedFileURL.path
        let markers: [(String, String)] = [
            ("/Library/Mobile Documents/", "iCloud Drive"),
            ("/Library/CloudStorage/Dropbox", "Dropbox"),
            ("/Library/CloudStorage/GoogleDrive", "Google Drive"),
            ("/Library/CloudStorage/OneDrive", "OneDrive"),
            ("/Library/CloudStorage/Box", "Box"),
            ("/Library/CloudStorage/", "a cloud storage provider"),
            ("/Dropbox/", "Dropbox"),
            ("/Google Drive/", "Google Drive"),
            ("/OneDrive/", "OneDrive"),
        ]
        for (marker, provider) in markers where (path + "/").contains(marker) {
            return provider
        }
        var probe: URL? = url
        while let current = probe, current.path != "/" {
            if let values = try? current.resourceValues(forKeys: [.isUbiquitousItemKey]),
                values.isUbiquitousItem == true
            {
                return "iCloud Drive"
            }
            if FileManager.default.fileExists(atPath: current.path) { break }
            probe = current.deletingLastPathComponent()
        }
        return nil
    }
}
