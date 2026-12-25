import Foundation
import Synchronization

/// A folder's path as the app shows it: the home folder written as `~`.
public func displayPath(of folder: URL, home: URL) -> String {
    LibrarySize.display(folder, home: home)
}

/// What `library.storage` answers: the library folder's path for a person to read, and its size,
/// measured in the background so that no request waits on a large library.
final class LibrarySize: Sendable {
    /// A size measured longer ago than this is measured again at the next request. General asks a
    /// few times as it opens, over a longer time than this, and shows the last answer: the size
    /// after whatever was added since it was open before (librarySize.ts).
    static let maxAge: TimeInterval = 2

    let folder: URL
    /// The folder's path with the home folder written as `~`.
    let displayPath: String
    private let now: @Sendable () -> Date
    /// How the folder is measured: `walk`, or a stand-in in tests.
    private let walker: @Sendable (URL) -> Int?
    private let state = Mutex(State())

    private struct State {
        var bytes: Int?
        /// When the newest measurement started.
        var measuredAt: Date?
        var running: Task<Void, Never>?
    }

    init(
        folder: URL, home: URL, now: @escaping @Sendable () -> Date,
        walk: @escaping @Sendable (URL) -> Int? = LibrarySize.walk
    ) {
        self.folder = folder
        displayPath = Self.display(folder, home: home)
        self.now = now
        walker = walk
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
        let (folder, walk) = (self.folder, walker)
        // The walk blocks on the file system, so it runs on a dispatch queue rather than in
        // Swift's cooperative pool.
        let measured = await withCheckedContinuation { done in
            DispatchQueue.global(qos: .utility).async { done.resume(returning: walk(folder)) }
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

    /// `folder`'s path with `home` written as `~` where the folder lies inside it, compared whole
    /// component by whole component: as given, then with links resolved (which also finds a home
    /// written in another letter case on a volume that ignores case). Any other path as it is.
    static func display(_ folder: URL, home: URL) -> String {
        let given = components(folder.standardizedFileURL.path(percentEncoded: false))
        let pairs: [([String]?, [String]?)] = [
            (given, components(home.standardizedFileURL.path(percentEncoded: false))),
            (resolved(folder), resolved(home)),
        ]
        for case (let path?, let home?) in pairs where !home.isEmpty && path.starts(with: home) {
            return (["~"] + path.dropFirst(home.count)).joined(separator: "/")
        }
        return "/" + given.joined(separator: "/")
    }

    /// A path's components, split at every `/` scalar: split by Character, a combining mark or
    /// joiner after a slash would hide the boundary inside one Character.
    private static func components(_ path: String) -> [String] {
        path.unicodeScalars.split(separator: "/").map { String(Substring($0)) }
    }

    /// The components of `url`'s real path, or nil when there is nothing at `url`.
    private static func resolved(_ url: URL) -> [String]? {
        guard let real = realpath(url.path(percentEncoded: false), nil) else { return nil }
        defer { free(real) }
        return components(String(cString: real))
    }
}
