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
        /// Its collection, by the names, the outer first.
        var place: [String]
    }

    /// Given by the person, or passed over.
    struct Limits: Sendable {
        var files = API.Limits.moveFilesMax
        /// The library's package, resolved: never brought into itself.
        var library: String?
    }

    private(set) var folders: [Folder] = []
    private(set) var files: [File] = []
    private(set) var found = API.MoveFound(images: 0, videos: 0, pdfs: 0, folders: 0, bytes: 0)
    private(set) var leftOut = API.MoveLeftOut(
        other: 0, cloud: 0, cloudFolders: 0, links: 0, packages: 0, unreadable: 0)
    /// There are more files than a move brings in; the walk ended there.
    private(set) var isTooMany = false
    private(set) var places: [[String]: MovePlace] = [:]

    private enum Kind { case image, video, pdf, other, unnamed }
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
                    folders.append(Folder(path: folder, place: []))
                    loose[folder] = index
                }
                _ = take((path as NSString).lastPathComponent, info, in: index)
                continue
            }
            // Its folders are Eagle's own, one for each picture.
            guard !Self.isEagleLibrary(path) else {
                leftOut.packages += 1
                continue
            }
            // Its own files, and the folders that wait, with the names on the way to each.
            var waiting: [(path: String, names: [String])] = [(path, [])]
            let own = Self.title((path as NSString).lastPathComponent)
            while let folder = waiting.popLast() {
                if isStopped() { return false }
                let place: [String] =
                    switch into {
                    case .nested: []
                    case .collection: [folder.names.first ?? own]
                    case .top: folder.names.isEmpty ? [own] : Array(folder.names.prefix(2))
                    }
                let index = Int32(folders.count)
                folders.append(Folder(path: folder.path, place: place))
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
        defer { closedir(folder) }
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
            } else if Self.isPackage(child, name) {
                leftOut.packages += 1
            } else {
                // Two names place it; what is deeper needs no more.
                inside.append((child, names.count < 2 ? names + [Self.title(name)] : names))
            }
        }
    }

    /// Counts one file. False once there are too many.
    private mutating func take(_ name: String, _ info: stat, in folder: Int32) -> Bool {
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
            File(name: name, folder: folder, date: Self.date(info), size: Int64(info.st_size)))
        return true
    }

    /// By the name's ending, each asked of the system once.
    private mutating func kind(of name: String) -> Kind {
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
        if ext == "squurllibrary" || isEagleLibrary(path) { return true }
        let url = URL(fileURLWithPath: path, isDirectory: true)
        return (try? url.resourceValues(forKeys: [.isPackageKey]))?.isPackage ?? false
    }

    /// Whether a folder is a library of Eagle's: `Name.library`, with its list of folders in
    /// `metadata.json` and a folder for each picture in `images`. Others may be called that as well.
    static func isEagleLibrary(_ path: String) -> Bool {
        guard (path as NSString).pathExtension.lowercased() == "library" else { return false }
        func isThere(_ name: String, _ kind: mode_t) -> Bool {
            var info = stat()
            return lstat(path + "/" + name, &info) == 0 && info.st_mode & S_IFMT == kind
        }
        // The second is how an older macOS leaves a file that is only in iCloud.
        return isThere("images", S_IFDIR)
            && (isThere("metadata.json", S_IFREG) || isThere(".metadata.json.icloud", S_IFREG))
    }

    /// The older of the two dates, made and changed, in milliseconds; 0 when neither says anything:
    /// a disk that keeps none answers one from before there were Macs.
    static func date(_ info: stat, now: Int64 = Int64(Date().timeIntervalSince1970 * 1000)) -> Int64
    {
        [info.st_birthtimespec, info.st_mtimespec]
            .map { Int64($0.tv_sec) * 1000 + Int64($0.tv_nsec) / 1_000_000 }
            .filter { $0 > 443_750_400_000 && $0 <= now }
            .min() ?? 0
    }

    /// A folder's name as the Finder shows it (a slash is stored as a colon), as a collection's.
    static func title(_ name: String) -> String {
        // Composed: a disk may keep an accent as a character of its own, which would count twice.
        let shown = name.precomposedStringWithCanonicalMapping
            .replacingOccurrences(of: ":", with: "/")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        var title = ""
        var units = 0
        for character in shown {
            units += character.utf16.count
            if units > 200 { break }
            title.append(character)
        }
        return title.isEmpty ? "Folder" : title
    }

    /// The newest picture first, and the collections in the Finder's order.
    private mutating func settle() {
        files.sort { a, b in
            if a.date != b.date { return a.date > b.date }
            if a.folder != b.folder {
                return folders[Int(a.folder)].path < folders[Int(b.folder)].path
            }
            return a.name < b.name
        }
        let used = Set(files.map { folders[Int($0.folder)].place }).filter { !$0.isEmpty }
        let order: (String, String) -> Bool = {
            $0.localizedStandardCompare($1) == .orderedAscending
        }
        let outer = Set(used.map { $0[0] }).sorted(by: order)
        let outerRank = Dictionary(uniqueKeysWithValues: zip(outer, 0...))
        let inner = Dictionary(grouping: used.filter { $0.count > 1 }, by: { $0[0] })
            .mapValues { $0.map { $0[1] }.sorted(by: order) }
        for place in used {
            var steps = [MovePlace.Step(name: place[0], rank: outerRank[place[0]] ?? 0)]
            if place.count > 1 {
                let rank = inner[place[0]]?.firstIndex(of: place[1]) ?? 0
                steps.append(MovePlace.Step(name: place[1], rank: rank))
            }
            places[place] = MovePlace(steps: steps)
        }
    }

    func url(_ file: File) -> URL {
        URL(fileURLWithPath: folders[Int(file.folder)].path + "/" + file.name, isDirectory: false)
    }

    func place(_ file: File) -> MovePlace? { places[folders[Int(file.folder)].place] }
}
