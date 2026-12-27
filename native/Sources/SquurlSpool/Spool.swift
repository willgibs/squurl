import Darwin
import Foundation
import SquurlModels
import Synchronization

/// The Inbox spool (`docs/protocols/inbox-spool.md`): a folder of complete entries that wait
/// for the app. Writers (the native host) call `write`; the importer inside the app claims,
/// checks, finishes or fails entries. Every operation opens the root and its folders afresh
/// without following links, checks they are real folders owned by this user, and works
/// through descriptors, so nothing is written or read through a planted link.
///
/// ```
/// Inbox/
///   tmp/               writers build entries here
///   new/<id>/          complete entries, ready to import
///   processing/<id>/   claimed by the importer
///   failed/<id>/       entries that could not be imported, with failure.json
///   imported.log       ids of the last 10,000 imported entries
/// ```
public final class Spool: Sendable {
    public let root: URL
    public let kind: SpoolRootKind
    let now: @Sendable () -> Date
    /// Told of each entry once it is imported (`complete`).
    let imported: (@Sendable (SpoolEntry) -> Void)?
    let limits: Limits
    /// Ids in `imported.log`, loaded on first use.
    private let importedLog = Mutex<ImportedLog?>(nil)

    /// Overridable for tests: the space checks of the writer.
    public struct Limits: Sendable {
        public var spoolBytes = SpoolLimits.localSpoolBytes
        public var minimumFreeBytes = SpoolLimits.minimumFreeBytes
        public var payloadBytes = SpoolLimits.localPayloadBytes
        public init() {}
    }

    public init(
        root: URL, kind: SpoolRootKind = .local, limits: Limits = Limits(),
        now: @escaping @Sendable () -> Date = { Date() },
        imported: (@Sendable (SpoolEntry) -> Void)? = nil
    ) {
        self.root = root
        self.kind = kind
        self.limits = limits
        self.now = now
        self.imported = imported
    }

    /// `~/Library/Application Support/Squurl/Inbox/` for `home`.
    public static func localRoot(home: URL = FileManager.default.homeDirectoryForCurrentUser)
        -> URL
    {
        home.appending(
            path: "Library/Application Support/Squurl/Inbox", directoryHint: .isDirectory)
    }

    enum Folder: String, CaseIterable {
        case tmp, new, processing, failed
    }

    static let logFile = "imported.log"
    static let logKeep = 10_000
    /// Folders being deleted are first renamed to this prefix, so they leave listings at once.
    static let trashPrefix = ".trash-"

    // MARK: Folders

    /// Opens the root, creating it and its folders with mode 0700 when missing (the parent
    /// folders too). Fails if any of them is a link, not a folder, or not owned by this user.
    func openRoot(create: Bool) throws(SpoolIOError) -> Directory {
        if create {
            let parent = root.deletingLastPathComponent()
            do {
                try FileManager.default.createDirectory(
                    at: parent, withIntermediateDirectories: true,
                    attributes: [.posixPermissions: 0o700])
            } catch {
                throw SpoolIOError("create \(parent.lastPathComponent)", EACCES)
            }
        }
        return try Directory.open(path: root.path, create: create, fixMode: true)
    }

    func open(_ folder: Folder, in rootDirectory: Directory, create: Bool = true)
        throws(SpoolIOError)
        -> Directory
    {
        try rootDirectory.child(folder.rawValue, create: create, fixMode: true)
    }

    /// Creates the root and its folders (mode 0700) and checks them. The importer calls it at
    /// start; writers need not, `write` does the same.
    public func prepare() throws(SpoolIOError) {
        let rootDirectory = try openRoot(create: true)
        for folder in Folder.allCases { _ = try open(folder, in: rootDirectory) }
    }

    /// Entries waiting in `new/` (valid names only), for the native host's `spooled` count.
    public func waitingCount() throws(SpoolIOError) -> Int {
        let rootDirectory = try openRoot(create: false)
        return try open(.new, in: rootDirectory, create: false).names().count(
            where: SpoolNames.isEntryID)
    }

    // MARK: imported.log

    struct ImportedLog {
        var order: [String]
        var set: Set<String>
    }

