import Darwin
import Foundation
import SquurlModels

/// A library as Squurl remembers it: its id, and the path and the disk it was last open at.
public struct LibraryRecord: Codable, Hashable, Sendable {
    /// The disk, by what stays the same when it is connected again. Its name can be another
    /// disk's too, and so can its mount point (`/Volumes/T7 1`).
    public struct Disk: Codable, Hashable, Sendable {
        /// The volume's own number. Some volumes have none.
        public var uuid: String?
        public var name: String
        /// The disk the person's home folder is on.
        public var own: Bool
        /// The library's path below the volume's top, with links resolved.
        public var below: String

        public init(uuid: String?, name: String, own: Bool, below: String) {
            self.uuid = uuid
            self.name = name
            self.own = own
            self.below = below
        }
    }

    /// Nil when it was missing before anything was noted of it.
    public var id: LibraryID?
    /// Absolute, as it was opened: a link in it stays one.
    public var path: String
    /// Nil when it could not be told.
    public var disk: Disk?

    public init(id: LibraryID?, path: String, disk: Disk?) {
        self.id = id
        self.path = path
        self.disk = disk
    }
}

/// A library that was left for another, which a person can go back to.
public struct EarlierRecord: Codable, Hashable, Sendable {
    /// Its own, since a library that was missing before anything was noted of it has none we know.
    public var id: API.EarlierID
    public var library: LibraryRecord

    public init(id: API.EarlierID = .generate(), library: LibraryRecord) {
        self.id = id
        self.library = library
    }
}

/// Which library is the library: `library-place.json` in the support folder, a setting of this Mac
/// that is replaced in one step (`Folder.write`). Without it Squurl would open whatever lies at the
/// usual place, or make a new library there, when the person's own is on a disk that is away.
///
/// `{"v":1,"library":{id,path,disk?},"earlier":[{id,library}]?}`, or `{"v":1,"making":"<path>"}` while
/// the very first library is being made: a start that finds that and no library makes it again, where
/// one that finds a library noted and gone never does.
public struct LibraryPlaceFile: Sendable {
    public enum Content: Hashable, Sendable {
        /// No library was ever noted.
        case nothing
        case making(String)
        /// With those that were left for another, the last first.
        case library(LibraryRecord, earlier: [EarlierRecord])
        /// A newer Squurl wrote it: it is left as it is. The library is what could be read of it.
        case newer(LibraryRecord?)
        /// It cannot be read. The next write moves it aside.
        case unusable
    }

    private struct File: Codable {
        var v = 1
        var library: LibraryRecord?
        var earlier: [EarlierRecord]?
        var making: String?
    }

    static let name = "library-place.json"
    static let asideSuffix = ".unreadable"
    /// Nothing larger is read, and so nothing larger is written: hundreds of libraries fit.
    static let maxBytes = 1024 * 1024

    let support: String
    let log: @Sendable (String) -> Void
    /// Tests only: called before each file step, to simulate a crash there.
    var fault: FaultHook?

    /// `support` is the app's support folder.
    public init(support: String, log: @escaping @Sendable (String) -> Void = { _ in }) {
        self.support = support
        self.log = log
    }

    /// Never makes the support folder: whether it is there says whether Squurl was here before.
    public func load() -> Content {
        guard WatchedFolders.isFolder(WatchedFolders.trimmed(support)) else { return .nothing }
        let data: Data
        do {
            switch try Folder.open(path: support, fault: nil).read(
                Self.name, maxBytes: Self.maxBytes)
            {
            case .missing: return .nothing
            case .contents(let contents): data = contents
            }
        } catch {
            log("\(Self.name) cannot be read: \(error)")
            return .unusable
        }
        struct Version: Decodable { var v: Int }
        guard JSONGuard.check(data, maxBytes: Self.maxBytes) == nil,
            let version = try? JSONDecoder().decode(Version.self, from: data)
        else {
            log("\(Self.name) is malformed")
            return .unusable
        }
        if version.v > 1 {
            struct Newer: Decodable { var library: LibraryRecord? }
            let library = (try? JSONDecoder().decode(Newer.self, from: data))?.library
            return .newer(library.flatMap { $0.path.hasPrefix("/") ? $0 : nil })
        }
        guard version.v == 1, let file = try? JSONDecoder().decode(File.self, from: data) else {
            log("\(Self.name) is malformed")
            return .unusable
        }
        if let library = file.library, library.path.hasPrefix("/") {
            return .library(
                library, earlier: (file.earlier ?? []).filter { $0.library.path.hasPrefix("/") })
        }
        if let making = file.making, making.hasPrefix("/") { return .making(making) }
        log("\(Self.name) names no library")
        return .unusable
    }

    public struct WrittenByNewer: Error {}
    struct TooLarge: Error {}

    /// Replaces it in one step, on the disk before it returns. When it throws, `load` says which of
    /// the two holds.
    public func save(_ content: Content) throws {
        let file: File
        switch content {
        case .making(let path): file = File(making: path)
        case .library(let library, let earlier):
            file = File(library: library, earlier: earlier.isEmpty ? nil : earlier)
        case .nothing, .newer, .unusable: return
        }
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        let data = try encoder.encode(file)
        guard data.count <= Self.maxBytes else { throw TooLarge() }
        let old = load()
        if case .newer = old { throw WrittenByNewer() }
        let folder = try Folder.open(path: support, fault: fault)
        if old == .unusable {
            let aside = Self.name + Self.asideSuffix
            try folder.remove(aside)
            try folder.renameAside(Self.name, to: aside)
        }
        try folder.write(data, to: Self.name)
    }

    /// Whether Squurl was here before it noted where the library is: some of what an earlier version
    /// leaves in its support folder is there. Not `run/`, which this start has made by now.
    public func wasHereBefore() -> Bool {
        let left = [
            "clients.json", "credentials", "Inbox", "watched-folders.json", "preferences.json",
            "appearance.json", "window.json", "updates.json", "any-app.json",
            // A note that could not be read, and whose place none has taken yet.
            Self.name + Self.asideSuffix,
        ]
        return left.contains { name in
            var info = stat()
            return lstat((support as NSString).appendingPathComponent(name), &info) == 0
        }
    }
}
