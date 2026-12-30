import Foundation
import SquurlModels
import SquurlTestKit
import Synchronization
import Testing

@testable import SquurlCore
@testable import SquurlIngest
@testable import SquurlStore

/// Folders a person brings in, on a real disk: what the conformance scenarios, which play the order
/// of things, cannot show.
@Suite struct FolderMovesTests {
    /// A GIF of one pixel, another picture for each number.
    static func picture(_ n: Int) -> Data {
        var bytes: [UInt8] = [
            0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 0, 1, 0, 0x80, 0, 0, UInt8(n >> 16 & 255),
            UInt8(n >> 8 & 255), UInt8(n & 255), 0, 0, 0, 0x2C,
        ]
        bytes += [0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 1, 0, 0x3B]
        return Data(bytes)
    }

    /// Writes files under a folder of the harness's, each picture changed a day after the one before.
    @discardableResult
    static func fill(_ dir: TempDir, _ names: [String], from first: Int = 1) throws -> URL {
        let root = dir.url.appending(path: "Given", directoryHint: .isDirectory)
        for (n, name) in names.enumerated() {
            let file = root.appending(path: name)
            try FileManager.default.createDirectory(
                at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
            try picture(first + n).write(to: file)
            let date = Date(timeIntervalSince1970: 1_400_000_000 + Double(n) * 86_400)
            try FileManager.default.setAttributes(
                [.modificationDate: date, .creationDate: date], ofItemAtPath: file.path)
        }
        return root
    }

    static func many(_ count: Int) -> [String] { (0..<count).map { "Years/\($0 % 7)/\($0).gif" } }

    static func until(
        _ moves: FolderMoves, _ id: API.MoveID, _ states: Set<API.MoveState>
    ) async throws -> API.Move {
        let end = ContinuousClock.now + .seconds(120)
        while ContinuousClock.now < end {
            let move = try #require(try await moves.list().first { $0.id == id })
            if states.contains(move.state) { return move }
            try await Task.sleep(for: .milliseconds(5))
        }
        Issue.record("the move did not get there")
        throw CancellationError()
    }

    static func ready(_ h: Harness, _ folder: URL, into: CollectionID? = nil) async throws
        -> API.Move
    {
        let move = try await h.core.moves.look([folder.path], into: into)
        return try await until(h.core.moves, move.id, [.ready])
    }

    private static func caller(_ h: Harness) async throws -> API.CallerInfo {
        try await h.session().caller
    }

    // MARK: Telling

    /// A window takes what it hears of after the end for a person's own add, and shows it at once
    /// above what they look at.
    @Test func allThatCameInIsToldBeforeTheEnd() async throws {
        let h = try Harness()
        let app = try await h.session()
        let root = try Self.fill(h.dir, Self.many(130))
        let ready = try await Self.ready(h, root)
        let heard = Task {
            var told = 0
            for await data in app.events {
                switch try APICoders.decoder().decode(API.Event.self, from: data) {
                case .changes(let changes) where changes.entities.contains(.item):
                    told += changes.itemIds.count
                case .moveChanged(let moved) where moved.move?.state == .ended: return told
                default: break
                }
            }
            return -1
        }
        _ = try await h.core.moves.start(ready.id, by: app.caller)
        #expect(try await heard.value == 130)
    }

    // MARK: Counting

    @Test func namesArePlacesAsTheFinderShowsThem() async throws {
        let h = try Harness()
        let long = String(repeating: "é", count: 120)
        let root = try Self.fill(
            h.dir,
            [
                "Work/a.gif", "Work/Q1: plans/b.gif", "Work/item 10/c.gif", "Work/item 2/d.gif",
                "Work/\(long)/e.gif", "Work/item 2/deep/deeper/f.gif",
            ]
        ).appending(path: "Work")
        // The Finder shows the colon of a stored name as a slash.
        let move = try await Self.ready(h, root)
        _ = try await h.core.moves.start(move.id, by: Self.caller(h))
        _ = try await Self.until(h.core.moves, move.id, [.ended])
        let all = try await h.core.store.collections()
        #expect(
            all.filter { $0.parentID == nil }.map(\.name) == [
                long, "item 2", "item 10", "Q1/ plans", "Work",
            ])
        #expect(all.filter { $0.parentID != nil }.map(\.name) == ["deep / deeper"])
        #expect(FolderWalk.title(" : ") == "/")
        #expect(FolderWalk.title("  ") == "Folder")
        #expect(FolderWalk.title(String(repeating: "x", count: 255)).count == 200)
    }

