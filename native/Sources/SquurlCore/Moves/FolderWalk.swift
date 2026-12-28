import Darwin
import Foundation
import SquurlIngest
import SquurlModels
import SquurlStore

/// What lies in the folders of a move: names and file facts, read without opening anything but the
/// files whose names do not say what they are, and without bringing anything down from iCloud.
///
/// A file costs about a hundred bytes: its name, its folder's number, its date and its size.
struct FolderWalk: Sendable {
    struct File: Sendable {
        var name: String
        var folder: Int32
        var date: Int64
        var size: Int64
    }

    struct Folder: Sendable {
        var path: String
        /// The collections of its files, each by the names, the outer first: one, or none for files
        /// that were given by themselves. An item of Eagle's has a folder of its own, and can lie in
        /// several.
        var places: [[String]]
        /// What it is called, when that is not what the disk says.
        var name: String?
        /// About how many rows each of its files writes: itself, its places and its tags.
        var rows = 2
    }

    /// Given by the person, or passed over.
    struct Limits: Sendable {
        var files = API.Limits.moveFilesMax
        /// The library's package, resolved: never brought into itself.
        var library: String?
    }

    var folders: [Folder] = []
    private(set) var files: [File] = []
    var found = API.MoveFound(images: 0, videos: 0, pdfs: 0, folders: 0, bytes: 0)
    var leftOut = API.MoveLeftOut(
        other: 0, cloud: 0, cloudFolders: 0, links: 0, packages: 0, unreadable: 0)
    /// There are more files than a move brings in; the walk ended there.
    private(set) var isTooMany = false
    private(set) var places: [[String]: MovePlace] = [:]
    /// The folders on the way to each place, by their whole names: the place of the first that has it.
    private var ways: [[String]: [String]] = [:]
    /// What an Eagle library has beside its files (FolderWalk+Eagle.swift); nil for folders.
    var eagle: Eagle?

    enum Kind { case image, video, pdf, other, unnamed }
    private var kinds: [String: Kind] = [:]
    private let limits: Limits

    init(limits: Limits) { self.limits = limits }

    /// Walks `paths`, folders and files, off the cooperative pool. `into`: none, a collection at the
    /// top, or one within another, into which everything goes. `told` hears how far it is.
    static func run(
        _ paths: [String], into: Target, limits: Limits,
        isStopped: @escaping @Sendable () -> Bool, told: @escaping @Sendable (FolderWalk) -> Void
    ) async -> FolderWalk? {
        await withCheckedContinuation { done in
            DispatchQueue.global(qos: .userInitiated).async {
                var walk = FolderWalk(limits: limits)
                let finished = withoutDownloading {
                    walk.walk(paths, into: into, isStopped: isStopped, told: told)
                }
                done.resume(returning: finished ? walk : nil)
            }
        }
    }

    enum Target: Sendable { case top, collection, nested }

    /// The collection for the files of the folder that `names` lead to, by the names of its collections,
    /// the outer first. `own`: the one for what lies in none. Nil when all goes into one that is there.
    mutating func place(_ names: [String], own: String, _ target: Target) -> [String]? {
        let way = names.isEmpty ? [own] : names
        let place: [String]
        switch target {
        case .nested: return nil
        case .collection: place = [FolderName.of(way)]
        case .top where way.count == 1: place = [FolderName.of(way)]
        case .top:
            // Collections nest one level: a deeper one stands beside the one it lies in.
            place = [FolderName.of(way.prefix(1)), FolderName.of(way.dropFirst())]
            ways[[place[0]]] = ways[[place[0]]] ?? [way[0]]
        }
        ways[place] = ways[place] ?? way
        return place
    }

