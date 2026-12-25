import Foundation
import SquurlService
import Synchronization

@testable import SquurlShell

/// This Mac's own disk and no other, with nothing asked of the system.
struct OneDisk: Volumes {
    private static let own = Volume(uuid: "OWN", name: "Macintosh HD", top: "/", own: true)
    func all() -> [Volume] { [Self.own] }
    func volume(of path: String) -> Volume? {
        FileManager.default.fileExists(atPath: path) ? Self.own : nil
    }
    func watch(_ watcher: any VolumeWatcher) -> any Sendable { 0 }
}

extension LibrarySeat where Library == LibraryHost {
    /// The library at `url`, for one test: nothing is noted of it.
    static func test(
        at url: URL,
        opening: @escaping Opening = {
            try await LibraryHost.open(at: $0, making: $1.makes, options: $1.options)
        }
    ) -> AppLibrary {
        .ofApp(usual: url, support: nil, volumes: OneDisk(), opening: opening)
    }

    /// One that does not open, with `error`.
    static func failing(_ error: any Error, at url: URL = URL(filePath: "/nowhere")) -> AppLibrary {
        .test(at: url) { _, _ in throw error }
    }
}

/// A disk that is a folder, moved out of sight when it goes.
final class GoingDisk: Volumes {
    let top: URL
    private let there = Mutex(true)
    private let watchers = Mutex<[any VolumeWatcher]>([])

    init(_ top: URL) throws {
        try FileManager.default.createDirectory(at: top, withIntermediateDirectories: true)
        // As the system names it: temporary folders lie behind a link.
        self.top = URL(
            filePath: SingleInstance.canonical(top.path(percentEncoded: false)),
            directoryHint: .isDirectory)
    }

    private var aside: URL { top.deletingLastPathComponent().appending(path: "aside") }
    private var path: String {
        let path = top.path(percentEncoded: false)
        return path.hasSuffix("/") ? String(path.dropLast()) : path
    }
    private var own: Volume { Volume(uuid: "OWN", name: "Macintosh HD", top: "/", own: true) }
    private var disk: Volume { Volume(uuid: "T7", name: "T7", top: path, own: false) }

    func all() -> [Volume] { there.withLock { $0 } ? [own, disk] : [own] }
    func volume(of path: String) -> Volume? {
        guard FileManager.default.fileExists(atPath: path) else { return nil }
        return path.hasPrefix(self.path) ? disk : own
    }
    func watch(_ watcher: any VolumeWatcher) -> any Sendable {
        watchers.withLock { $0.append(watcher) }
        return 0
    }
    func go() throws {
        try FileManager.default.moveItem(at: top, to: aside)
        there.withLock { $0 = false }
        for watcher in watchers.withLock({ $0 }) { watcher.volumesChanged() }
    }
    func come() throws {
        try FileManager.default.moveItem(at: aside, to: top)
        there.withLock { $0 = true }
        for watcher in watchers.withLock({ $0 }) { watcher.volumesChanged() }
    }
}
