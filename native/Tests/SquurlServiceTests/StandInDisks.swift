import Foundation
import SquurlCore
import SquurlIPC
import SquurlModels
import SquurlStore
import Synchronization

@testable import SquurlService

/// Disks that are folders of a temporary one. One that is taken away is moved out of sight, so
/// nothing on it is to be found by its path, and what is held open of it goes on.
final class StandInDisks: Volumes {
    struct Disk: Sendable {
        var uuid: String?
        var name: String
        var folder: URL
        var isThere: Bool
    }

    let folder: URL
    private let disks = Mutex<[String: Disk]>([:])
    private let watchers = Mutex<[any VolumeWatcher]>([])

    /// `folder` stands for `/Volumes`.
    init(_ folder: URL) {
        self.folder = folder
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    }

    private func hidden(_ key: String) -> URL { folder.appending(path: ".away-\(key)") }

    /// A new, empty disk that is there. Returns its top.
    @discardableResult
    func make(_ key: String, name: String? = nil, uuid: String?? = nil) throws -> URL {
        let top = folder.appending(path: name ?? key, directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: top, withIntermediateDirectories: true)
        disks.withLock {
            $0[key] = Disk(
                uuid: uuid ?? "UUID-\(key)", name: name ?? key, folder: top, isThere: true)
        }
        return top
    }

    /// The cable is pulled, or an eject has gone through.
    func take(_ key: String, tell: Bool = true) throws {
        let disk = disks.withLock { $0[key]! }
        try FileManager.default.moveItem(at: disk.folder, to: hidden(key))
        disks.withLock { $0[key]!.isThere = false }
        if tell { self.tell() }
    }

    /// It is connected again, under `name` when another has taken its own.
    func bring(_ key: String, as name: String? = nil) throws {
        let top = folder.appending(
            path: name ?? disks.withLock { $0[key]!.name }, directoryHint: .isDirectory)
        try FileManager.default.moveItem(at: hidden(key), to: top)
        disks.withLock {
            $0[key]!.folder = top
            $0[key]!.isThere = true
            if let name { $0[key]!.name = name }
        }
        tell()
    }

    /// Somebody gives a disk that is there another name, and with it another place.
    func rename(_ key: String, to name: String) throws {
        try take(key, tell: false)
        try bring(key, as: name)
    }

    /// Asks as macOS does before it takes a disk away. Off the shared threads, which it holds.
    func ask(_ key: String) async {
        let top = path(disks.withLock { $0[key]!.folder })
        let watchers = watchers.withLock { $0 }
        await withCheckedContinuation { done in
            DispatchQueue(label: "squurl.test.eject").async {
                for watcher in watchers { watcher.letGo(of: top) }
                done.resume()
            }
        }
    }

    func tell() { for watcher in watchers.withLock({ $0 }) { watcher.volumesChanged() } }

    private func path(_ url: URL) -> String {
        let plain = trimmed(url.path(percentEncoded: false))
        guard let real = realpath(plain, nil) else { return plain }
        defer { free(real) }
        return String(cString: real)
    }

    private func volume(_ disk: Disk) -> Volume {
        Volume(uuid: disk.uuid, name: disk.name, top: path(disk.folder), own: false)
    }
    private let own = Volume(uuid: "UUID-own", name: "Macintosh HD", top: "/", own: true)

    /// Set to keep whoever asks for all disks waiting, as one that does not answer does.
    let holdsAll = Mutex<DispatchSemaphore?>(nil)

    func all() -> [Volume] {
        if let held = holdsAll.withLock({ $0 }) {
            held.wait()
            held.signal()
        }
        return now
    }

    private var now: [Volume] {
        [own] + disks.withLock { $0.values.filter(\.isThere) }.map(volume)
    }

    func volume(of path: String) -> Volume? {
        guard LibraryWhereabouts.isThere(path) else { return nil }
        let real = self.path(URL(filePath: path))
        // As the real one, this asks no other disk.
        return now.first { !$0.own && (real == $0.top || real.hasPrefix($0.top + "/")) } ?? own
    }

    func watch(_ watcher: any VolumeWatcher) -> any Sendable {
        watchers.withLock { $0.append(watcher) }
        return 0
    }
}

/// A library with a core over it, as the seat has it.
final class TestLibrary: OpenedLibrary {
    let url: URL
    let core: Core
    private let closed = Mutex(false)
    var isClosed: Bool { closed.withLock { $0 } }

    init(
        _ url: URL, making: Bool, _ options: LibraryStore.OpenOptions = .init()
    ) throws {
        self.url = url
        var options = options
        options.dailySnapshot = false
        if making {
            try FileManager.default.createDirectory(
                at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        }
        core = Core(
            store: making
                ? try .create(at: url, name: "T", options: options)
                : try .open(at: url, options: options))
    }

    init(_ url: URL, over core: Core) {
        self.url = url
        self.core = core
    }

    func close() async {
        await core.stop()
        try? await core.store.close()
        closed.withLock { $0 = true }
    }
}

/// Whoever serves the library, and what it heard.
final class TestServing: LibraryServing {
    let heard = Mutex<[String]>([])
    let library = Mutex<TestLibrary?>(nil)
    /// What came first: `attach`, `attached`, and what a test adds.
    let steps = Mutex<[String]>([])
    private let attaching: @Sendable () async -> Void
    /// `attaching` runs before `attach` returns.
    init(attaching: @escaping @Sendable () async -> Void = {}) { self.attaching = attaching }
    func attach(_ core: Core) async {
        heard.withLock { $0.append("attach \(core.store.manifest.id.rawValue)") }
        steps.withLock { $0.append("attach") }
        await attaching()
    }
    func attached() async { steps.withLock { $0.append("attached") } }
    func detach(_ why: LibraryMissing) async {
        // Nothing is closed while somebody is still served from it.
        let open = library.withLock { $0?.isClosed == false }
        heard.withLock { $0.append("detach \(why.rawValue)\(open ? "" : ", closed already")") }
    }
    func missing(_ why: LibraryMissing?) {
        heard.withLock { $0.append("missing \(why?.rawValue ?? "?")") }
    }
}
