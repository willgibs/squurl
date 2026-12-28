import CoreFoundation
import Darwin
import Foundation
import SquurlModels
import Synchronization

/// A folder the watcher watches, as the service's list gives it.
public struct WatchedPlace: Sendable, Hashable {
    public var id: API.WatchedFolderID
    /// Absolute, links resolved.
    public var path: String
    public var trash: Bool
    public var clientId: ClientID
    public var clientName: String
    public var scopes: [API.Scope]
    /// The iPhone's folder: what lies in it, a person saved there.
    public var isPhone: Bool
}

/// The host's watcher: told the whole list whenever it changes (and once when it is set).
public protocol FolderWatching: Sendable {
    func watch(_ places: [WatchedPlace]) async
}

/// The folders Squurl watches, a setting of this Mac (packages/api README, "Folders Squurl
/// watches"), kept in `watched-folders.json` in the support folder:
/// `{"v":1,"folders":[{id,path,after,kind,clientId,added,lastArrivedAt?}]}` in the order they
/// were added. A file of a newer `v` is never rewritten: the list reads empty and every change
/// is refused `newer_settings`. A file that cannot be read is moved aside as
/// `watched-folders.json.unreadable` before the next write, as `preferences.json` is.
public final class WatchedFolders: Sendable {
    struct Stored: Codable, Hashable, Sendable {
        var id: API.WatchedFolderID
        var path: String
        var after: API.WatchedFolderAfter
        var kind: API.WatchedFolderKind
        var clientId: ClientID
        var added: Int
        var lastArrivedAt: Date?
    }

    struct List: Sendable {
        var folders: [Stored] = []
        /// Removed in this run, for `inbox.restoreFolder`; never stored.
        var removed: [API.WatchedFolderID: Stored] = [:]
        var newer = false
        var unusable = false
    }

    private struct File: Codable {
        var v: Int
        var folders: [Stored]
    }

    static let fileName = "watched-folders.json"
    static let maxFileBytes = 1024 * 1024
    static let maxFolders = 16
    /// The iPhone's folder, under the home: `Squurl` in iCloud Drive's Shortcuts folder, where a
    /// Shortcut that saves without asking can write. The one place it is written.
    public static let phoneFolder =
        "Library/Mobile Documents/iCloud~is~workflow~my~workflows/Documents/Squurl"
    static let iCloudDriveFolder = "Library/Mobile Documents/com~apple~CloudDocs"
    static let phoneDisplayPath = "iCloud Drive/Shortcuts/Squurl"

    let support: String
    let home: String
    /// The library's folder, with its links resolved: the one open now, or last.
    private let library: Mutex<String?>
    let screenshots: @Sendable () -> String?
    let log: @Sendable (String) -> Void
    let list: Mutex<List>
    let watcher = Mutex<(any FolderWatching)?>(nil)
    /// The last telling of the list: each waits for the one before, so the watcher is told
    /// the lists in order and the last one it hears is the newest.
    let telling = Mutex<Task<Void, Never>?>(nil)

    init(
        support: String, home: URL, library: URL?, screenshots: @escaping @Sendable () -> String?,
        log: @escaping @Sendable (String) -> Void
    ) {
        self.support = support
        let homePath = home.path(percentEncoded: false)
        self.home = Self.resolved(homePath) ?? Self.trimmed(homePath)
        self.library = Mutex(library.map(Self.real))
        self.screenshots = screenshots
        self.log = log
        list = Mutex(Self.load(support: support, log: log))
    }

    private static func real(_ folder: URL) -> String {
        let path = folder.path(percentEncoded: false)
        return resolved(path) ?? trimmed(path)
    }

    func setLibrary(_ folder: URL) { library.withLock { $0 = Self.real(folder) } }

    /// The iPhone's folder for a home folder.
    public static func phonePath(home: String) -> String { home + "/" + phoneFolder }

    /// iCloud Drive and its Shortcuts folder are both on this Mac.
    var iCloudDrive: API.ICloudDrive {
        let shortcuts = (Self.phonePath(home: home) as NSString).deletingLastPathComponent
        return Self.isFolder(home + "/" + Self.iCloudDriveFolder) && Self.isFolder(shortcuts)
            ? .on : .off
    }