    // MARK: Deeper folders

    /// Brings a folder in and answers how it ended.
    private static func bring(_ h: Harness, _ folder: URL, into: CollectionID? = nil) async throws
        -> API.Move
    {
        let move = try await ready(h, folder, into: into)
        _ = try await h.core.moves.start(move.id, by: caller(h))
        return try await until(h.core.moves, move.id, [.ended])
    }

    /// The collections within the one of that name, or at the top, in their order, each with how many
    /// items it holds.
    private static func inside(_ h: Harness, _ name: String?) async throws -> [String] {
        let all = try await h.core.store.collections()
        let outer = name.flatMap { name in all.first { $0.name == name && $0.parentID == nil }?.id }
        return all.filter { $0.parentID == outer }.map { "\($0.name): \($0.itemCount)" }
    }

    /// More than `MOVE_WHOLE_MAX` go back in parts.
    @Test(arguments: [0, 330])
    func aDeeperFolderStandsBesideTheOneItLiesInAndGoesWithItsMove(more: Int) async throws {
        let h = try Harness()
        let root = try Self.fill(
            h.dir,
            [
                "Work/Harbor/a.gif", "Work/Harbor/Logos/b.gif", "Work/Harbor/Logos/Old/2019/c.gif",
                "Work/Harbor/Logos 2/d.gif", "Work/Harbor/Logos/Old 10/e.gif",
                "Work/Harbor/Logos/Old 9/f.gif", "Work/Harbor/Type/g.gif", "Work/Quay/x/y/h.gif",
            ] + (0..<more).map { "Work/Harbor/Logos/Old/2019/\($0).gif" })
        try FileManager.default.createDirectory(
            at: root.appending(path: "Work/Harbor/Logos/Empty/Too"),
            withIntermediateDirectories: true)
        let mine = try await h.core.store.createCollection(named: "Mine")
        let ready = try await Self.ready(h, root.appending(path: "Work"))
        #expect(ready.found.folders == 8)
        // Quay holds nothing itself.
        #expect(ready.found.collections == 9)

        let move = try await Self.bring(h, root.appending(path: "Work"))
        #expect(move.end == .done)
        #expect(try await Self.inside(h, nil) == ["Mine: 0", "Harbor: 1", "Quay: 0"])
        #expect(
            try await Self.inside(h, "Harbor") == [
                "Logos: 1", "Logos / Old / 2019: \(1 + more)", "Logos / Old 9: 1",
                "Logos / Old 10: 1", "Logos 2: 1", "Type: 1",
            ])
        #expect(try await Self.inside(h, "Quay") == ["x / y: 1"])
        #expect(try await h.core.store.collections().count == 1 + 9, "as many as were counted")

