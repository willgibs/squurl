import Foundation
import Synchronization

/// What `library.storage` answers: the library folder's path for a person to read, and its size,
/// measured in the background so that no request waits on a large library.
final class LibrarySize: Sendable {
    /// A size measured longer ago than this is measured again at the next request.
    static let maxAge: TimeInterval = 60

    let folder: URL
    /// The folder's path with the home folder written as `~`.
    let displayPath: String
    private let now: @Sendable () -> Date
    private let state = Mutex(State())

    private struct State {
        var bytes: Int?
        /// When the newest measurement started.
        var measuredAt: Date?
        var running: Task<Void, Never>?
    }

    init(folder: URL, home: URL, now: @escaping @Sendable () -> Date) {
        self.folder = folder
        displayPath = Self.display(folder, home: home)
        self.now = now
    }

    /// The newest size, nil until a measurement has ended. Starts one when there is none yet or
    /// the newest started more than `maxAge` ago, unless one is running; never waits for it.
    func bytes() -> Int? {
        let at = now()
        return state.withLock { s in
            let stale = s.measuredAt.map { at.timeIntervalSince($0) > Self.maxAge } ?? true
            if stale, s.running == nil {
                s.running = Task.detached(priority: .utility) { [self] in await measure(at: at) }
            }
            return s.bytes
        }
    }

    /// Waits for the running measurement, if any (tests).
    func settle() async { await state.withLock { $0.running }?.value }

    private func measure(at start: Date) async {
        let folder = self.folder
        // The walk blocks on the file system, so it runs on a dispatch queue rather than in
        // Swift's cooperative pool.
        let measured = await withCheckedContinuation { done in
            DispatchQueue.global(qos: .utility).async { done.resume(returning: Self.walk(folder)) }
        }
        state.withLock { s in
            if let measured { s.bytes = measured }
            s.measuredAt = start
            s.running = nil
        }
    }

    /// Bytes in every regular file under `folder`. Symbolic links are skipped, never followed,
    /// so nothing outside the library is counted. Nil when the folder cannot be read.
    static func walk(_ folder: URL) -> Int? {
        let root = folder.resolvingSymlinksInPath()
        var isFolder: ObjCBool = false
        let keys: Set<URLResourceKey> = [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey]
        guard
            FileManager.default.fileExists(
                atPath: root.path(percentEncoded: false), isDirectory: &isFolder),
            isFolder.boolValue,
            let files = FileManager.default.enumerator(
                at: root, includingPropertiesForKeys: Array(keys), errorHandler: { _, _ in true })
        else { return nil }
        var total = 0
        for case let file as URL in files {
            guard let values = try? file.resourceValues(forKeys: keys),
                values.isSymbolicLink != true, values.isRegularFile == true
            else { continue }
            total += values.fileSize ?? 0
        }
        return total
    }

    /// `folder`'s path with `home` written as `~`; any other path as it is.
    static func display(_ folder: URL, home: URL) -> String {
        func plain(_ url: URL) -> String {
            let path = url.standardizedFileURL.path(percentEncoded: false)
            return path.count > 1 && path.hasSuffix("/") ? String(path.dropLast()) : path
        }
        let path = plain(folder)
        let home = plain(home)
        guard home != "/", !home.isEmpty else { return path }
        if path == home { return "~" }
        if path.hasPrefix(home + "/") { return "~" + path.dropFirst(home.count) }
        return path
    }
}