    // MARK: Places

    static func resolved(_ path: String) -> String? {
        guard let p = realpath(path, nil) else { return nil }
        defer { free(p) }
        return String(cString: p)
    }

    static func trimmed(_ path: String) -> String {
        path.count > 1 && path.hasSuffix("/") ? String(path.dropLast()) : path
    }

    static func isFolder(_ path: String) -> Bool {
        var info = stat()
        return lstat(path, &info) == 0 && info.st_mode & S_IFMT == S_IFDIR
    }

    /// `missing` when the folder is gone, `denied` when macOS refuses its reading.
    static func state(_ path: String) -> API.WatchedFolderState {
        guard isFolder(path) else { return .missing }
        guard let dir = opendir(path) else {
            return errno == EACCES || errno == EPERM ? .denied : .missing
        }
        closedir(dir)
        return .watching
    }

    /// Where the Mac saves screenshots: the `location` the system's screenshot tool reads, or
    /// the Desktop. Read only, never written.
    public static func screenshotLocation() -> String? {
        CFPreferencesCopyAppValue("location" as CFString, "com.apple.screencapture" as CFString)
            as? String
    }

    var screenshotFolder: String? {
        // `~` is this service's home (a test's, or the conformance host's), not the process's.
        var place = screenshots() ?? "~/Desktop"
        if place == "~" || place.hasPrefix("~/") { place = home + place.dropFirst() }
        return Self.resolved(place)
    }

    func view(_ f: Stored, screenshots: String?) -> API.WatchedFolder {
        let phone = f.kind == .phone
        let display =
            phone
            ? Self.phoneDisplayPath
            : f.path == home || f.path.hasPrefix(home + "/")
                ? "~" + f.path.dropFirst(home.count) : f.path
        let state: API.WatchedFolderState =
            phone && iCloudDrive == .off ? .missing : Self.state(f.path)
        return API.WatchedFolder(
            id: f.id, path: f.path, displayPath: display, name: Self.name(f.path),
            after: f.after, kind: f.kind, state: state, lastArrivedAt: f.lastArrivedAt,
            added: f.added, screenshots: !phone && f.path == screenshots, clientId: f.clientId)
    }

    static func name(_ path: String) -> String { (path as NSString).lastPathComponent }

    static func refuse(_ code: API.ErrorCode, _ reason: String) -> ServiceError {
        ServiceError(code, messages[reason] ?? reason, details: ["reason": .string(reason)])
    }

    static let messages = [
        "not_a_folder": "This is not a folder.",
        "disk_root": "Choose a folder, not a whole disk.",
        "home_folder": "Choose a folder inside your home folder, not the home folder itself.",
        "inside_library": "Squurl cannot watch a folder inside its library.",
        "phone_folder": "This folder is for what you save on your iPhone.",
        "too_many_folders": "Squurl can watch at most \(maxFolders) folders.",
        "icloud_drive_off": "Squurl cannot find iCloud Drive’s Shortcuts folder on this Mac.",
        "phone_fixed": "The iPhone’s folder cannot be changed.",
        "already_watched": "Squurl already watches this folder.",
        "newer_settings":
            "These settings were written by a newer version of Squurl. Update Squurl to change them.",
    ]

    /// The place's checks of `add`, in their order, up to `already_watched`; the resolved path.
    func check(_ path: String, in list: List, except: API.WatchedFolderID? = nil) throws
        -> String
    {
        guard let real = Self.resolved(path), Self.isFolder(real) else {
            throw Self.refuse(.invalid, "not_a_folder")
        }
        var disk = statfs()
        if real == "/" || statfs(real, &disk) == 0 && Self.mountPoint(disk) == real {
            throw Self.refuse(.invalid, "disk_root")
        }
        if real == home { throw Self.refuse(.invalid, "home_folder") }
        if let library = library.withLock({ $0 }),
            real == library || real.hasPrefix(library + "/")
        {
            throw Self.refuse(.invalid, "inside_library")
        }
        let phone = Self.phonePath(home: home)
        if real == (Self.resolved(phone) ?? phone) { throw Self.refuse(.invalid, "phone_folder") }
        if list.folders.contains(where: { $0.kind == .folder && $0.id != except && $0.path == real }
        ) {
            throw Self.refuse(.conflict, "already_watched")
        }
        return real
    }