    /// False when it was stopped.
    private mutating func walk(
        _ paths: [String], into: Target, isStopped: () -> Bool, told: (FolderWalk) -> Void
    ) -> Bool {
        var next = ContinuousClock.now + .milliseconds(250)
        var loose: [String: Int32] = [:]
        for path in paths {
            var info = stat()
            guard lstat(path, &info) == 0 else {
                leftOut.unreadable += 1
                continue
            }
            // A link the person gave by hand is not followed either.
            guard info.st_mode & S_IFMT == S_IFDIR else {
                let folder = (path as NSString).deletingLastPathComponent
                let index: Int32
                if let known = loose[folder] {
                    index = known
                } else {
                    index = Int32(folders.count)
                    folders.append(Folder(path: folder, places: []))
                    loose[folder] = index
                }
                _ = take((path as NSString).lastPathComponent, info, in: index)
                continue
            }
            // Its folders on the disk are Eagle's own, one for each picture. It is given alone.
            if GivenFile.isEagleLibrary(path) {
                guard walkEagle(path, into: into, isStopped: isStopped, told: told) else {
                    return false
                }
                continue
            }
            if GivenFile.isEagleItem(path) {
                leftOut.packages += 1
                continue
            }
            // Its own files, and the folders that wait, with the names on the way to each.
            var waiting: [(path: String, names: [String])] = [(path, [])]
            let own = FolderName.shown((path as NSString).lastPathComponent)
            while let folder = waiting.popLast() {
                if isStopped() { return false }
                let place = place(folder.names, own: own, into)
                let index = Int32(folders.count)
                folders.append(Folder(path: folder.path, places: place.map { [$0] } ?? []))
                let before = files.count
                waiting += entries(of: folder.path, index, names: folder.names)
                if files.count > before { found.folders += 1 }
                if isTooMany { return true }
                if ContinuousClock.now >= next {
                    told(self)
                    next = .now + .milliseconds(250)
                }
            }
        }
        settle()
        return true
    }

    /// Takes the files of one folder, and answers the folders in it.
    private mutating func entries(of path: String, _ index: Int32, names: [String])
        -> [(path: String, names: [String])]
    {
        guard let folder = opendir(path) else {
            if errno == EDEADLK { leftOut.cloudFolders += 1 } else { leftOut.unreadable += 1 }
            return []
        }
        // The insides of an Eagle library that is not known as one, by its name say: what lies in its
        // trash would come in with the rest. They count as one.
        var hasEagleItems = false
        defer {
            closedir(folder)
            if hasEagleItems { leftOut.packages += 1 }
        }
        var inside: [(path: String, names: [String])] = []
        while true {
            errno = 0
            guard let entry = readdir(folder) else {
                if errno == EDEADLK {
                    leftOut.cloudFolders += 1
                } else if errno != 0 {
                    leftOut.unreadable += 1
                }
                return inside
            }
            let length = Int(entry.pointee.d_namlen)
            let name = withUnsafeBytes(of: &entry.pointee.d_name) { bytes in
                String(validating: bytes.prefix(length), as: UTF8.self)
            }
            guard let name else {
                leftOut.unreadable += 1
                continue
            }
            if name.hasPrefix(".") {
                // How an older macOS leaves a file that is only in iCloud: `.name.icloud`.
                if name.hasSuffix(".icloud"),
                    kind(of: String(name.dropFirst().dropLast(7))) != .other
                {
                    leftOut.cloud += 1
                }
                continue
            }
            var info = stat()
            guard fstatat(dirfd(folder), name, &info, AT_SYMLINK_NOFOLLOW) == 0 else {
                leftOut.unreadable += 1
                continue
            }
            guard info.st_flags & UInt32(UF_HIDDEN) == 0 else { continue }
            guard info.st_mode & S_IFMT == S_IFDIR else {
                guard take(name, info, in: index) else { return inside }
                continue
            }
            let child = path + "/" + name
            if child == limits.library { continue }
            if info.st_flags & UInt32(SF_DATALESS) != 0 {
                leftOut.cloudFolders += 1
            } else if GivenFile.isEagleItem(child) {
                hasEagleItems = true
            } else if Self.isPackage(child, name) {
                leftOut.packages += 1
            } else {
                inside.append((child, names + [FolderName.shown(name)]))
            }
        }
    }

    /// Counts one file, of its own date or of `date`. False once there are too many.
    mutating func take(_ name: String, _ info: stat, in folder: Int32, date: Int64? = nil) -> Bool {
        switch info.st_mode & S_IFMT {
        case S_IFLNK:
            leftOut.links += 1
            return true
        case S_IFREG: break
        default:
            leftOut.other += 1
            return true
        }
        let isAway = info.st_flags & UInt32(SF_DATALESS) != 0
        var kind = kind(of: name)
        if kind == .unnamed {
            let url = URL(fileURLWithPath: folders[Int(folder)].path).appending(path: name)
            kind = !isAway && GivenFile.look(at: url) == .shown ? .image : .other
        }
        guard kind != .other else {
            leftOut.other += 1
            return true
        }
        guard !isAway else {
            leftOut.cloud += 1
            return true
        }
        guard files.count < limits.files else {
            isTooMany = true
            return false
        }
        switch kind {
        case .video: found.videos += 1
        case .pdf: found.pdfs += 1
        default: found.images += 1
        }
        found.bytes += Int(info.st_size)
        files.append(
            File(
                name: name, folder: folder, date: date ?? Self.date(info), size: Int64(info.st_size)
            ))
        return true
    }