        _ = try await h.session().send(
            "history.undo", ["target": ["kind": "batch", "id": move.batchId.rawValue]])
        #expect(try await h.core.store.collections().map(\.id) == [mine])
        #expect(try await h.core.store.counts().library == 0)
    }

    /// An earlier version filed all of it under "Logos".
    @Test func broughtInAgainNothingIsDoubledAndWhatWasFiledStays() async throws {
        let h = try Harness()
        let root = try Self.fill(
            h.dir, ["Work/Harbor/Logos/a.gif", "Work/Harbor/Logos/Old/b.gif"])
        let work = root.appending(path: "Work")
        let harbor = try await h.core.store.createCollection(named: "Harbor")
        let logos = try await h.core.store.createCollection(named: "Logos", parent: harbor)
        let earlier = try await Self.bring(h, work, into: logos)
        #expect(earlier.found.collections == 0)
        #expect(try await Self.inside(h, "Harbor") == ["Logos: 2"])

        let second = try await Self.bring(h, work)
        #expect((second.progress.added, second.progress.there) == (0, 2))
        #expect(try await Self.inside(h, "Harbor") == ["Logos: 2", "Logos / Old: 1"])

        // Another folder since then, and a third time: only that one is new.
        try Self.fill(h.dir, ["Work/Harbor/Logos/New/c.gif"], from: 50)
        let third = try await Self.bring(h, work)
        #expect((third.progress.added, third.progress.there) == (1, 2))
        let all = ["Logos: 2", "Logos / Old: 1", "Logos / New: 1"]
        #expect(try await Self.inside(h, "Harbor") == all)

        // Each takes back what it made and nothing else.
        _ = try await h.core.store.undo(batch: third.batchId)
        #expect(try await Self.inside(h, "Harbor") == Array(all.prefix(2)))
        _ = try await h.core.store.undo(batch: second.batchId)
        #expect(try await Self.inside(h, "Harbor") == ["Logos: 2"])
        #expect(try await h.core.store.collections().map(\.id) == [harbor, logos])
        #expect(try await h.core.store.counts().library == 2)
    }

    @Test func aNameThatIsTooLongKeepsItsBeginningItsEndAndItsOwnCollection() async throws {
        let h = try Harness()
        let (start, end) = (String(repeating: "Söhne ", count: 15), "What was printed")
        let ways = ["one", "two"].map {
            "Work/Harbor/\(start)/The \($0) of many rounds that nobody could end/\(start)/\(end)"
        }
        let one = String(repeating: "x", count: 230)
        let root = try Self.fill(
            h.dir,
            [ways[0] + "/a.gif", ways[1] + "/b.gif", "Work/\(one)y/c.gif", "Work/\(one)z/d.gif"])
        let work = root.appending(path: "Work")
        // As an earlier version called both of the last two.
        let former = String(repeating: "x", count: 200)
        _ = try await h.core.store.createCollection(named: former)

        for count in 1...2 {
            let move = try await Self.bring(h, work)
            #expect(move.progress.added == (count == 1 ? 4 : 0))
            let long = try await Self.inside(h, "Harbor")
            #expect(long.count == 2)
            for name in long.map({ String($0.dropLast(3)) }) {
                #expect(name.utf16.count <= 200)
                #expect(name.hasPrefix("Söhne Söhne"))
                #expect(name.contains("…"))
                #expect(name.hasSuffix(" / What was printed"))
            }
            #expect(try await Self.inside(h, nil) == ["\(former): 2", "Harbor: 0"])
        }
        // Without that one each has its own.
        let names = [one + "y", one + "z"].map { FolderName.of([$0]) }
        #expect(Set(names).count == 2)
        #expect(names.allSatisfy { $0.utf16.count <= 200 })
        #expect(FolderName.of([one + "Y"]) != names[0])
        let marks = Set([one + "Y", one + "y"].map { FolderName.of([$0]).lowercased() })
        #expect(marks.count == 1, "capitals make no other collection")
    }

    @Test func withinACollectionADeeperFolderHasItsWholeWay() async throws {
        let h = try Harness()
        let root = try Self.fill(
            h.dir, ["Work/a.gif", "Work/Harbor/b.gif", "Work/Harbor/Logos/Old/c.gif"])
        let into = try await h.core.store.createCollection(named: "Archive")
        let ready = try await Self.ready(h, root.appending(path: "Work"), into: into)
        #expect(ready.found.collections == 3)
        _ = try await Self.bring(h, root.appending(path: "Work"), into: into)
        #expect(
            try await Self.inside(h, "Archive") == [
                "Harbor: 1", "Harbor / Logos / Old: 1", "Work: 1",
            ])
    }

    @Test func whatIsNoPictureStaysOut() async throws {
        let h = try Harness()
        let root = try Self.fill(
            h.dir,
            [
                "In/a.gif", "In/.b.gif", "In/Work.library/images/K1.info/c.gif",
                "In/Tool.app/d.gif", "In/noending",
            ])
        let folder = root.appending(path: "In")
        try Data("{}".utf8).write(to: folder.appending(path: "Work.library/metadata.json"))
        try Data("words".utf8).write(to: folder.appending(path: "e.txt"))
        try Data("words".utf8).write(to: folder.appending(path: "words"))
        try Data("words".utf8).write(to: folder.appending(path: ".gone.gif.icloud"))
        try FileManager.default.createSymbolicLink(
            at: folder.appending(path: "link"), withDestinationURL: root)
        let shut = folder.appending(path: "shut")
        try FileManager.default.createDirectory(at: shut, withIntermediateDirectories: true)
        #expect(chmod(shut.path, 0) == 0)
        defer { chmod(shut.path, 0o700) }
        let move = try await Self.ready(h, folder)
        #expect(move.found.images == 2, "a file without an ending is known by its bytes")
        #expect(
            move.leftOut
                == API.MoveLeftOut(
                    other: 2, cloud: 1, cloudFolders: 0, links: 1, packages: 2, unreadable: 1))
    }

    @Test func anEagleLibraryIsNoFolderOfFolders() async throws {
        let h = try Harness()
        let root = try Self.fill(
            h.dir, ["Work.library/images/K1.info/a.gif", "Work.library/images/K2.info/b.gif"])
        let library = root.appending(path: "Work.library")
        // Its list of folders is not there, or is none. A name alone makes no library.
        #expect(GivenFile.isEagleLibrary(library.path))
        #expect(try await Self.ready(h, library).blocked == .libraryUnreadable)
        let named = try Self.fill(h.dir, ["Other.library/images/a.gif", "Other.library/b.gif"])
        let plain = try await Self.ready(h, named.appending(path: "Other.library"))
        #expect(plain.found.images == 2)
        #expect(plain.from == nil)

        let list = library.appending(path: "metadata.json")
        try FileManager.default.createDirectory(at: list, withIntermediateDirectories: true)
        #expect(GivenFile.isEagleLibrary(library.path))
        #expect(try await Self.ready(h, library).blocked == .libraryUnreadable)
        try FileManager.default.removeItem(at: list)
        try Data().write(to: list)
        let move = try await Self.ready(h, library)
        #expect(move.from == .eagle)
        #expect(move.blocked == .libraryUnreadable)
        #expect(move.found.images == 0)
        await #expect(throws: CoreError.self) {
            _ = try await h.core.moves.start(move.id, by: Self.caller(h))
        }

        // Its list is only in iCloud, as an older macOS leaves it.
        try FileManager.default.moveItem(
            at: list, to: library.appending(path: ".metadata.json.icloud"))
        #expect(GivenFile.isEagleLibrary(library.path))
        let other = root.appending(path: "Work")
        try FileManager.default.moveItem(at: library, to: other)
        #expect(!GivenFile.isEagleLibrary(other.path))
    }

    @Test func tooManyFilesAreRefusedAndNotListed() async throws {
        let dir = try TempDir()
        let root = try Self.fill(dir, Self.many(30))
        let walk = try #require(
            await FolderWalk.run(
                [root.path], into: .top, limits: .init(files: 20), isStopped: { false },
                told: { _ in }))
        #expect(walk.isTooMany)
        #expect(walk.files.count == 20)
    }

    // MARK: The person's folders

    /// Everything the disk says of what lies in a folder, but for when it was last read.
    static func facts(_ folder: URL) throws -> [String: String] {
        var facts: [String: String] = [:]
        for name in try FileManager.default.subpathsOfDirectory(atPath: folder.path) + ["."] {
            let path = folder.path + "/" + name
            var info = stat()
            guard lstat(path, &info) == 0 else { continue }
            let attributes = listxattr(path, nil, 0, XATTR_NOFOLLOW)
            facts[name] =
                "\(info.st_ino) \(info.st_mode) \(info.st_nlink) \(info.st_size) \(info.st_flags)"
                + " \(info.st_mtimespec.tv_sec).\(info.st_mtimespec.tv_nsec)"
                + " \(info.st_ctimespec.tv_sec).\(info.st_ctimespec.tv_nsec) \(attributes)"
        }
        return facts
    }

    /// Locked, read-only, hard-linked, and in a folder nobody may write to: all of it comes in, stays
    /// as it was, and what Squurl keeps of it can be removed again.
    @Test func whatIsLockedComesInAndNothingInTheFolderChanges() async throws {
        let h = try Harness()
        let app = try await h.session()
        let root = try Self.fill(
            h.dir, ["In/locked.gif", "In/readonly.gif", "In/shut/a.gif", "In/linked.gif"])
        let folder = root.appending(path: "In")
        let locked = folder.appending(path: "locked.gif").path
        let shut = folder.appending(path: "shut").path
        try #require(chflags(locked, UInt32(UF_IMMUTABLE)) == 0)
        try #require(chmod(folder.appending(path: "readonly.gif").path, 0o400) == 0)
        try #require(chmod(shut, 0o500) == 0)
        // Its other name lies outside, and was the last to be looked up.
        let other = h.dir.url.appending(path: "other name.dat").path
        try #require(link(folder.appending(path: "linked.gif").path, other) == 0)
        let held = open(other, O_RDONLY)
        defer {
            close(held)
            chflags(locked, 0)
            chmod(shut, 0o700)
        }
        let before = try Self.facts(folder)
        let move = try await Self.ready(h, folder)
        _ = try await h.core.moves.start(move.id, by: app.caller)
        let ended = try await Self.until(h.core.moves, move.id, [.ended])
        #expect(
            ended.progress == API.MoveProgress(total: 4, done: 4, added: 4, there: 0, failed: 0))
        let page = try await h.core.store.queryLayout()
        #expect(
            try await h.core.store.items(page.rows.map(\.id)).allSatisfy {
                $0.fileExtension == "gif"
            })
        let originals = h.core.store.package.originalsURL
        for name in try FileManager.default.subpathsOfDirectory(atPath: originals.path) {
            var info = stat()
            #expect(lstat(originals.path + "/" + name, &info) == 0)
            #expect(info.st_flags & UInt32(UF_IMMUTABLE) == 0, "\(name) could not be removed")
            #expect(!name.contains("partial"), "\(name) was left behind")
        }
        let undone = try await app.send(
            "history.undo", ["target": ["kind": "batch", "id": move.batchId.rawValue]])
        #expect(undone.ok)
        let after = try Self.facts(folder)
        #expect(after == before)
    }

    @Test func aSlashAtTheEndOfAPathChangesNothing() async throws {
        let h = try Harness()
        let root = try Self.fill(h.dir, ["In/a.gif", "In/sub/b.gif", "Secret/c.gif"])
        let link = root.appending(path: "Linked").path
        try FileManager.default.createSymbolicLink(
            atPath: link, withDestinationPath: root.path + "/Secret")
        let look = try await h.core.moves.look([root.path + "/In/", link + "/"], into: nil)
        #expect(look.names == ["In"])
        let move = try await Self.until(h.core.moves, look.id, [.ready])
        #expect(move.found.images == 2, "what a link leads to stays out")
        #expect(move.leftOut.links == 1)
        _ = try await h.core.moves.start(move.id, by: Self.caller(h))
        let ended = try await Self.until(h.core.moves, move.id, [.ended])
        #expect(ended.end == .done)
        #expect(ended.progress.added == 2)
        #expect(try await h.core.store.collections().map(\.name).sorted() == ["In", "sub"])
        for root in ["/", "//"] {
            let refused = try await h.session().send("moves.look", ["paths": [root]])
            #expect(refused.reason == "disk_root")
        }
    }

    @Test func aGivenFolderSwappedForALinkIsGone() async throws {
        let h = try Harness()
        let root = try Self.fill(h.dir, ["In/a.gif", "In/sub/b.gif"])
        try Self.fill(h.dir, ["Secret/a.gif", "Secret/sub/b.gif"], from: 100)
        let folder = root.appending(path: "In")
        let move = try await Self.ready(h, folder)
        try FileManager.default.moveItem(at: folder, to: root.appending(path: "Away"))
        try FileManager.default.createSymbolicLink(
            at: folder, withDestinationURL: root.appending(path: "Secret"))
        _ = try await h.core.moves.start(move.id, by: Self.caller(h))
        let ended = try await Self.until(h.core.moves, move.id, [.ended])
        #expect(ended.end == .folderGone)
        #expect(ended.progress.done == 0)
        #expect(try await h.core.store.counts().library == 0)
    }

    @Test func aFolderInsideSwappedForALinkIsNotFollowed() async throws {
        let h = try Harness()
        let root = try Self.fill(h.dir, ["In/a.gif", "In/sub/b.gif", "Secret/b.gif"])
        let folder = root.appending(path: "In")
        let move = try await Self.ready(h, folder)
        try FileManager.default.removeItem(at: folder.appending(path: "sub"))
        try FileManager.default.createSymbolicLink(
            at: folder.appending(path: "sub"), withDestinationURL: root.appending(path: "Secret"))
        _ = try await h.core.moves.start(move.id, by: Self.caller(h))
        let ended = try await Self.until(h.core.moves, move.id, [.ended])
        #expect(ended.progress.added == 1)
        #expect(ended.progress.failed == 1)
    }

    /// A file that is being written while it is read is no item: it would hold half of it, or other
    /// bytes than the library knows it by.
    @Test func aFileThatChangesWhileItIsReadStaysOut() async throws {
        let h = try Harness()
        let root = try Self.fill(h.dir, ["In/a.gif"])
        let folder = URL(
            fileURLWithPath: try #require(LibraryStore.realPath(root.path + "/In")),
            isDirectory: true)
        let store = h.core.store
        let note = MoveNote(
            id: "mov_1", batch: .generate(), client: store.appClientID, clientKind: "app",
            clientName: "Squurl", paths: [folder.path], into: nil, startedAt: 0, move: "")
        let file = folder.appending(path: "a.gif")
        let asked = Mutex(0)
        let part = try await store.bringIn(
            [MovedFile(url: file, date: nil, addedAt: Date(), places: [])], of: note,
            isStopped: {
                // Before the file, and then as its bytes are hashed.
                let times: Int = asked.withLock { times in
                    times += 1
                    return times
                }
                if times == 2 {
                    try? Self.picture(99).write(to: file)
                    let more = try? FileHandle(forWritingTo: file)
                    _ = try? more?.seekToEnd()
                    try? more?.write(contentsOf: Data("more".utf8))
                }
                return false
            }, noted: { _, _ in nil })
        #expect(part.outcomes == [.failed])
        #expect(try await store.counts().library == 0)
        let left = try FileManager.default.subpathsOfDirectory(
            atPath: store.package.originalsURL.path)
        #expect(left.allSatisfy { !$0.contains(".gif") && !$0.contains("partial") })
    }

    @Test func whatWasAddedJustBeforeIsNoneOfItsOwnWhenItGoesOn() async throws {
        var h = try Harness()
        let dir = h.dir
        let app = try await h.session()
        let root = try Self.fill(dir, Self.many(300))
        // The oldest, which comes last.
        try await app.send(
            "items.add", ["inputs": [["kind": "file", "path": root.path + "/Years/0/0.gif"]]])
        let move = try await Self.ready(h, root.appending(path: "Years"))
        let moves = h.core.moves
        let asked = Mutex(0)
        moves.freeBytes.withLock {
            $0 = { _ in
                let times: Int = asked.withLock { times in
                    times += 1
                    return times
                }
                if times == 3 {
                    Task { await moves.close() }
                    Thread.sleep(forTimeInterval: 0.2)
                }
                return 1_000_000_000_000
            }
        }
        _ = try await moves.start(move.id, by: app.caller)
        while try await h.core.store.counts().library < 101 {
            try await Task.sleep(for: .milliseconds(1))
        }
        await h.core.stop()
        try await h.core.store.close()

        h = try Harness(reopening: dir)
        _ = try await h.core.moves.start(move.id, by: app.caller)
        let ended = try await Self.until(h.core.moves, move.id, [.ended])
        #expect(
            ended.progress
                == API.MoveProgress(total: 300, done: 300, added: 299, there: 1, failed: 0))
    }

    // MARK: Coming in

    @Test func cutShortItGoesOnInTheSameBatchAndOneUndoTakesAllOfIt() async throws {
        var h = try Harness()
        let dir = h.dir
        // One of them twice: the second is filed, not kept.
        let root = try Self.fill(dir, Self.many(420) + ["Years/again.gif"])
        try Self.picture(1).write(to: root.appending(path: "Years/again.gif"))
        let folder = root.appending(path: "Years")
        let move = try await Self.ready(h, folder)
        let caller = try await Self.caller(h)
        _ = try await h.core.moves.start(move.id, by: caller)
        while try await h.core.store.counts().library == 0 {
            try await Task.sleep(for: .milliseconds(1))
        }
        await h.core.moves.close()
        let there = try await h.core.store.counts().library
        try #require(there < 420, "it was not cut short")
        await h.core.stop()
        try await h.core.store.close()

        h = try Harness(reopening: dir)
        let cut = try #require(try await h.core.moves.list().first)
        #expect(cut.id == move.id)
        #expect(cut.state == .cutShort)
        #expect(cut.progress.done == cut.progress.added + cut.progress.there)
        #expect(cut.progress.added == there, "the count is in the commit of the pictures")
        _ = try await h.core.moves.start(move.id, by: caller)
        let ended = try await Self.until(h.core.moves, move.id, [.ended])
        #expect(ended.end == .done)
        #expect(
            ended.progress
                == API.MoveProgress(total: 421, done: 421, added: 420, there: 1, failed: 0))
        let note = try #require(try await h.core.store.moveNotes().first)
        #expect(note.state == .cameIn)
        #expect(note.paths.isEmpty, "kept for the day it is taken back, without a path")
        #expect(!note.move.contains(dir.url.lastPathComponent))
        let named = try await h.core.moves.files(move.id, .there)
        #expect(named.files.count == 1)

        _ = try await h.core.store.undo(batch: move.batchId)
        #expect(try await h.core.store.counts().library == 0)
        #expect(try await h.core.store.collections().isEmpty)
        try await h.core.store.close()
    }

    @Test func newestFirstFollowsTheirOwnDates() async throws {
        let h = try Harness()
        let root = try Self.fill(h.dir, Self.many(150))
        let before = Date()
        let move = try await Self.ready(h, root.appending(path: "Years"))
        _ = try await h.core.moves.start(move.id, by: Self.caller(h))
        _ = try await Self.until(h.core.moves, move.id, [.ended])
        let page = try await h.core.store.queryLayout(limit: 200)
        let items = try await h.core.store.items(page.rows.map(\.id))
        #expect(items.count == 150)
        #expect(items.compactMap(\.capturedAt) == items.compactMap(\.capturedAt).sorted(by: >))
        #expect(
            items.allSatisfy { $0.addedAt <= Date() && $0.addedAt > before.addingTimeInterval(-1) })
    }

    @Test func aDiskThatFillsEndsItWithWhatIsIn() async throws {
        let h = try Harness()
        let root = try Self.fill(h.dir, Self.many(350))
        let asked = Mutex(0)
        h.core.moves.freeBytes.withLock {
            $0 = { _ in
                asked.withLock {
                    $0 += 1
                    return $0 <= 4 ? 1_000_000_000_000 : 1000
                }
            }
        }
        let move = try await Self.ready(h, root.appending(path: "Years"))
        _ = try await h.core.moves.start(move.id, by: Self.caller(h))
        let ended = try await Self.until(h.core.moves, move.id, [.ended])
        #expect(ended.end == .noRoom)
        #expect(ended.progress.done == 200)
        #expect(try await h.core.store.counts().library == 200)
        // The next is refused before anything is copied.
        let next = try await Self.ready(h, root.appending(path: "Years"))
        #expect(next.blocked == .noRoom)
        let refused = try await h.session().send("moves.start", ["id": next.id.rawValue])
        #expect(refused.reason == "no_room")
    }

    @Test func aFolderThatGoesAwayEndsItAndCountsNothingAsFailed() async throws {
        let h = try Harness()
        let root = try Self.fill(h.dir, Self.many(300))
        let folder = root.appending(path: "Years")
        let asked = Mutex(0)
        h.core.moves.freeBytes.withLock {
            $0 = { _ in
                // Asked as it is counted, as it starts, and before each group.
                let times: Int = asked.withLock { times in
                    times += 1
                    return times
                }
                if times == 4 {
                    try? FileManager.default.moveItem(at: folder, to: root.appending(path: "Away"))
                }
                return 1_000_000_000_000
            }
        }
        let move = try await Self.ready(h, folder)
        _ = try await h.core.moves.start(move.id, by: Self.caller(h))
        let ended = try await Self.until(h.core.moves, move.id, [.ended])
        #expect(ended.end == .folderGone)
        #expect(
            ended.progress
                == API.MoveProgress(total: 300, done: 100, added: 100, there: 0, failed: 0))
    }

    @Test func aFileSwappedForALinkIsNotFollowed() async throws {
        let h = try Harness()
        let root = try Self.fill(h.dir, ["In/a.gif", "In/b.gif", "Secret/s.gif"])
        let folder = root.appending(path: "In")
        let move = try await Self.ready(h, folder)
        try FileManager.default.removeItem(at: folder.appending(path: "a.gif"))
        try FileManager.default.createSymbolicLink(
            at: folder.appending(path: "a.gif"),
            withDestinationURL: root.appending(path: "Secret/s.gif"))
        try Data("words".utf8).write(to: folder.appending(path: "b.gif"))
        _ = try await h.core.moves.start(move.id, by: Self.caller(h))
        let ended = try await Self.until(h.core.moves, move.id, [.ended])
        #expect(
            ended.progress == API.MoveProgress(total: 2, done: 2, added: 0, there: 0, failed: 2))
        #expect(
            try await h.core.moves.files(move.id, .failed).files.map(\.name).sorted() == [
                "a.gif", "b.gif",
            ])
        #expect(try await h.core.store.counts().library == 0)
        #expect(try await h.core.store.collections().isEmpty, "a folder of nothing makes nothing")
    }

    @Test func aStopKeepsWholeGroupsAndASecondMoveWaitsItsTurn() async throws {
        let h = try Harness()
        let root = try Self.fill(h.dir, Self.many(900))
        let caller = try await Self.caller(h)
        let move = try await Self.ready(h, root.appending(path: "Years"))
        _ = try await h.core.moves.start(move.id, by: caller)
        let second = try await h.core.moves.look([root.path], into: nil)
        _ = try await Self.until(h.core.moves, second.id, [.ready])
        await #expect(throws: CoreError.self) {
            _ = try await h.core.moves.start(second.id, by: caller)
        }
        let stopped = try await h.core.moves.stop(move.id)
        #expect(stopped.state == .ended)
        #expect(stopped.end == .stopped)
        let there = try await h.core.store.counts().library
        #expect(stopped.progress.added == there)
        #expect(try await h.core.store.moveNotes().allSatisfy { $0.state == .cameIn })
    }

    /// What Squurl finds out about the pictures by itself is no edit of them.
    @Test func previewsAndWhatWasReadDoNotKeepAMoveFromBeingUndone() async throws {
        let h = try Harness()
        try await h.core.start()
        let root = try Self.fill(h.dir, Self.many(12))
        let move = try await Self.ready(h, root.appending(path: "Years"))
        _ = try await h.core.moves.start(move.id, by: Self.caller(h))
        _ = try await Self.until(h.core.moves, move.id, [.ended])
        let end = ContinuousClock.now + .seconds(120)
        while try await h.core.store.analysisPendingCount() > 0, ContinuousClock.now < end {
            try await Task.sleep(for: .milliseconds(20))
        }
        #expect(try await h.core.store.analysisPendingCount() == 0)
        _ = try await h.core.store.undo(batch: move.batchId)
        #expect(try await h.core.store.counts().library == 0)
        await h.core.stop()
    }

    @Test func aRefusedUndoNamesWhatWasChanged() async throws {
        let h = try Harness()
        let app = try await h.session()
        let root = try Self.fill(h.dir, Self.many(3))
        let move = try await Self.ready(h, root.appending(path: "Years"))
        _ = try await h.core.moves.start(move.id, by: app.caller)
        _ = try await Self.until(h.core.moves, move.id, [.ended])
        let id = try #require(try await h.core.store.queryLayout().rows.first?.id.rawValue)
        try await app.send("items.update", ["id": id, "title": "Teal chair"])
        let refused = try await app.send(
            "history.undo", ["target": ["kind": "batch", "id": move.batchId.rawValue]])
        #expect(refused.reason == "changed_since")
        #expect((refused.error["details"] as? [String: Any])?["itemId"] as? String == id)
        #expect(try await h.core.store.counts().library == 3)
    }

    @Test func thePreviewsOfTheFirstGroupComeFirst() {
        let id = ItemID.generate()
        func rank(_ step: IngestPipeline.Step, _ behind: Int?) -> Int {
            IngestPipeline.spec(step, id, payload: .init(behind: behind)).priority
        }
        #expect(rank(.small, 0) > rank(.probe, 0))
        #expect(rank(.probe, 0) > rank(.small, 1))
        #expect(
            rank(.small, 999) > rank(.large, 0),
            "every picture has its first before any its large one")
        #expect(
            rank(.pages, nil) > rank(.probe, 0), "what a person adds by hand goes before a move")
    }
}
