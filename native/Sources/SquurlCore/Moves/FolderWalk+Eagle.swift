import Darwin
import Foundation
import SquurlModels
import SquurlStore

// An Eagle library as a list of files (packages/api README, "An Eagle library"): what its JSON says of
// folders and items, laid over the files it holds. What the words of an item are is read again as it
// comes in (`eagleWords`): a hundred thousand notes are too many to carry, and Eagle may be at work in
// the library meanwhile.
extension FolderWalk {
    struct Eagle: Sendable {
        /// Its list of folders cannot be read.
        var isUnreadable = false
        var noPlace = API.MoveNoPlace(stars: 0, comments: 0, smartFolders: 0)
        /// Where each collection stands, by its names.
        var order: [[String]: Int] = [:]
    }

    /// What Eagle says of one item, beside its file.
    struct Words: Sendable {
        var details = ItemDetails()
        var tags: [String] = []
    }

    /// How long one that is being written to is left alone before it is read once more.
    private static let writeMicros: UInt32 = 300_000

    /// `Work` for `Work.library`.
    static func eagleName(_ path: String) -> String {
        title(((path as NSString).lastPathComponent as NSString).deletingPathExtension)
    }

    /// Lists the library at `path`, given by itself. False when it was stopped.
    mutating func walkEagle(
        _ path: String, into target: Target, isStopped: () -> Bool, told: (FolderWalk) -> Void
    ) -> Bool {
        eagle = Eagle()
        (found.tagged, found.noted, leftOut.trashed, leftOut.locked) = (0, 0, 0, 0)
        var list = EagleJSON.object(in: path, atMost: EagleJSON.listBytes)
        if case .failure(.broken) = list {
            usleep(Self.writeMicros)
            list = EagleJSON.object(in: path, atMost: EagleJSON.listBytes)
        }
        guard case .success(let object) = list, let folders = EagleFolders(object) else {
            eagle?.isUnreadable = true
            if case .failure(.away) = list { leftOut.cloud = 1 }
            return true
        }
        eagle?.noPlace.smartFolders = folders.smartFolders
        eagle?.order = folders.order
        let own = Self.eagleName(path)
        var next = ContinuousClock.now + .milliseconds(250)
        var used = Set<String>()
        var broken: [String] = []

        func look(_ name: String, _ isLast: Bool, _ walk: inout FolderWalk) -> Bool {
            if isStopped() { return false }
            autoreleasepool {
                let item = path + "/images/" + name
                switch EagleJSON.object(in: item, atMost: EagleJSON.itemBytes) {
                case .failure(.away): walk.leftOut.cloud += 1
                case .failure(.broken):
                    if isLast { walk.leftOut.unreadable += 1 } else { broken.append(name) }
                case .success(let row):
                    walk.take(EagleItem(row), at: item, folders, own, target, &used)
                }
            }
            walk.found.folders = used.count
            if ContinuousClock.now >= next {
                told(walk)
                next = .now + .milliseconds(250)
            }
            return !walk.isTooMany
        }

        var isDone = true
        let error = Self.each(in: path + "/images") { name, info in
            // An older macOS hides what is only in iCloud behind a name of its own.
            guard name.lowercased().hasSuffix(".info") else { return true }
            switch info.st_mode & S_IFMT {
            case S_IFDIR where info.st_flags & UInt32(SF_DATALESS) != 0: leftOut.cloud += 1
            case S_IFDIR: isDone = look(name, false, &self)
            case S_IFLNK: leftOut.links += 1
            default: break
            }
            return isDone
        }
        if let error {
            if error == EDEADLK { leftOut.cloudFolders += 1 } else { leftOut.unreadable += 1 }
        }
        if isDone, !broken.isEmpty {
            usleep(Self.writeMicros)
            let again = broken
            for name in again {
                isDone = look(name, true, &self)
                if !isDone { break }
            }
        }
        return isDone || isTooMany
    }

