import Darwin
import Foundation
import SquurlModels
import SquurlStore

// An Eagle library as a list of files (packages/api README, "An Eagle library"): what its JSON says of
// folders and items, laid over the files it holds. What the words of an item are is read again as it
// comes in (`eagleTurns`): a hundred thousand notes are too many to carry, and Eagle may be at work in
// the library meanwhile. What it hid since then stays out.
extension FolderWalk {
    struct Eagle: Sendable {
        var path: String
        /// Nil when its list of folders cannot be read.
        var folders: EagleFolders?
        /// That of the list, from before it was read.
        var mark: EagleJSON.Mark?
        var noPlace = API.MoveNoPlace(stars: 0, comments: 0, smartFolders: 0)

        /// Reads the list, and keeps the one it has when that fails.
        mutating func read() -> Result<Void, EagleJSON.Unread> {
            let mark = EagleJSON.Mark(in: path)
            switch EagleJSON.object(in: path, atMost: EagleJSON.listBytes) {
            case .failure(let error): return .failure(error)
            case .success(let object):
                guard let folders = EagleFolders(object) else { return .failure(.broken) }
                (self.folders, self.mark) = (folders, mark)
                return .success(())
            }
        }
    }

    /// What Eagle says of one item, beside its file.
    struct Words: Sendable {
        var details = ItemDetails()
        var tags: [String] = []
    }

    /// What becomes of a file when its turn comes.
    enum Turn: Sendable {
        case comes(Words)
        /// Somebody hid it in Eagle since it was counted.
        case hidden(EagleFolders.Hidden)
        case unreadable
    }

    /// How long one that is being written to is left alone before it is read once more.
    private static let writeMicros: UInt32 = 300_000
    /// How often the list is read while something comes in, before it counts as gone.
    private static let listReads = 5

    /// `Work` for `Work.library`.
    static func eagleName(_ path: String) -> String {
        title(((path as NSString).lastPathComponent as NSString).deletingPathExtension)
    }

    /// Lists the library at `path`, given by itself. False when it was stopped.
    mutating func walkEagle(
        _ path: String, into target: Target, isStopped: () -> Bool, told: (FolderWalk) -> Void
    ) -> Bool {
        var library = Eagle(path: path)
        (found.tagged, found.noted, leftOut.trashed, leftOut.locked) = (0, 0, 0, 0)
        var list = library.read()
        if case .failure(.broken) = list {
            usleep(Self.writeMicros)
            list = library.read()
        }
        library.noPlace.smartFolders = library.folders?.smartFolders ?? 0
        eagle = library
        guard let folders = library.folders else {
            if case .failure(.away) = list { leftOut.cloud = 1 }
            return true
        }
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
        switch list.hides(item) {
        case .trashed: leftOut.trashed? += 1
        case .locked: leftOut.locked? += 1
        case .unclear: leftOut.unreadable += 1
        case nil: takeShown(item, at: path, list, own, target, &used)
        }
    }

    private mutating func takeShown(
        _ item: EagleItem, at path: String, _ list: EagleFolders, _ own: String, _ target: Target,
        _ used: inout Set<String>
    ) {
        let known = item.folders.filter { list.byID[$0] != nil }.prefix(EagleItem.most)
        let folders = known.compactMap { list.byID[$0] }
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

    /// What becomes of some of its files, as Eagle has them now, and the library with its list as that
    /// is now; nil when it has none any more. `pause`: before something is read once more.
    func eagleTurns(
        _ range: Range<Int>, starsAsTags: Bool, pause: () -> Void = { usleep(writeMicros) }
    ) -> (turns: [Turn], eagle: Eagle)? {
        guard var eagle else { return nil }
        func item(_ file: File) -> EagleItem? {
            autoreleasepool {
                let path = folders[Int(file.folder)].path
                guard
                    case .success(let row) = EagleJSON.object(in: path, atMost: EagleJSON.itemBytes)
                else { return nil }
                return EagleItem(row)
            }
        }
        var items = files[range].map(item)
        if items.contains(where: { $0 == nil }) {
            pause()
            for (at, file) in zip(items.indices, files[range]) where items[at] == nil {
                items[at] = item(file)
            }
        }
        // After the items, so that a folder one of them was put into just now is known. A list that is
        // the same as before is not read again.
        if eagle.mark == nil || EagleJSON.Mark(in: eagle.path) != eagle.mark {
            var reads = 1
            while case .failure = autoreleasepool(invoking: { eagle.read() }) {
                if reads == Self.listReads { return nil }
                reads += 1
                pause()
            }
        }
        guard let list = eagle.folders else { return nil }
        let turns = zip(files[range], items).map { file, item -> Turn in
            guard let item else { return .unreadable }
            switch list.hides(item) {
            case .unclear: return .unreadable
            case let hidden?: return .hidden(hidden)
            case nil:
                return .comes(
                    Words(
                        details: ItemDetails(
                            title: item.title(ofFile: file.name), note: item.note,
                            sourceURL: item.address),
                        tags: item.tags + (starsAsTags ? [item.starTag].compactMap(\.self) : [])))
            }
        }
        return (turns, eagle)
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