    /// Runs `body` on the log (read on first use) under its lock.
    private func withLog<T>(
        _ rootDirectory: Directory, _ body: (inout ImportedLog) throws(SpoolIOError) -> T
    ) throws(SpoolIOError) -> T {
        try importedLog.withLock { (cached: inout ImportedLog?) throws(SpoolIOError) -> T in
            if cached == nil {
                // A log that is missing, a link or unreadable counts as empty; it is rewritten
                // whole at the next compaction.
                let data = (try? rootDirectory.read(Self.logFile, limit: 4 << 20)) ?? Data()
                let ids = String(decoding: data, as: UTF8.self).split(separator: "\n")
                    .map(String.init).filter(SpoolNames.isEntryID).suffix(Self.logKeep)
                cached = ImportedLog(order: Array(ids), set: Set(ids))
            }
            return try body(&cached!)
        }
    }

    /// Whether `id` was imported (it is in the log).
    func wasImported(_ id: String, _ rootDirectory: Directory) -> Bool {
        (try? withLog(rootDirectory) { $0.set.contains(id) }) ?? false
    }

    /// Appends `id` to the log, compacting it to the newest 10,000 ids when it doubles.
    func appendToLog(_ id: String, _ rootDirectory: Directory) throws(SpoolIOError) {
        try withLog(rootDirectory) { (log: inout ImportedLog) throws(SpoolIOError) in
            // It counts as imported once that is on disk, not before: an entry whose id could not be
            // written stays, and is looked at again.
            guard !log.set.contains(id) else { return }
            if log.order.count >= 2 * Self.logKeep {
                let kept = log.order.suffix(Self.logKeep - 1) + [id]
                let temporary = ".imported-\(ULID.make())"
                try rootDirectory.create(temporary, Data(kept.map { $0 + "\n" }.joined().utf8))
                do throws(SpoolIOError) {
                    try rootDirectory.rename(
                        temporary, to: rootDirectory, as: Self.logFile, exclusive: false)
                } catch {
                    try? rootDirectory.removeTree(temporary)
                    throw error
                }
                log = ImportedLog(order: Array(kept), set: Set(kept))
                return
            }
            let fd = openat(
                rootDirectory.fd, Self.logFile,
                O_WRONLY | O_APPEND | O_CREAT | O_NOFOLLOW | O_CLOEXEC, S_IRUSR | S_IWUSR)
            guard fd >= 0 else { throw SpoolIOError("open \(Self.logFile)") }
            let file = OpenFile(fd: fd)
            var info = Darwin.stat()
            guard fstat(fd, &info) == 0, info.st_mode & S_IFMT == S_IFREG,
                info.st_uid == geteuid()
            else { throw SpoolIOError("\(Self.logFile) is not a regular file", EFTYPE) }
            try file.write(Data((id + "\n").utf8), name: Self.logFile)
            // On disk before the entry's folder is deleted, so a crash between them never
            // re-imports it.
            guard fsync(fd) == 0 else { throw SpoolIOError("sync \(Self.logFile)") }
            log.order.append(id)
            log.set.insert(id)
        }
    }

    // MARK: Removing

    /// Gives an entry folder of ours back its 0700 mode before it is moved: a folder another
    /// process made read-only cannot change parent, and would stick where it is. Links and
    /// folders that are not ours are left alone (the move then handles or refuses them).
    func unlock(_ name: String, in directory: Directory) {
        guard let info = try? directory.info(name), info.st_mode & S_IFMT == S_IFDIR,
            info.st_uid == geteuid(), info.st_mode & 0o700 != 0o700
        else { return }
        _ = try? directory.child(name, fixMode: true)
    }

    /// Deletes `name` from `directory` for good: renamed out of sight first, so it leaves
    /// listings at once and a crash mid-delete leaves only a `.trash-` name that `cleanUp`
    /// finishes. Links are removed, never followed.
    func remove(_ name: String, from directory: Directory) throws(SpoolIOError) {
        let trash = Self.trashPrefix + ULID.make()
        unlock(name, in: directory)
        try directory.rename(name, to: directory, as: trash, exclusive: true)
        try directory.removeTree(trash)
    }
}