    static func mountPoint(_ disk: statfs) -> String {
        withUnsafeBytes(of: disk.f_mntonname) { raw in
            String(decoding: raw.prefix { $0 != 0 }, as: UTF8.self)
        }
    }

    // MARK: The file

    static func load(support: String, log: @Sendable (String) -> Void) -> List {
        let data: Data
        do {
            switch try Folder.open(path: support, fault: nil).read(
                fileName, maxBytes: maxFileBytes)
            {
            case .missing: return List()
            case .contents(let contents): data = contents
            }
        } catch {
            log("\(fileName) cannot be read, so no folder is watched: \(error)")
            return List(unusable: true)
        }
        struct Version: Decodable { var v: Int }
        guard JSONGuard.check(data, maxBytes: maxFileBytes) == nil,
            let version = try? JSONDecoder().decode(Version.self, from: data)
        else {
            log("\(fileName) is malformed, so no folder is watched")
            return List(unusable: true)
        }
        if version.v > 1 {
            log("\(fileName) was written by a newer Squurl; no folder is watched")
            return List(newer: true)
        }
        guard version.v == 1, let file = try? APICoders.decoder().decode(File.self, from: data)
        else {
            log("\(fileName) is malformed, so no folder is watched")
            return List(unusable: true)
        }
        return List(folders: file.folders)
    }

    /// Writes the list whole. A file that could not be read is moved aside first, never lost.
    func save(_ list: inout List) throws {
        let folder = try Folder.open(path: support, fault: nil)
        if list.unusable {
            let aside = Self.fileName + ".unreadable"
            try folder.remove(aside)
            try folder.renameAside(Self.fileName, to: aside)
            list.unusable = false
        }
        let encoder = APICoders.encoder()
        encoder.outputFormatting = [.sortedKeys]
        try folder.write(
            try encoder.encode(File(v: 1, folders: list.folders)), to: Self.fileName)
    }
}

// MARK: inbox.folders and the commands that change the list

extension ClientService {
    /// Sets the watcher and tells it the list.
    public func setFolderWatcher(_ watcher: (any FolderWatching)?) async {
        watched.watcher.withLock { $0 = watcher }
        await tellWatcher()
    }

    func tellWatcher() async {
        let told = watched.telling.withLock { last -> Task<Void, Never> in
            let previous = last
            let next = Task { [self] in
                await previous?.value
                await self.tellWatcherNow()
            }
            last = next
            return next
        }
        await told.value
    }

    private func tellWatcherNow() async {
        guard let watcher = watched.watcher.withLock({ $0 }) else { return }
        let list = watched.list.withLock { $0 }
        // A newer list, or a registry that cannot be read: the watcher is not told, so what it
        // remembers of each folder is kept for a Squurl that can read them.
        guard !list.newer, let clients = state.withLock({ $0.registry?.clients }) else { return }
        var places: [WatchedPlace] = []
        for f in list.folders {
            guard let c = clients.first(where: { $0.id == f.clientId }), c.state == .active else {
                continue
            }
            places.append(
                WatchedPlace(
                    id: f.id, path: f.path, trash: f.after == .trash || f.kind == .phone,
                    clientId: c.id, clientName: c.name, scopes: c.scopes,
                    isPhone: f.kind == .phone))
        }
        await watcher.watch(places)
    }

    func folders() -> API.InboxFoldersResult {
        let list = watched.list.withLock { $0 }
        let shots = watched.screenshotFolder
        let ordered =
            list.newer
            ? []
            : list.folders.filter { $0.kind == .folder } + list.folders.filter { $0.kind == .phone }
        return API.InboxFoldersResult(
            folders: ordered.map { watched.view($0, screenshots: shots) },
            iCloudDrive: watched.iCloudDrive)
    }