    /// By the name's ending, each asked of the system once.
    mutating func kind(of name: String) -> Kind {
        let ext = (name as NSString).pathExtension.lowercased()
        guard !ext.isEmpty else { return .unnamed }
        if let known = kinds[ext] { return known }
        let kind: Kind =
            switch GivenFile.named("a." + ext) {
            case .collection, .folder, .other: .other
            case .shown where ext == "pdf" || ext == "ai": .pdf
            case .shown: LibraryStore.isVideo(ext: ext) ? .video : .image
            }
        kinds[ext] = kind
        return kind
    }

    private static func isPackage(_ path: String, _ name: String) -> Bool {
        let ext = (name as NSString).pathExtension.lowercased()
        guard !ext.isEmpty else { return false }
        // The Finder need not know either as one.
        if ext == "squurllibrary" || GivenFile.isEagleLibrary(path) { return true }
        let url = URL(fileURLWithPath: path, isDirectory: true)
        return (try? url.resourceValues(forKeys: [.isPackageKey]))?.isPackage ?? false
    }

    /// The older of the two dates, made and changed, in milliseconds; 0 when neither says anything:
    /// a disk that keeps none answers one from before there were Macs.
    static func date(_ info: stat, now: Int64 = Int64(Date().timeIntervalSince1970 * 1000)) -> Int64
    {
        [info.st_birthtimespec, info.st_mtimespec]
            .map { Int64($0.tv_sec) * 1000 + Int64($0.tv_nsec) / 1_000_000 }
            .filter { isDate($0, now: now) }
            .min() ?? 0
    }

    static func isDate(_ millis: Int64, now: Int64) -> Bool {
        millis > 443_750_400_000 && millis <= now
    }

    /// A folder's name as the Finder shows it, no longer than a collection's.
    static func title(_ name: String) -> String { FolderName.start(of: FolderName.shown(name)) }

    static func collectionName(_ name: String) -> String {
        FolderName.start(of: FolderName.whole(name))
    }

    /// The newest picture first, and the collections in the Finder's order, or in Eagle's.
    private mutating func settle() {
        files.sort { a, b in
            if a.date != b.date { return a.date > b.date }
            if a.folder != b.folder {
                return folders[Int(a.folder)].path < folders[Int(b.folder)].path
            }
            return a.name < b.name
        }
        let used = files.reduce(into: Set<[String]>()) { used, file in
            for place in folders[Int(file.folder)].places { used.insert(place) }
        }
        let (theirs, ways) = (eagle?.folders?.order, ways)
        let order: ([String], [String]) -> Bool = { a, b in
            let (a, b) = (ways[a] ?? a, ways[b] ?? b)
            if let theirs { return theirs[a, default: .max] < theirs[b, default: .max] }
            return FolderName.isBefore(a, b)
        }
        let outer = Set(used.map { [$0[0]] }).sorted(by: order)
        var ranks = Dictionary(uniqueKeysWithValues: zip(outer, 0...))
        for (_, inside) in Dictionary(grouping: used.filter { $0.count > 1 }, by: { $0[0] }) {
            for (rank, place) in inside.sorted(by: order).enumerated() { ranks[place] = rank }
        }
        for place in used {
            places[place] = MovePlace(
                steps: place.indices.map { at in
                    let step = Array(place[...at])
                    return MovePlace.Step(
                        name: place[at], rank: ranks[step] ?? 0,
                        former: ways[step].flatMap { FolderName.former($0, at: at) })
                })
        }
        found.collections =
            Set(
                used.flatMap { place in
                    place.indices.map { place[...$0].map(LibraryStore.foldedCollection) }
                }
            ).count
    }

    func url(_ file: File) -> URL {
        URL(fileURLWithPath: folders[Int(file.folder)].path + "/" + file.name, isDirectory: false)
    }

    /// Where a file goes; nowhere of its own when it was given by itself.
    func places(_ file: File) -> [MovePlace] {
        folders[Int(file.folder)].places.compactMap { places[$0] }
    }

    /// What the folder of a file is called.
    func folderName(_ file: File) -> String {
        let folder = folders[Int(file.folder)]
        return folder.name ?? (folder.path as NSString).lastPathComponent
    }
}
