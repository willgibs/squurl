import Darwin
import Foundation
import SquurlIPC
import SquurlModels
import SquurlStore

/// Finds a library again that was noted (`LibraryRecord`), with nothing opened and nothing made.
struct LibraryWhereabouts: Sendable {
    enum Answer: Hashable, Sendable {
        case here(URL)
        case away
        case gone(API.PlaceFound)
    }

    let volumes: any Volumes

    /// A disk is the same one by its number and, only when it has none, by its name. A library on
    /// another disk of that name, or another library at that path, is never taken for it.
    func find(_ record: LibraryRecord, usual: URL? = nil) -> Answer {
        guard let disk = record.disk, !disk.own, record.id != nil else {
            let found = look(at: record.path, for: record.id)
            // A Mac that was set up from another: the home folder may have another name. Only for
            // one that lay at the usual place there: when it lay elsewhere, one with its id at the
            // usual place is a copy that stayed behind.
            if found == .gone(.nothing), record.id != nil, let usual,
                Self.isUsual(record.path, as: usual),
                LibraryStore.id(ofLibraryAt: usual) == record.id
            {
                return .here(usual)
            }
            return found
        }
        if let there = volumes.volume(of: record.path), Self.isSame(there, disk) {
            return look(at: record.path, for: record.id)
        }
        guard let volume = volumes.all().first(where: { Self.isSame($0, disk) }) else {
            return .away
        }
        // The same disk under another name, or at another place.
        return look(at: volume.top + "/" + disk.below, for: record.id)
    }

    /// Whether `path` is the usual place in a home folder that is not on this Mac: `Pictures`, a
    /// folder and the library itself.
    private static func isUsual(_ path: String, as usual: URL) -> Bool {
        let there = (path as NSString).pathComponents
        return there.suffix(3) == usual.pathComponents.suffix(3)
            && !isThere(NSString.path(withComponents: Array(there.dropLast(3))))
    }

    private static func isSame(_ volume: Volume, _ disk: LibraryRecord.Disk) -> Bool {
        guard !volume.own else { return false }
        guard let uuid = disk.uuid else { return volume.uuid == nil && volume.name == disk.name }
        return volume.uuid == uuid
    }

    private func look(at path: String, for id: LibraryID?) -> Answer {
        guard Self.isThere(path) else {
            return Self.awayDisk(behind: path) == nil ? .gone(.nothing) : .away
        }
        let url = URL(filePath: path, directoryHint: .isDirectory)
        guard LibraryStore.isLibrary(at: url) else { return .gone(.nothing) }
        // One whose manifest cannot be read is opened, which says what is wrong with it.
        if let id, let found = LibraryStore.id(ofLibraryAt: url), found != id {
            return .gone(.anotherLibrary)
        }
        return .here(url)
    }

    /// What to remember of the library that is open at `url`.
    func record(_ id: LibraryID?, at url: URL) -> LibraryRecord {
        let path = trimmed(url.path(percentEncoded: false))
        let real = realpath(path, nil).map { resolved in
            defer { free(resolved) }
            return String(cString: resolved)
        }
        let volume = volumes.volume(of: path)
        return LibraryRecord(
            id: id, path: path,
            disk: volume.map {
                LibraryRecord.Disk(
                    uuid: $0.uuid, name: $0.name, own: $0.own, below: $0.below(real ?? path))
            })
    }

    /// Whether two records name one place: the same disk, by its number where it has one, and the same
    /// path on it, however that is reached. Asks no disk.
    static func isSamePlace(_ one: LibraryRecord, _ other: LibraryRecord) -> Bool {
        guard let a = one.disk, let b = other.disk else { return one.path == other.path }
        guard a.own == b.own, a.below == b.below else { return false }
        if a.own { return true }
        return a.uuid == nil && b.uuid == nil ? a.name == b.name : a.uuid == b.uuid
    }

    /// Whether two paths lead to one folder, however each is written.
    static func isSameFolder(_ one: URL, _ other: URL) -> Bool {
        var (a, b) = (stat(), stat())
        return stat(one.path(percentEncoded: false), &a) == 0
            && stat(other.path(percentEncoded: false), &b) == 0
            && a.st_dev == b.st_dev && a.st_ino == b.st_ino
    }

    /// Whether something is at `path`, as far as can be told: where Squurl may not look, or the disk
    /// does not answer, there may be. To open it then says what stands in the way.
    static func isThere(_ path: String) -> Bool {
        var info = stat()
        return stat(path, &info) == 0
            || ![ENOENT, ENOTDIR, ELOOP, ENAMETOOLONG].contains(errno)
    }

    /// Whether anything has this name, a link that leads nowhere too.
    static func isTaken(_ path: String) -> Bool {
        var info = stat()
        return lstat(path, &info) == 0
    }

    /// The name of the disk that a link at `path`, or at one of the folders it lies in, leads to,
    /// when that disk is not there: some people keep their library elsewhere by a link of their own.
    static func awayDisk(behind path: String) -> String? {
        var link = path
        while link.count > 1 {
            if let target = try? FileManager.default.destinationOfSymbolicLink(atPath: link) {
                let parts = (target as NSString).pathComponents
                guard parts.count > 2, parts[0] == "/", parts[1] == "Volumes" else { return nil }
                return isThere("/Volumes/" + parts[2]) ? nil : parts[2]
            }
            link = (link as NSString).deletingLastPathComponent
        }
        return nil
    }
}