    func addFolder(_ p: API.InboxAddFolderParams) async throws -> API.InboxFolderResult {
        let stored = try watched.list.withLock { list throws -> WatchedFolders.Stored in
            let id = API.WatchedFolderID.generate(at: now())
            let made: WatchedFolders.Stored
            if p.kind == .phone {
                if p.path != nil {
                    throw Self.badParam("path", "the iPhone’s folder takes no path")
                }
                if let after = p.after, after != .trash {
                    throw Self.badParam("after", "the iPhone’s folder is always trash")
                }
                guard watched.iCloudDrive == .on else {
                    throw WatchedFolders.refuse(.invalid, "icloud_drive_off")
                }
                if list.folders.contains(where: { $0.kind == .phone }) {
                    throw WatchedFolders.refuse(.conflict, "already_watched")
                }
                try writable(list)
                let path = WatchedFolders.phonePath(home: watched.home)
                // Only the last folder is made; iCloud Drive's own folders are never made.
                guard mkdir(path, 0o755) == 0 || errno == EEXIST else {
                    throw ServiceError(.internal, "The iPhone’s folder could not be made.")
                }
                let client = try folderClient(label: "iphone", name: "iPhone", setup: .iphone)
                made = .init(
                    id: id, path: WatchedFolders.resolved(path) ?? path, after: .trash,
                    kind: .phone, clientId: client, added: 0)
            } else {
                guard let path = p.path else {
                    throw Self.badParam("path", "a folder needs a path")
                }
                let real = try watched.check(path, in: list)
                if list.folders.filter({ $0.kind == .folder }).count >= WatchedFolders.maxFolders {
                    throw WatchedFolders.refuse(.invalid, "too_many_folders")
                }
                try writable(list)
                let label = id.rawValue.replacingOccurrences(of: "_", with: "-").lowercased()
                let client = try folderClient(
                    label: label, name: Self.folderClientName(real), setup: .watchFolder)
                made = .init(
                    id: id, path: real, after: p.after ?? .leave, kind: .folder,
                    clientId: client, added: 0)
            }
            var next = list
            next.folders.append(made)
            try watched.save(&next)
            list = next
            return made
        }
        await tellWatcher()
        return API.InboxFolderResult(
            folder: watched.view(stored, screenshots: watched.screenshotFolder))
    }

    func updateFolder(_ p: API.InboxUpdateFolderParams) async throws -> API.InboxFolderResult {
        let (stored, renamed) = try watched.list.withLock {
            list throws -> (WatchedFolders.Stored, Bool) in
            guard let i = list.folders.firstIndex(where: { $0.id == p.id }) else {
                throw ServiceError.notFound("no watched folder \(p.id)", id: p.id.rawValue)
            }
            var f = list.folders[i]
            if f.kind == .phone, p.after != nil || p.path != nil {
                throw WatchedFolders.refuse(.invalid, "phone_fixed")
            }
            let real = try p.path.map { try watched.check($0, in: list, except: f.id) }
            try writable(list)
            if let after = p.after { f.after = after }
            let renamed = real != nil && real != f.path
            if let real { f.path = real }
            var next = list
            next.folders[i] = f
            if next.folders != list.folders { try watched.save(&next) }
            list = next
            return (f, renamed)
        }
        if renamed { try renameClient(stored.clientId, to: Self.folderClientName(stored.path)) }
        await tellWatcher()
        return API.InboxFolderResult(
            folder: watched.view(stored, screenshots: watched.screenshotFolder))
    }

    func removeFolder(_ p: API.InboxFolderParams) async throws -> API.InboxFolderResult {
        let stored = try watched.list.withLock { list throws -> WatchedFolders.Stored in
            guard let i = list.folders.firstIndex(where: { $0.id == p.id }) else {
                throw ServiceError.notFound("no watched folder \(p.id)", id: p.id.rawValue)
            }
            try writable(list)
            var next = list
            let f = next.folders.remove(at: i)
            try watched.save(&next)
            // Its client record stays, so the activity keeps naming what it added.
            next.removed[f.id] = f
            list = next
            return f
        }
        await tellWatcher()
        return API.InboxFolderResult(
            folder: watched.view(stored, screenshots: watched.screenshotFolder))
    }

