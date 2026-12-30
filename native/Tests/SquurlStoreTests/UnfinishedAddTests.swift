import Darwin
import Foundation
import GRDB
import SquurlModels
import SquurlTestKit
import Synchronization
import Testing

@testable import SquurlStore

/// Squurl ends in the middle of an add. The files the add had brought into `originals/` go when
/// the library is opened again, and no other file does. The process is really killed: each end is
/// a child process that stops itself with a signal nothing can catch.
@Suite struct UnfinishedAddTests {
    static let clock = Date(timeIntervalSince1970: 1_794_000_000)
    static let png = LinkPictureFacts(mime: "image/png", fileExtension: "png", width: 1, height: 1)

    // MARK: In the child

    /// The folder a test and its child share, by the test's process and name.
    private static func folder(_ name: String, of process: pid_t) -> URL {
        FileManager.default.temporaryDirectory.appending(
            path: "squurl-ended-\(process)-\(name)", directoryHint: .isDirectory)
    }

    private static func pictures(_ seeds: ClosedRange<Int>) -> [NewItem] {
        seeds.map {
            NewItem(.data(Data("picture \($0)".utf8), mime: "image/png", fileName: "\($0).png"))
        }
    }

    private static func link(_ url: String) -> NewItem {
        NewItem(.url(url), picture: .picture(Data("page of \(url)".utf8), png))
    }

    /// Opens the library the parent made, does `add` and ends at `step`.
    private static func end(
        at step: AddStep, _ name: String, _ add: (LibraryStore) async throws -> Void
    ) async throws {
        let url = folder(name, of: getppid()).appending(path: "Test.squurllibrary")
        let store = try LibraryStore.open(at: url, options: TestClock(clock).options)
        store.atAddStep.withLock {
            $0 = { reached in
                guard reached == step else { return }
                kill(getpid(), SIGKILL)
                // It can return before the process is gone, and the add would go on.
                while true { pause() }
            }
        }
        try await add(store)
    }

    private static func addThree(_ store: LibraryStore) async throws {
        _ = try await store.addItems(pictures(10...11) + [link("https://example.com/new")])
    }

    // MARK: In the parent

    /// A library with a picture, a link without one, and a file the person put there.
    private final class Ended: Sendable {
        let folder: URL
        var url: URL { folder.appending(path: "Test.squurllibrary") }
        let before: Set<String>

        init(_ name: String) async throws {
            folder = UnfinishedAddTests.folder(name, of: getpid())
            try? FileManager.default.removeItem(at: folder)
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            let library = folder.appending(path: "Test.squurllibrary")
            let store = try LibraryStore.create(
                at: library, name: "Test", options: TestClock(clock).options)
            _ = try await store.addItems(
                UnfinishedAddTests.pictures(1...1) + [NewItem(.url("https://example.com/old"))])
            let month = try #require(
                FileManager.default.subpaths(atPath: library.path)?.first {
                    $0.hasPrefix("originals/") && $0.hasSuffix(".png")
                })
            let theirs = library.appending(path: month).deletingLastPathComponent()
                .appending(path: "theirs.png")
            try Data("theirs".utf8).write(to: theirs)
            before = Self.files(library)
            try await store.close()
        }

        deinit { try? FileManager.default.removeItem(at: folder) }

        static func files(_ library: URL) -> Set<String> {
            let originals = library.appending(path: "originals")
            let all = FileManager.default.subpaths(atPath: originals.path) ?? []
            return Set(
                all.filter { !$0.hasSuffix(".DS_Store") && $0.split(separator: "/").count > 2 })
        }

        /// What the ended add left, beside what was there.
        var left: Set<String> { Self.files(url).subtracting(before) }

