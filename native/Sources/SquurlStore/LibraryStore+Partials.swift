import Darwin
import Foundation
import Synchronization

/// Temporary copies an add writes into `originals/YYYY/MM/` before renaming them into place
/// (`cloneFile`, `LibraryStore.bring`). A crash between the two leaves one behind; opening the
/// library sweeps them.
enum PartialFiles {
    static let prefix = ".partial-"

    /// Names of the temporaries adds in this process are writing now. The library lock keeps
    /// other processes out, so these are the only live ones.
    private static let live = Mutex<Set<String>>([])

    /// A fresh temporary name, registered as live until `finished(_:)`.
    static func begin() -> String {
        let name = prefix + UUID().uuidString
        _ = live.withLock { $0.insert(name) }
        return name
    }

    static func finished(_ name: String) {
        _ = live.withLock { $0.remove(name) }
    }

    static func isLive(_ name: String) -> Bool { live.withLock { $0.contains(name) } }

    /// Whether `name` is exactly what `begin()` makes: the prefix and a UUID, nothing else.
    static func isPartialName(_ name: String) -> Bool {
        guard name.hasPrefix(prefix) else { return false }
        let rest = name.dropFirst(prefix.count)
        guard let uuid = UUID(uuidString: String(rest)) else { return false }
        return uuid.uuidString == rest
    }

    /// Removes leftover temporaries from `originals/YYYY/MM/`: only regular files with the
    /// store's own temporary name, never a live one, never through a symbolic link (every
    /// folder is opened relative to its parent with `O_NOFOLLOW`) and never outside
    /// `originals/`. Best effort; returns the paths removed, relative to `originals/`.
    @discardableResult
    static func sweep(originals: URL) -> [String] {
        // A trailing slash would make `open` follow a link in the last component.
        var path = originals.path
        while path.count > 1, path.hasSuffix("/") { path.removeLast() }
        let root = Darwin.open(path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
        guard root >= 0 else { return [] }
        defer { Darwin.close(root) }
        var removed: [String] = []
        for year in entries(root) {
            let yearFD = openFolder(year, in: root)
            guard yearFD >= 0 else { continue }
            defer { Darwin.close(yearFD) }
            for month in entries(yearFD) {
                let monthFD = openFolder(month, in: yearFD)
                guard monthFD >= 0 else { continue }
                defer { Darwin.close(monthFD) }
                for name in entries(monthFD) where isPartialName(name) && !isLive(name) {
                    var info = stat()
                    guard fstatat(monthFD, name, &info, AT_SYMLINK_NOFOLLOW) == 0,
                        info.st_mode & S_IFMT == S_IFREG,
                        unlinkat(monthFD, name, 0) == 0
                    else { continue }
                    removed.append("\(year)/\(month)/\(name)")
                }
            }
        }
        return removed.sorted()
    }

    /// A child folder of `parent`, or -1 if it is anything else (a link, a file).
    private static func openFolder(_ name: String, in parent: Int32) -> Int32 {
        openat(parent, name, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
    }

    /// The names in an open folder, without `.` and `..`. Leaves `folder` open.
    private static func entries(_ folder: Int32) -> [String] {
        let copy = dup(folder)
        guard copy >= 0 else { return [] }
        guard let stream = fdopendir(copy) else {
            Darwin.close(copy)
            return []
        }
        defer { closedir(stream) }
        var names: [String] = []
        while let entry = readdir(stream) {
            let name = withUnsafeBytes(of: entry.pointee.d_name) { raw in
                String(decoding: raw.prefix { $0 != 0 }, as: UTF8.self)
            }
            if name != "." && name != ".." { names.append(name) }
        }
        return names
    }
}