    private mutating func take(
        _ item: EagleItem, at path: String, _ list: EagleFolders, _ own: String, _ target: Target,
        _ used: inout Set<String>
    ) {
        guard !item.isDeleted else {
            leftOut.trashed? += 1
            return
        }
        let known = item.folders.filter { list.byID[$0] != nil }
        let folders = known.compactMap { list.byID[$0] }
        guard !folders.contains(where: \.isLocked) else {
            leftOut.locked? += 1
            return
        }
        var inside: [(name: String, info: stat)] = []
        var isAway = false
        Self.each(in: path) { name, info in
            if name.hasPrefix(".") {
                isAway = isAway || name.hasSuffix(".icloud")
            } else if info.st_mode & S_IFMT == S_IFREG {
                inside.append((name, info))
            }
            // Eagle keeps a few files there. A thousand are something else.
            return inside.count < 1000
        }
        guard let file = item.file(among: inside) else {
            // A bookmark, a font or a file without a kind has none that would come in.
            if kind(of: "a." + item.ext) == .other || item.ext.isEmpty {
                leftOut.other += 1
            } else if isAway {
                leftOut.cloud += 1
            } else {
                leftOut.unreadable += 1
            }
            return
        }
        let places: [[String]] = {
            switch target {
            case .nested: return []
            case .collection: return folders.isEmpty ? [[own]] : folders.map { [$0.place[0]] }
            case .top: return folders.isEmpty ? [[own]] : folders.map(\.place)
            }
        }()
        var seen = Set<[String]>()
        let ways = places.filter { seen.insert($0).inserted }
        let count = files.count
        self.folders.append(
            Folder(
                path: path, places: ways, name: folders.first?.name ?? own,
                rows: 1 + ways.count + item.tags.count))
        _ = take(file.name, file.info, in: Int32(self.folders.count - 1), date: item.date)
        guard files.count > count else {
            self.folders.removeLast()
            return
        }
        used.formUnion(known)
        if !item.tags.isEmpty { found.tagged? += 1 }
        if item.note != nil { found.noted? += 1 }
        if item.stars > 0 { eagle?.noPlace.stars += 1 }
        if item.hasComments { eagle?.noPlace.comments += 1 }
    }

    /// The words of some of its files as Eagle has them now; nil for one whose record cannot be read.
    func eagleWords(_ range: Range<Int>, starsAsTags: Bool) -> [Words?] {
        func words(_ file: File) -> Words? {
            autoreleasepool {
                let path = folders[Int(file.folder)].path
                guard
                    case .success(let row) = EagleJSON.object(in: path, atMost: EagleJSON.itemBytes)
                else { return nil }
                let item = EagleItem(row)
                return Words(
                    details: ItemDetails(
                        title: item.title(ofFile: file.name), note: item.note,
                        sourceURL: item.address),
                    tags: item.tags + (starsAsTags ? [item.starTag].compactMap(\.self) : []))
            }
        }
        var all = files[range].map(words)
        if all.contains(where: { $0 == nil }) {
            usleep(Self.writeMicros)
            for (at, file) in zip(all.indices, files[range]) where all[at] == nil {
                all[at] = words(file)
            }
        }
        return all
    }

    /// Hears of each entry of a folder until it answers false. Answers why it could not be listed.
    @discardableResult
    private static func each(in path: String, _ hear: (String, stat) -> Bool) -> Int32? {
        let file = open(path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW_ANY | O_CLOEXEC)
        guard file >= 0 else { return errno }
        guard let folder = fdopendir(file) else {
            defer { close(file) }
            return errno
        }
        defer { closedir(folder) }
        while true {
            errno = 0
            guard let entry = readdir(folder) else { return errno == 0 ? nil : errno }
            let length = Int(entry.pointee.d_namlen)
            let name = withUnsafeBytes(of: &entry.pointee.d_name) { bytes in
                String(validating: bytes.prefix(length), as: UTF8.self)
            }
            guard let name, name != ".", name != ".." else { continue }
            var info = stat()
            guard fstatat(dirfd(folder), name, &info, AT_SYMLINK_NOFOLLOW) == 0 else { continue }
            if !hear(name, info) { return nil }
        }
    }
}