        func open() throws -> LibraryStore {
            try LibraryStore.open(at: url, options: TestClock(clock).options)
        }
    }

    private static func notes(_ store: LibraryStore) async throws -> Int {
        try await store.pool.read { db in try LibraryStore.incomingNotes(db).count }
    }

    /// The note an add in this library writes of a file with these bytes.
    private static func note(of path: String, _ bytes: Data, _ store: LibraryStore) throws
        -> IncomingNote
    {
        IncomingNote(
            path: path, sha256: LibraryStore.sha256(bytes), byteSize: Int64(bytes.count),
            boot: try #require(LibraryStore.boot(store.package)))
    }

    private static func write(_ note: IncomingNote, _ store: LibraryStore) async throws {
        try await store.pool.write { db in try write(note, db) }
    }

    private static func write(_ note: IncomingNote, _ db: Database) throws {
        try db.execute(
            sql: "INSERT INTO incoming (path, sha256, byte_size, boot) VALUES (?, ?, ?, ?)",
            arguments: [note.path, note.sha256, note.byteSize, note.boot])
    }

    /// Opens the library again and checks that all the add left is gone, and nothing else.
    private func opensClean(_ ended: Ended, items: Int = 2) async throws {
        let store = try ended.open()
        await store.removeUnfinishedAdds()
        #expect(ended.left == [])
        #expect(Ended.files(ended.url) == ended.before)
        #expect(try await Self.notes(store) == 0)
        #expect(
            try await store.pool.read { try Int.fetchOne($0, sql: "SELECT COUNT(*) FROM items") }
                == items)
        try await store.close()
    }

    @Test func endedWithTheFilesWritten() async throws {
        let ended = try await Ended("written")
        await #expect(processExitsWith: .signal(SIGKILL)) {
            try await Self.end(at: .written, "written", Self.addThree)
        }
        #expect(ended.left.count == 3)
        try await opensClean(ended)
    }

    @Test func endedWithTheNamesNoted() async throws {
        let ended = try await Ended("noted")
        await #expect(processExitsWith: .signal(SIGKILL)) {
            try await Self.end(at: .noted, "noted", Self.addThree)
        }
        #expect(ended.left.count == 3)
        try await opensClean(ended)
    }

    @Test func endedWithTheFilesInPlace() async throws {
        let ended = try await Ended("placed")
        await #expect(processExitsWith: .signal(SIGKILL)) {
            try await Self.end(at: .placed, "placed", Self.addThree)
        }
        #expect(ended.left.filter { $0.contains("--itm_") }.count == 3)
        try await opensClean(ended)
    }

    @Test func endedInTheTransaction() async throws {
        let ended = try await Ended("inserted")
        await #expect(processExitsWith: .signal(SIGKILL)) {
            try await Self.end(at: .inserted, "inserted", Self.addThree)
        }
        #expect(ended.left.filter { $0.contains("--itm_") }.count == 3)
        try await opensClean(ended)
    }

    /// The rows are there, so the notes are not, and the files stay.
    @Test func endedRightAfterTheCommit() async throws {
        let ended = try await Ended("committed")
        await #expect(processExitsWith: .signal(SIGKILL)) {
            try await Self.end(at: .committed, "committed", Self.addThree)
        }
        let left = ended.left
        #expect(left.count == 3)
        let store = try ended.open()
        #expect(try await Self.notes(store) == 0)
        #expect(await store.removeUnfinishedAdds() == 0)
        #expect(ended.left == left)
        #expect(try await store.counts().library == 5)
        try await store.close()
    }

    @Test func endedAsALinkThatIsThereGetsItsPicture() async throws {
        let ended = try await Ended("given")
        await #expect(processExitsWith: .signal(SIGKILL)) {
            try await Self.end(at: .inserted, "given") { store in
                _ = try await store.addItems([Self.link("https://example.com/old")])
            }
        }
        #expect(ended.left.count == 1)
        try await opensClean(ended)
    }

    @Test func endedInTheAddOfOneFile() async throws {
        let ended = try await Ended("one")
        try Data("one file".utf8).write(to: ended.folder.appending(path: "one.png"))
        await #expect(processExitsWith: .signal(SIGKILL)) {
            try await Self.end(at: .noted, "one") { store in
                let file = Self.folder("one", of: getppid()).appending(path: "one.png")
                _ = try await store.addItem(fromFile: file)
            }
        }
        #expect(ended.left.count == 1)
        try await opensClean(ended)
    }

    @Test func endedInASync() async throws {
        let ended = try await Ended("sync")
        await #expect(processExitsWith: .signal(SIGKILL)) {
            try await Self.end(at: .placed, "sync") { store in
                let records = Self.pictures(20...21).enumerated().map {
                    UpsertInput(externalID: "\($0.offset)", item: $0.element)
                }
                _ = try await store.upsert(system: "test", records)
            }
        }
        #expect(ended.left.count == 2)
        try await opensClean(ended)
    }

    /// The same bytes saved again before the first file is looked at are a save of their own.
    @Test func theSameBytesAddedAgainMeanwhileStay() async throws {
        let ended = try await Ended("again")
        await #expect(processExitsWith: .signal(SIGKILL)) {
            try await Self.end(at: .placed, "again", Self.addThree)
        }
        let first = ended.left
        let store = try ended.open()
        let again = try await store.addItems(Self.pictures(10...11))
        #expect(again.outcomes.allSatisfy { if case .added = $0 { true } else { false } })
        let second = ended.left.subtracting(first)
        #expect(second.count == 2)
        #expect(await store.removeUnfinishedAdds() == 3)
        #expect(ended.left == second)
        try await store.close()
    }

    /// The end of the log is missing, and with it the notes: the files have nothing to prove whose
    /// they are.
    @Test func filesWhoseNoteIsTornStay() async throws {
        let ended = try await Ended("torn")
        await #expect(processExitsWith: .signal(SIGKILL)) {
            try await Self.end(at: .placed, "torn", Self.addThree)
        }
        let left = ended.left
        let wal = ended.url.appending(path: "squurl.db-wal")
        let size = try #require(
            FileManager.default.attributesOfItem(atPath: wal.path)[.size] as? Int)
        #expect(truncate(wal.path, off_t(size - 100)) == 0)
        let store = try ended.open()
        #expect(try await Self.notes(store) == 0)
        #expect(await store.removeUnfinishedAdds() == 0)
        #expect(ended.left == left)
        try await store.close()
    }

    enum Doubt: CaseIterable {
        /// The Mac was started since: the last commits may be lost, though they were answered.
        case startedSince
        /// Somebody worked on the file.
        case edited
        case shortened
        /// Previews are made only for an item that is there.
        case hasPreviews
        /// Some row names it after all.
        case named
        case leftByALink
        /// The note names no item's own file.
        case strange
    }

    /// Whatever speaks against it, the file stays, and is not looked at again.
    @Test(arguments: Doubt.allCases)
    func inDoubtTheFileStays(_ doubt: Doubt) async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let id = ItemID.generate(at: Self.clock)
        let path = "originals/2026/11/a--\(id.rawValue).png"
        let bytes = Data("left behind".utf8)
        let file = dir.libraryURL.appending(path: path)
        try FileManager.default.createDirectory(
            at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try bytes.write(to: file)
        var note = try Self.note(of: path, bytes, store)
        var sql: String?
        switch doubt {
        case .startedSince: note.boot = "another start"
        case .edited: try Data("left behinD".utf8).write(to: file)
        case .shortened: try Data("left".utf8).write(to: file)
        case .hasPreviews:
            try FileManager.default.createDirectory(
                at: store.package.url(
                    forRelativePath: LibraryStore.derivedFolder(of: id.rawValue)),
                withIntermediateDirectories: true)
        case .named:
            sql = """
                INSERT INTO items (id, kind, width, height, added_at, updated_at, original_path, rev)
                VALUES ('\(id.rawValue)', 'image', 1, 1, 0, 0, '\(path)', 0)
                """
        case .leftByALink:
            sql =
                "INSERT INTO left_pictures VALUES ('\(path)', '\(id.rawValue)', \(Self.clock.millis))"
        case .strange:
            note.path = "originals/2026/11/theirs.png"
            try FileManager.default.moveItem(
                at: file, to: dir.libraryURL.appending(path: note.path))
        }
        let (kept, statement) = (note, sql)
        try await Self.write(kept, store)
        if let statement { try await store.pool.write { try $0.execute(sql: statement) } }
        try await store.close()

        let reopened = try LibraryStore.open(at: dir.libraryURL, options: TestClock().options)
        #expect(await reopened.removeUnfinishedAdds() == 0)
        #expect(
            FileManager.default.fileExists(atPath: dir.libraryURL.appending(path: kept.path).path))
        #expect(try await Self.notes(reopened) == 0)
        try await reopened.close()
    }

    /// A copy made during an add holds none of its notes: the files are saved right after.
    @Test(arguments: Snapshot.Reason.allCases)
    func aCopyHasNoNotes(_ reason: Snapshot.Reason) async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let taken = Taken()
        store.atAddStep.withLock {
            $0 = { [weak store] step in
                guard step == .placed, let store else { return }
                taken.snapshot.withLock { $0 = try? store.snapshot(reason: reason) }
                taken.notes.withLock {
                    $0 = (try? store.pool.read { try LibraryStore.incomingNotes($0) }) ?? []
                }
            }
        }
        _ = try await store.addItems(Self.pictures(1...3))
        let copy = try #require(taken.snapshot.withLock { $0 })
        #expect(taken.notes.withLock { $0.count } == 3, "the library's own stay")
        #expect(try Self.notes(in: copy.url).isEmpty)
        #expect(LibraryStore.snapshotPassesCheck(copy))
        #expect(
            try FileManager.default.contentsOfDirectory(atPath: store.package.snapshotsURL.path)
                == [copy.url.lastPathComponent])
        try await store.close()
    }

    /// Such a copy written over the library's database by hand, as `cp` does: the same file, under
    /// the same start of the Mac, with files that have no previews.
    @Test func filesSavedSinceACopyWrittenOverTheDatabaseStay() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let taken = Taken()
        store.atAddStep.withLock {
            $0 = { [weak store] step in
                if step == .placed { taken.snapshot.withLock { $0 = try? store?.snapshot() } }
            }
        }
        _ = try await store.addItems([
            NewItem(.data(Data("a".utf8), mime: "application/zip", fileName: "a.zip")),
            NewItem(.data(Data("b".utf8), mime: "application/zip", fileName: "b.zip")),
        ])
        let files = Ended.files(dir.libraryURL)
        #expect(files.count == 2)
        try await store.close()
        let copy = try #require(taken.snapshot.withLock { $0 })
        let database = store.package.databaseURL
        let number = LibraryStore.boot(store.package)
        let handle = try FileHandle(forWritingTo: database)
        try handle.truncate(atOffset: 0)
        try handle.write(contentsOf: Data(contentsOf: copy.url))
        try handle.close()
        for suffix in ["-wal", "-shm"] { unlink(database.path + suffix) }
        #expect(LibraryStore.boot(store.package) == number)

        let opened = try LibraryStore.open(at: dir.libraryURL, options: TestClock().options)
        #expect(try await opened.counts().library == 0)
        #expect(await opened.removeUnfinishedAdds() == 0)
        #expect(Ended.files(dir.libraryURL) == files)
        try await opened.close()
    }

    private static func notes(in database: URL) throws -> [IncomingNote] {
        let queue = try DatabaseQueue(path: database.path)
        defer { try? queue.close() }
        return try queue.read { db in try LibraryStore.incomingNotes(db) }
    }

    /// A copy an earlier version made during an add holds its notes. Restored later, the library
    /// names none of the files, which were saved right after and which the copy the restore made
    /// still needs.
    @Test func filesSavedSinceARestoredCopyStay() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let taken = Taken()
        store.atAddStep.withLock {
            $0 = { [weak store] step in
                guard step == .placed, let store else { return }
                taken.snapshot.withLock { $0 = try? store.snapshot() }
                taken.notes.withLock {
                    $0 = (try? store.pool.read { try LibraryStore.incomingNotes($0) }) ?? []
                }
            }
        }
        _ = try await store.addItems(Self.pictures(1...3))
        let files = Ended.files(dir.libraryURL)
        #expect(files.count == 3)
        try await store.close()
        let copy = try #require(taken.snapshot.withLock { $0 })
        let earlier = try DatabaseQueue(path: copy.url.path)
        try await earlier.write { [notes = taken.notes.withLock { $0 }] db in
            for note in notes { try Self.write(note, db) }
        }
        try earlier.close()
        #expect(try Self.notes(in: copy.url).count == 3)

        try LibraryStore.restore(libraryAt: dir.libraryURL, from: copy, now: Self.clock)
        let database = dir.libraryURL.appending(path: "squurl.db")
        #expect(try Self.notes(in: database).isEmpty)
        let restored = try LibraryStore.open(at: dir.libraryURL, options: TestClock().options)
        #expect(try await restored.counts().library == 0)
        #expect(await restored.removeUnfinishedAdds() == 0)
        #expect(Ended.files(dir.libraryURL) == files)
        try await restored.close()
    }

    enum Copied: CaseIterable { case database, library }

    /// The same without Squurl's own restore: a copy of the database put in place by hand, or a
    /// copy of the whole library whose files were copied after the database. The files are of a
    /// kind that gets no previews.
    @Test(arguments: Copied.allCases)
    func filesSavedSinceACopyMadeByHandStay(_ copied: Copied) async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let copy = dir.url.appending(path: "Copy.squurllibrary", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: copy, withIntermediateDirectories: true)
        let names = ["squurl.db", "squurl.db-wal", "library.json"]
        @Sendable func bring(_ names: [String], from: URL, to: URL) throws {
            for name in names {
                try? FileManager.default.removeItem(at: to.appending(path: name))
                try FileManager.default.copyItem(
                    at: from.appending(path: name), to: to.appending(path: name))
            }
        }
        let library = dir.libraryURL
        store.atAddStep.withLock {
            $0 = { if $0 == .placed { try? bring(names, from: library, to: copy) } }
        }
        _ = try await store.addItems([
            NewItem(.data(Data("a".utf8), mime: "application/zip", fileName: "a.zip")),
            NewItem(.data(Data("b".utf8), mime: "application/zip", fileName: "b.zip")),
        ])
        let files = Ended.files(library)
        #expect(files.count == 2)
        try await store.close()
        switch copied {
        case .database: try bring(names, from: copy, to: library)
        case .library: try bring(["originals"], from: library, to: copy)
        }
        let url = copied == .database ? library : copy
        let opened = try LibraryStore.open(at: url, options: TestClock().options)
        #expect(try await opened.counts().library == 0)
        #expect(await opened.removeUnfinishedAdds() == 0)
        #expect(Ended.files(url) == files)
        try await opened.close()
    }

    /// Reading a large file takes its time. What somebody writes there meanwhile, into the file or
    /// in its place, was never read.
    @Test(arguments: [Data.WritingOptions.atomic, []])
    func aFileSavedOverWhileItIsReadStays(_ how: Data.WritingOptions) async throws {
        let ended = try await Ended("over\(how.rawValue)")
        let store = try ended.open()
        let path = "originals/2026/11/a--\(ItemID.generate(at: Self.clock).rawValue).png"
        let file = ended.url.appending(path: path)
        try Data("left".utf8).write(to: file)
        try await Self.write(Self.note(of: path, Data("left".utf8), store), store)
        try await store.close()
        let opened = try ended.open()
        opened.atAddStep.withLock {
            $0 = { if $0 == .read { try? Data("mine".utf8).write(to: file, options: how) } }
        }
        #expect(await opened.removeUnfinishedAdds() == 0)
        #expect(try Data(contentsOf: file) == Data("mine".utf8))
        #expect(try await Self.notes(opened) == 0)
        try await opened.close()
    }

    /// A damaged line of the table is no note, and does not keep the library from opening.
    @Test func aNoteThatCannotBeReadIsNone() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        try await store.pool.write { db in
            try db.execute(
                sql: "INSERT INTO incoming VALUES (x'00ff', 'a', 1, 'b'), ('p', 'a', 'many', 'b')")
        }
        try await store.close()
        let opened = try LibraryStore.open(at: dir.libraryURL, options: TestClock().options)
        #expect(await opened.removeUnfinishedAdds() == 0)
        try await opened.close()
    }

    /// Each way a row takes a file keeps the file and strikes its note out.
    @Test func whatARowTookIsNoLongerNoted() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let one = dir.url.appending(path: "one.png")
        try Data("one file".utf8).write(to: one)
        _ = try await store.addItem(fromFile: one)
        #expect(Ended.files(dir.libraryURL).count == 1)
        #expect(try await Self.notes(store) == 0)
        _ = try await store.addItems([NewItem(.url("https://a.example/"))])
        _ = try await store.addItems([Self.link("https://a.example/")])
        #expect(Ended.files(dir.libraryURL).count == 2)
        #expect(try await Self.notes(store) == 0)
        _ = try await store.upsert(
            system: "test", [UpsertInput(externalID: "1", item: Self.pictures(1...1)[0])])
        #expect(Ended.files(dir.libraryURL).count == 3)
        #expect(try await Self.notes(store) == 0)
        try await store.close()
    }

    /// An add that fails, or finds what it brought already there, leaves no file and no note.
    @Test func anAddThatEndsByItselfLeavesNothing() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let twice = Self.pictures(1...1) + Self.pictures(1...1) + [Self.link("https://a.example/")]
        let added = try await store.addItems(twice)
        #expect(added.outcomes.count == 3)
        #expect(Ended.files(dir.libraryURL).count == 2)
        #expect(try await Self.notes(store) == 0)
        await #expect(throws: (any Error).self) {
            try await store.addItems(Self.pictures(2...3), collection: .generate(at: Self.clock))
        }
        #expect(Ended.files(dir.libraryURL).count == 2)
        #expect(try await Self.notes(store) == 0)
        // A library that cannot note them takes none.
        try await store.pool.write { db in
            try db.execute(
                sql: """
                    CREATE TRIGGER full BEFORE INSERT ON incoming BEGIN
                        SELECT RAISE(ABORT, 'full');
                    END
                    """)
        }
        await #expect(throws: (any Error).self) { try await store.addItems(Self.pictures(4...5)) }
        #expect(Ended.files(dir.libraryURL).count == 2)
        try await store.close()
    }

    /// A disk that can go away while the Mac runs may take the last commits with it.
    @Test func onlyAVolumeTheMacRunsFromProvesAnything() throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        #expect(LibraryStore.boot(store.package) != nil)
        let away = dir.url.appending(path: "Away.squurllibrary", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: away, withIntermediateDirectories: true)
        try FileManager.default.createSymbolicLink(
            at: away.appending(path: "squurl.db"), withDestinationURL: URL(filePath: "/dev/null"))
        #expect(LibraryStore.boot(LibraryPackage(root: away)) == nil)
    }
}

private final class Taken: Sendable {
    let snapshot = Mutex<Snapshot?>(nil)
    let notes = Mutex<[IncomingNote]>([])
}
