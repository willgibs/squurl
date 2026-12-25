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
            // A Mac that was set up from another: the home folder may have another name.
            if found == .gone(.nothing), record.id != nil, let usual,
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

    static func isThere(_ path: String) -> Bool {
        var info = stat()
        return stat(path, &info) == 0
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