    func restoreFolder(_ p: API.InboxFolderParams) async throws -> API.InboxFolderResult {
        let stored = try watched.list.withLock { list throws -> WatchedFolders.Stored in
            guard let f = list.removed[p.id] else {
                throw ServiceError.notFound(
                    "no folder \(p.id) removed in this run", id: p.id.rawValue)
            }
            let again =
                f.kind == .phone
                ? list.folders.contains { $0.kind == .phone }
                : list.folders.contains { $0.kind == .folder && $0.path == f.path }
            if again { throw WatchedFolders.refuse(.conflict, "already_watched") }
            if f.kind == .folder,
                list.folders.filter({ $0.kind == .folder }).count >= WatchedFolders.maxFolders
            {
                throw WatchedFolders.refuse(.invalid, "too_many_folders")
            }
            try writable(list)
            var next = list
            next.removed[f.id] = nil
            next.folders.append(f)
            try watched.save(&next)
            list = next
            return f
        }
        await tellWatcher()
        return API.InboxFolderResult(
            folder: watched.view(stored, screenshots: watched.screenshotFolder))
    }

    /// The watcher finished a batch: the folder's count and last arrival move, and
    /// `inbox.arrived` goes to the app's sessions only.
    public func folderArrived(
        _ id: API.WatchedFolderID, count: Int, itemIds: [ItemID], at: Date,
        collection: API.CollectionRef? = nil
    ) {
        guard count > 0 else { return }
        let folder = watched.list.withLock { list -> WatchedFolders.Stored? in
            guard !list.newer else { return nil }
            var next = list
            if let i = next.folders.firstIndex(where: { $0.id == id }) {
                next.folders[i].added += count
                next.folders[i].lastArrivedAt = at
                do { try watched.save(&next) } catch { log("\(WatchedFolders.fileName): \(error)") }
                list = next
                return next.folders[i]
            }
            guard var removed = next.removed[id] else { return nil }
            removed.added += count
            removed.lastArrivedAt = at
            list.removed[id] = removed
            return removed
        }
        guard let folder else { return }
        let event = API.Event.inboxArrived(
            API.InboxArrivedEvent(
                at: at, folderId: id, name: WatchedFolders.name(folder.path), kind: folder.kind,
                count: count, itemIds: Array(itemIds.prefix(1000)), collection: collection))
        host.withLock { $0.hooks }.pairing(event)
    }

    private func writable(_ list: WatchedFolders.List) throws {
        if list.newer { throw WatchedFolders.refuse(.conflict, "newer_settings") }
    }

    static func badParam(_ key: String, _ message: String) -> ServiceError {
        ServiceError(
            .invalid, "$.params.\(key): \(message)",
            issues: [API.ValidationIssue(path: "$.params.\(key)", message: message)])
    }

    /// A ClientName is at most 120 code points; a folder's name can be longer.
    static func folderClientName(_ path: String) -> String {
        String(String.UnicodeScalarView(WatchedFolders.name(path).unicodeScalars.prefix(120)))
    }

    /// The active client of `label`, or a new one of kind `phone` that only adds (no token).
    private func folderClient(label: String, name: String, setup: API.ClientSetup) throws
        -> ClientID
    {
        try locked { s, e in
            guard var registry = s.registry else { throw ServiceError.registryUnavailable }
            if let active = registry.active(label: label) { return active.id }
            let record = try add(
                kind: .phone, label: label, name: name, scopes: [.add], setup: setup,
                to: &registry)
            s.registry = registry
            e.changed(.clients)
            return record.id
        }
    }

    private func renameClient(_ id: ClientID, to name: String) throws {
        try locked { s, e in
            guard var registry = s.registry, let i = registry.index(of: id),
                registry.clients[i].name != name
            else { return }
            registry.clients[i].name = name
            try files.save(registry)
            s.registry = registry
            let record = registry.clients[i]
            e.directives.append(.grantChanged(record.id, name: record.name, scopes: record.scopes))
            e.changed(.clients)
        }
    }
}
