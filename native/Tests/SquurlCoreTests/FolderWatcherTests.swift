import CoreServices
import Foundation
import SquurlModels
import SquurlTestKit
import Synchronization
import Testing

@testable import SquurlCore

/// A clock the test moves, the Trash as a folder that records, and the arrivals told.
private final class World: Sendable {
    let clock = Mutex(Date(timeIntervalSince1970: 2_000_000_000))
    let trashed = Mutex<[String]>([])
    let arrivals = Mutex<[FolderWatcher.Arrival]>([])
    let downloads = Mutex<[String]>([])

    /// What the watcher logged.
    let lines = Mutex<[String]>([])

    func advance(_ seconds: TimeInterval) { clock.withLock { $0 += seconds } }
}

/// Asks a watcher to stop at its first arrival.
private final class StopAtFirst: Sendable {
    let watcher = Mutex<FolderWatcher?>(nil)
    let task = Mutex<Task<Void, Never>?>(nil)
    func now() {
        let watcher = watcher.withLock { $0 }
        task.withLock { task in
            if task == nil { task = Task.detached { await watcher?.stop() } }
        }
        // Until the stop has been asked for; it then waits for this pass.
        Thread.sleep(forTimeInterval: 0.2)
    }
}

private let client = InboxClient(id: .generate(), name: "Drop", kind: .phone, scopes: [.add])

private func watcher(_ h: Harness, _ w: World, trash: URL? = nil) -> FolderWatcher {
    var c = FolderWatcher.Configuration(
        stateFile: h.dir.url.appending(path: "watch-state.json"))
    c.watch = false
    c.now = { w.clock.withLock { $0 } }
    let bin = trash ?? h.dir.url.appending(path: "Trash")
    c.trash = { url in
        // One folder per file, so a name of 255 bytes fits as it is.
        let into = bin.appending(path: UUID().uuidString, directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: into, withIntermediateDirectories: true)
        try FileManager.default.moveItem(at: url, to: into.appending(path: url.lastPathComponent))
        w.trashed.withLock { $0.append(url.lastPathComponent) }
    }
    c.download = { url in w.downloads.withLock { $0.append(url.lastPathComponent) } }
    return FolderWatcher(
        core: h.core, configuration: c, arrived: { a in w.arrivals.withLock { $0.append(a) } },
        log: { line in w.lines.withLock { $0.append(line) } })
}

private func folder(_ h: Harness, _ name: String = "Drop") throws -> URL {
    let url = h.dir.url.appending(path: name, directoryHint: .isDirectory)
    try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
    // The temporary folder is reached through a link (/var is /private/var); the service hands
    // the watcher resolved paths.
    return url.resolvingSymlinksInPath()
}

private func spec(_ url: URL, id: String = "wf_01JD3R5V8Q2W6Y9Z0A1B2C3D4E", trash: Bool = false)
    -> FolderWatcher.Folder
{
    FolderWatcher.Folder(
        id: id, path: url.path(percentEncoded: false), trash: trash, client: client)
}

private func put(_ url: URL, _ name: String, _ data: Data) throws {
    try data.write(to: url.appending(path: name))
}

private func total(_ h: Harness) async throws -> Int {
    try await h.session().send("items.query", [:]).result["total"] as? Int ?? -1
}

/// Two passes two seconds apart: a file still for that long is read.
private func settle(_ watcher: FolderWatcher, _ w: World) async {
    await watcher.scan()
    w.advance(2)
    await watcher.scan()
}

@Suite struct FolderWatcherTests {
    /// Whoever ejects the library's disk waits until nothing more is brought in. A folder with
    /// thousands of files is left between two batches, and the rest comes in later, once.
    @Test func aStopWaitsForOneBatchAndNoMore() async throws {
        let h = try Harness()
        let w = World()
        let drop = try folder(h)
        let first = watcher(h, w)
        await first.watch([spec(drop)])
        let count = FolderWatcher.batch * 2 + 5
        for n in 0..<count {
            try put(drop, "\(n).txt", Data("https://example.com/\(n)".utf8))
        }
        let stop = StopAtFirst()
        var c = first.configuration
        c.now = { w.clock.withLock { $0 } }
        let second = FolderWatcher(
            core: h.core, configuration: c,
            arrived: { arrival in
                w.arrivals.withLock { $0.append(arrival) }
                stop.now()
            })
        stop.watcher.withLock { $0 = second }
        await second.watch([spec(drop)])
        await settle(second, w)
        await stop.task.withLock { $0 }?.value
        #expect(w.arrivals.withLock { $0.map(\.count) } == [FolderWatcher.batch])
        stop.watcher.withLock { $0 = nil }

        let third = watcher(h, w)
        await third.watch([spec(drop)])
        await settle(third, w)
        #expect(try await total(h) == count)
    }

    @Test func addsOnlyWhatAppearsAtTheTopLevelOnceItIsStill() async throws {
        let h = try Harness()
        let w = World()
        let drop = try folder(h)
        try put(drop, "before.png", Pictures.png(bands: [(0x112233, 1)]))
        let watcher = watcher(h, w)
        await watcher.watch([spec(drop)])
        try FileManager.default.createDirectory(
            at: drop.appending(path: "inner"), withIntermediateDirectories: true)
        try put(drop.appending(path: "inner"), "deep.png", Pictures.png(bands: [(0x445566, 1)]))
        try put(drop, "new.png", Pictures.png(bands: [(0x778899, 1)]))
        await watcher.scan()
        #expect(try await total(h) == 0, "read before it was still")
        w.advance(1)
        try put(drop, "new.png", Pictures.png(width: 700, bands: [(0x778899, 1)]))
        await watcher.scan()
        w.advance(1.5)
        await watcher.scan()
        #expect(try await total(h) == 0, "it grew a second and a half ago")
        w.advance(1)
        await watcher.scan()
        #expect(try await total(h) == 1)
        #expect(w.arrivals.withLock { $0.map(\.count) } == [1])
        await settle(watcher, w)
        #expect(try await total(h) == 1, "added once")
        #expect(w.trashed.withLock { $0 }.isEmpty, "leave")
    }

    @Test func whatArrivesGoesWhereNewSavesGoAndSaysSo() async throws {
        let h = try Harness()
        let w = World()
        let drop = try folder(h)
        let watcher = watcher(h, w)
        await watcher.watch([spec(drop)])
        let to = try await h.core.store.createCollection(
            named: "Trade Show", parent: nil, color: nil
        ).0
        _ = try await h.core.store.saveHere(to)
        try put(drop, "new.png", Pictures.png(bands: [(0x778899, 1)]))
        await settle(watcher, w)
        let arrival = try #require(w.arrivals.withLock { $0.first })
        #expect(arrival.collection == API.CollectionRef(id: to, name: "Trade Show"))
        #expect(try await h.core.store.items(arrival.itemIds).map(\.collectionIDs) == [[to]])
    }

    /// A file under a new name is no save of anybody's: what it holds stays where the person put it.
    /// On the phone each file is one.
    @Test(arguments: [false, true])
    func aFileWithANewNameIsFiledOnlyFromThePhone(isPhone: Bool) async throws {
        let h = try Harness()
        let w = World()
        let drop = try folder(h)
        let watcher = watcher(h, w)
        var place = spec(drop)
        place.isPhone = isPhone
        await watcher.watch([place])
        try put(drop, "shot.png", Pictures.png(bands: [(0x778899, 1)]))
        await settle(watcher, w)
        let shot = try #require(w.arrivals.withLock { $0.first?.itemIds.first })
        let store = h.core.store
        let posters = try await store.createCollection(named: "Posters", parent: nil, color: nil).0
        _ = try await store.addToCollection([shot], posters)
        let show = try await store.createCollection(named: "Trade Show", parent: nil, color: nil).0
        _ = try await store.saveHere(show)
        try FileManager.default.moveItem(
            at: drop.appending(path: "shot.png"), to: drop.appending(path: "hero.png"))
        await settle(watcher, w)
        let last = try #require(w.arrivals.withLock { $0.last })
        #expect(w.arrivals.withLock { $0.count } == 2)
        #expect(last.collection?.id == (isPhone ? show : nil))
        let places = try #require(try await store.items([shot]).first).collectionIDs
        #expect(Set(places) == (isPhone ? [posters, show] : [posters]))
    }

    @Test func whatAppearedWhileStoppedIsAddedAtTheNextStart() async throws {
        let h = try Harness()
        let w = World()
        let drop = try folder(h)
        let first = watcher(h, w)
        await first.watch([spec(drop)])
        await first.stop()
        try put(drop, "while-closed.png", Pictures.png(bands: [(0x123456, 1)]))
        let second = watcher(h, w)
        await second.watch([spec(drop)])
        await settle(second, w)
        #expect(try await total(h) == 1)
    }

    @Test func aDuplicateCountsAndIsTrashedAFailureIsNeither() async throws {
        let h = try Harness()
        let w = World()
        let drop = try folder(h)
        let picture = Pictures.png(bands: [(0xABCDEF, 1)])
        let watcher = watcher(h, w)
        await watcher.watch([spec(drop, trash: true)])
        try put(drop, "a.png", picture)
        try put(drop, "b.png", picture)
        // One the core cannot read fails.
        try put(drop, "broken.png", Pictures.png(bands: [(0x0F0F0F, 1)]))
        chmod(drop.appending(path: "broken.png").path, 0)
        await settle(watcher, w)
        #expect(try await total(h) == 1)
        #expect(w.arrivals.withLock { $0.map(\.count) } == [2])
        #expect(w.trashed.withLock { $0.sorted() } == ["a.png", "b.png"])
        #expect(FileManager.default.fileExists(atPath: drop.appending(path: "broken.png").path))
        // Not tried again at once.
        await settle(watcher, w)
        #expect(w.arrivals.withLock { $0.count } == 1)
        chmod(drop.appending(path: "broken.png").path, 0o644)
        try put(drop, "broken.png", Pictures.png(width: 300, bands: [(0x0F0F0F, 1)]))
        await settle(watcher, w)
        #expect(try await total(h) == 2)
        #expect(w.trashed.withLock { $0.count } == 3)
    }

    /// The iPhone's folder too, whose files go to the Mac's Trash once the library has them.
    @Test func aCollectionSavedAsAFileStaysWhereItIsAndIsNotAskedAboutAgain() async throws {
        let h = try Harness()
        let w = World()
        let drop = try folder(h)
        let watcher = watcher(h, w)
        await watcher.watch([spec(drop, trash: true)])
        try put(drop, "Smart ring.squurl", Data("anything".utf8))
        try put(drop, "Smart ring.zip", Pictures.collectionFile)
        try put(drop, "a.png", Pictures.png(bands: [(0xABCDEF, 1)]))
        await settle(watcher, w)
        #expect(try await total(h) == 1)
        #expect(w.arrivals.withLock { $0.map(\.count) } == [1])
        #expect(w.trashed.withLock { $0 } == ["a.png"])
        for name in ["Smart ring.squurl", "Smart ring.zip"] {
            #expect(FileManager.default.fileExists(atPath: drop.appending(path: name).path))
        }
        // No try is planned: it is refused for what it is.
        let state = try String(
            contentsOf: h.dir.url.appending(path: "watch-state.json"), encoding: .utf8)
        #expect(!state.contains("again"))
        await settle(watcher, w)
        #expect(try await total(h) == 1)
    }

    // MARK: Tried again

    /// What can pass by itself, and what stands in for it here. The file never changes.
    enum Trouble: CaseIterable {
        /// No permission to read the file, for a moment.
        case file
        /// The same for a file that holds an address.
        case link
        /// The library cannot write its copy (a full disk, a volume that went): its folder of this
        /// month takes no file.
        case library
    }

    /// Puts a file into `drop` that the library cannot take, and answers how that ends.
    private func trouble(_ kind: Trouble, _ h: Harness, _ drop: URL) async throws -> () -> Void {
        switch kind {
        case .file, .link:
            let name = kind == .file ? "a.png" : "a.txt"
            try put(
                drop, name,
                kind == .file
                    ? Pictures.png(bands: [(0x0F0F0F, 1)]) : Data("https://example.com/a".utf8))
            let path = drop.appending(path: name).path
            chmod(path, 0)
            return { chmod(path, 0o644) }
        case .library:
            let (_, original) = try await saved(h, Pictures.png(bands: [(0x777777, 1)]))
            let month = original.deletingLastPathComponent().path
            try put(drop, "a.png", Pictures.png(bands: [(0x0F0F0F, 1)]))
            chmod(month, 0o555)
            return { chmod(month, 0o755) }
        }
    }

    @Test(arguments: Trouble.allCases)
    func aFileThatFailedForWhatPassesIsTriedAgainAtACalmPace(_ kind: Trouble) async throws {
        let h = try Harness()
        let w = World()
        let drop = try folder(h)
        let watcher = watcher(h, w)
        await watcher.watch([spec(drop, trash: true)])
        let end = try await trouble(kind, h, drop)
        defer { end() }
        let before = try await total(h)
        await settle(watcher, w)
        #expect(try await total(h) == before)
        #expect(w.trashed.withLock { $0 }.isEmpty)
        end()
        await settle(watcher, w)
        #expect(try await total(h) == before, "not before a minute has passed")
        w.advance(60)
        await settle(watcher, w)
        #expect(try await total(h) == before + 1)
        #expect(w.arrivals.withLock { $0.map(\.count) } == [1])
        #expect(w.trashed.withLock { $0.count } == 1, "it goes once the library holds it")
    }

    /// Each time after as long as it has been failing by then, for a week. A change makes it new.
    @Test func aFileThatGoesOnFailingIsTriedLessAndLessAndThenLeftAlone() async throws {
        let h = try Harness()
        let w = World()
        let drop = try folder(h)
        let watcher = watcher(h, w)
        await watcher.watch([spec(drop)])
        let end = try await trouble(.file, h, drop)
        await settle(watcher, w)
        let tries = { w.lines.withLock { $0.count { $0.contains("could not be added") } } }
        #expect(tries() == 1)
        var perDay: [Int] = []
        for _ in 0..<9 {
            let from = tries()
            for _ in 0..<(24 * 30) {
                w.advance(118)
                await settle(watcher, w)
            }
            perDay.append(tries() - from)
        }
        #expect((8...14).contains(perDay[0]), "\(perDay)")
        #expect(perDay[1..<6].allSatisfy { (1...3).contains($0) }, "\(perDay)")
        #expect(perDay[8] == 0, "\(perDay)")
        end()
        w.advance(86_400)
        await settle(watcher, w)
        #expect(try await total(h) == 0)
        try put(drop, "a.png", Pictures.png(width: 300, bands: [(0x0F0F0F, 1)]))
        await settle(watcher, w)
        #expect(try await total(h) == 1)
    }

    /// Whoever starts Squurl again has often just mended what was wrong.
    @Test func aStartTriesWhatWaitsAtOnce() async throws {
        let h = try Harness()
        let w = World()
        let drop = try folder(h)
        let first = watcher(h, w)
        await first.watch([spec(drop)])
        let end = try await trouble(.file, h, drop)
        for _ in 0..<8 {
            await settle(first, w)
            w.advance(3600)
        }
        await settle(first, w)
        await first.stop()
        end()
        let second = watcher(h, w)
        await second.watch([spec(drop)])
        await settle(second, w)
        #expect(try await total(h) == 1)
    }

    /// The next pass comes by itself: what was wrong lies outside the folder, so nothing in it
    /// tells of the end.
    @Test func theNextTryComesUnasked() async throws {
        let h = try Harness()
        let w = World()
        let drop = try folder(h)
        var c = FolderWatcher.Configuration(
            stateFile: h.dir.url.appending(path: "watch-state.json"))
        c.rescanInterval = .milliseconds(100)
        c.still = 0.1
        let watcher = FolderWatcher(
            core: h.core, configuration: c, arrived: { _ in },
            log: { line in w.lines.withLock { $0.append(line) } })
        await watcher.watch([spec(drop)])
        watcher.start()
        let end = try await trouble(.library, h, drop)
        defer { end() }
        let limit = ContinuousClock.now + .seconds(60)
        while w.lines.withLock({ $0.isEmpty }), ContinuousClock.now < limit {
            try await Task.sleep(for: .milliseconds(20))
        }
        #expect(try await total(h) == 1, "the save that was there")
        end()
        while try await total(h) == 1, ContinuousClock.now < limit {
            try await Task.sleep(for: .milliseconds(20))
        }
        #expect(try await total(h) == 2)
        await h.core.stop()
    }

    /// A state file of an earlier Squurl says only that a file failed. It stays as it was left.
    @Test func whatAnEarlierSquurlGaveUpIsLeftAlone() async throws {
        let h = try Harness()
        let w = World()
        let drop = try folder(h)
        try put(drop, "a.png", Pictures.png(bands: [(0x0F0F0F, 1)]))
        let first = watcher(h, w)
        await first.watch([spec(drop)])
        await first.stop()
        let file = h.dir.url.appending(path: "watch-state.json")
        let before = try String(contentsOf: file, encoding: .utf8)
        let old = before.replacingOccurrences(of: #""inode""#, with: #""failed":true,"inode""#)
        #expect(old != before)
        try old.write(to: file, atomically: true, encoding: .utf8)
        let second = watcher(h, w)
        await second.watch([spec(drop)])
        w.advance(3600)
        await settle(second, w)
        #expect(try await total(h) == 0)
    }

    /// Saves `picture` from the app and answers its id and where its original lies.
    private func saved(_ h: Harness, _ picture: Data) async throws -> (id: String, original: URL) {
        let reply = try await h.session().send(
            "items.add",
            [
                "inputs": [
                    [
                        "kind": "data", "mime": "image/png",
                        "base64": picture.base64EncodedString(),
                    ]
                ]
            ])
        let outcome = (reply.result["outcomes"] as? [[String: Any]])?.first
        let id = try #require(outcome?["id"] as? String)
        return (
            id, try #require(try await h.core.store.originalFileURL(for: ItemID(unchecked: id)))
        )
    }

    private func there(_ folder: URL, _ name: String) -> Bool {
        FileManager.default.fileExists(atPath: folder.appending(path: name).path)
    }

    /// The match is in Squurl's own Trash, on its way out: the person's file is not sent after it.
    @Test func aFileWhoseMatchIsInSquurlsTrashStaysInTheFolder() async throws {
        let h = try Harness()
        let w = World()
        let drop = try folder(h)
        let picture = Pictures.png(bands: [(0xABCDEF, 1)])
        let (id, _) = try await saved(h, picture)
        #expect(try await h.session().send("items.trash", ["ids": [id]]).ok)
        let watcher = watcher(h, w)
        await watcher.watch([spec(drop, trash: true)])
        try put(drop, "a.png", picture)
        await settle(watcher, w)
        await settle(watcher, w)
        #expect(w.trashed.withLock { $0 }.isEmpty)
        #expect(there(drop, "a.png"))
    }

    /// The match lost its original and it could not be put back: the file in the folder may be
    /// the only copy there is.
    @Test func aFileWhoseMatchCouldNotGetItsOriginalBackStaysInTheFolder() async throws {
        let h = try Harness()
        let w = World()
        let drop = try folder(h)
        let picture = Pictures.png(bands: [(0xABCDEF, 1)])
        let (_, original) = try await saved(h, picture)
        let month = original.deletingLastPathComponent()
        try FileManager.default.removeItem(at: original)
        #expect(chmod(month.path, 0o555) == 0)
        defer { chmod(month.path, 0o755) }
        let watcher = watcher(h, w)
        await watcher.watch([spec(drop, trash: true)])
        try put(drop, "a.png", picture)
        await settle(watcher, w)
        #expect(w.trashed.withLock { $0 }.isEmpty)
        #expect(there(drop, "a.png"))
        #expect(w.arrivals.withLock { $0 }.isEmpty, "nothing was saved")
    }

    /// The match's original was edited outside Squurl: the file in the folder is saved again,
    /// and goes only because the library then holds it.
    @Test func aFileWhoseMatchWasEditedIsSavedAgainBeforeItGoes() async throws {
        let h = try Harness()
        let w = World()
        let drop = try folder(h)
        let picture = Pictures.png(bands: [(0xABCDEF, 1)])
        let (id, original) = try await saved(h, picture)
        try Pictures.png(bands: [(0x123456, 1)]).write(to: original)
        let watcher = watcher(h, w)
        await watcher.watch([spec(drop, trash: true)])
        try put(drop, "a.png", picture)
        await settle(watcher, w)
        #expect(try await total(h) == 2)
        #expect(w.trashed.withLock { $0 } == ["a.png"])
        let new = try #require(w.arrivals.withLock { $0.first?.itemIds.first })
        #expect(new.rawValue != id)
        let copy = try #require(try await h.core.store.originalFileURL(for: new))
        #expect(try Data(contentsOf: copy) == picture)
    }

    /// A link has no original: what it holds is its address, which the item keeps. In Squurl's
    /// Trash it does not stand for the file either.
    @Test func aLinkFileGoesOnlyWhenItsAddressIsInTheLibrary() async throws {
        let h = try Harness()
        let w = World()
        let drop = try folder(h)
        let watcher = watcher(h, w)
        await watcher.watch([spec(drop, trash: true)])
        try put(drop, "new.txt", Data("https://example.com/new".utf8))
        await settle(watcher, w)
        #expect(w.trashed.withLock { $0 } == ["new.txt"])
        try put(drop, "again.txt", Data("https://example.com/new".utf8))
        await settle(watcher, w)
        #expect(w.trashed.withLock { $0 } == ["new.txt", "again.txt"])
        let id = try #require(w.arrivals.withLock { $0.first?.itemIds.first })
        #expect(try await h.session().send("items.trash", ["ids": [id.rawValue]]).ok)
        try put(drop, "third.txt", Data("https://example.com/new".utf8))
        await settle(watcher, w)
        #expect(w.trashed.withLock { $0.count } == 2)
        #expect(there(drop, "third.txt"))
    }

    /// One address the core refuses refuses the whole request it is sent in. Only that file is
    /// marked; the pictures beside it are added.
    @Test func oneRefusedFileDoesNotFailTheOthersInItsBatch() async throws {
        let h = try Harness()
        let w = World()
        let drop = try folder(h)
        let watcher = watcher(h, w)
        await watcher.watch([spec(drop, trash: true)])
        for i in 0..<7 {
            try put(drop, "p\(i).png", Pictures.png(bands: [(UInt32(0x101010 * (i + 1)), 1)]))
        }
        try put(drop, "bad.txt", Data("https://example.com:99999/".utf8))
        await settle(watcher, w)
        #expect(try await total(h) == 7)
        #expect(w.trashed.withLock { $0.sorted() } == (0..<7).map { "p\($0).png" })
        #expect(w.arrivals.withLock { $0.map(\.count) } == [7], "told as one arrival")
        #expect(there(drop, "bad.txt"))
        // The refused one is not tried again until it changes.
        try put(drop, "bad.txt", Data("https://example.com/good".utf8))
        await settle(watcher, w)
        #expect(try await total(h) == 8)
    }

    /// Every file refused, and for no fault of theirs: none is marked, not even one alone (what
    /// the iPhone sends), so they are added once the library takes them, without being touched.
    @Test(arguments: [1, 5])
    func aBatchTheLibraryWillNotTakeIsTriedAgain(files: Int) async throws {
        let h = try Harness()
        let w = World()
        let drop = try folder(h)
        let watcher = watcher(h, w)
        var shut = spec(drop, trash: true)
        shut.client.scopes = [.read]
        await watcher.watch([shut])
        for i in 0..<files {
            try put(drop, "p\(i).png", Pictures.png(bands: [(UInt32(0x101010 * (i + 1)), 1)]))
        }
        await settle(watcher, w)
        #expect(try await total(h) == 0)
        #expect((0..<files).allSatisfy { there(drop, "p\($0).png") })
        await watcher.watch([spec(drop, trash: true)])
        await settle(watcher, w)
        #expect(try await total(h) == files)
        #expect(w.trashed.withLock { $0.count } == files)
    }

    @Test func oneAddressBecomesALinkAndOtherTextIsSkipped() async throws {
        let h = try Harness()
        let w = World()
        let drop = try folder(h)
        let watcher = watcher(h, w)
        await watcher.watch([spec(drop)])
        let webloc = try PropertyListSerialization.data(
            fromPropertyList: ["URL": "https://example.com/webloc"], format: .xml, options: 0)
        try put(drop, "a.webloc", webloc)
        try put(drop, "b.url", Data("[InternetShortcut]\r\nURL=https://example.com/url\r\n".utf8))
        try put(drop, "c.txt", Data("  https://example.com/text \n".utf8))
        try put(drop, "two.txt", Data("https://example.com/1 https://example.com/2".utf8))
        try put(drop, "words.txt", Data("see https://example.com/3".utf8))
        try put(drop, "ftp.txt", Data("ftp://example.com/".utf8))
        try put(drop, "notes.md", Data("https://example.com/4".utf8))
        try put(drop, "half.png.download", Pictures.png())
        try put(drop, ".hidden.png", Pictures.png())
        await settle(watcher, w)
        let items = try await h.session().send("items.query", [:])
        #expect(items.result["total"] as? Int == 3)
        #expect(w.arrivals.withLock { $0.map(\.count) } == [3])
    }

    @Test func aRemovedFolderRestoredAddsWhatAppearedMeanwhile() async throws {
        let h = try Harness()
        let w = World()
        let drop = try folder(h)
        let watcher = watcher(h, w)
        await watcher.watch([spec(drop)])
        try put(drop, "old.png", Pictures.png(bands: [(0x101010, 1)]))
        await settle(watcher, w)
        await watcher.watch([])
        try put(drop, "meanwhile.png", Pictures.png(bands: [(0x202020, 1)]))
        await settle(watcher, w)
        #expect(try await total(h) == 1, "not watched while removed")
        await watcher.watch([spec(drop)])
        await settle(watcher, w)
        #expect(try await total(h) == 2)
        // A new place starts again: what is already there is not added.
        let other = try folder(h, "Other")
        try put(other, "there.png", Pictures.png(bands: [(0x303030, 1)]))
        await watcher.watch([spec(other)])
        await settle(watcher, w)
        #expect(try await total(h) == 2)
    }

    @Test func aPlaceholderIsAskedToDownload() async throws {
        let h = try Harness()
        let w = World()
        let drop = try folder(h)
        try put(drop, ".there-before.heic.icloud", Data())
        let watcher = watcher(h, w)
        await watcher.watch([spec(drop)])
        try put(drop, ".IMG_0001.heic.icloud", Data())
        await settle(watcher, w)
        #expect(w.downloads.withLock { $0 } == ["IMG_0001.heic", "IMG_0001.heic"])
    }

    /// The watcher as the app runs it: a pass follows what happens in the folder, a file written in
    /// place included. While nothing happens there is none, unless the folder is gone, which only
    /// looking can tell the end of.
    @Test func aPassComesOnlyWhenSomethingHappensOrTheFolderIsGone() async throws {
        let h = try Harness()
        let drop = try folder(h)
        let passes = Doings()
        var c = FolderWatcher.Configuration(
            stateFile: h.dir.url.appending(path: "watch-state.json"))
        c.rescanInterval = .milliseconds(100)
        c.still = 0.3
        // Asked once for each folder a pass can read.
        c.now = {
            passes.note()
            return Date()
        }
        let watcher = FolderWatcher(core: h.core, configuration: c, arrived: { _ in })
        await watcher.watch([spec(drop)])
        watcher.start()
        func waitForTotal(_ wanted: Int) async throws {
            let end = ContinuousClock.now + .seconds(60)
            while try await total(h) != wanted, ContinuousClock.now < end {
                try await Task.sleep(for: .milliseconds(50))
            }
            #expect(try await total(h) == wanted)
        }
        try put(drop, "new.png", Pictures.png(bands: [(0x336699, 1)]))
        try await waitForTotal(1)
        #expect(try await passes.cease(for: .seconds(1)))

        // In place: the same file, its name untouched.
        let file = try FileHandle(forWritingTo: drop.appending(path: "new.png"))
        try file.truncate(atOffset: 0)
        try file.write(contentsOf: Pictures.png(width: 90, bands: [(0x996633, 1)]))
        try file.close()
        try await waitForTotal(2)
        #expect(try await passes.cease(for: .seconds(1)))

        let aside = h.dir.url.appending(path: "Aside")
        try FileManager.default.moveItem(at: drop, to: aside)
        try await Task.sleep(for: .milliseconds(500))
        try FileManager.default.moveItem(at: aside, to: drop)
        try put(drop, "back.png", Pictures.png(width: 80, bands: [(0x339966, 1)]))
        try await waitForTotal(3)
        #expect(try await passes.cease(for: .seconds(1)))
        await h.core.stop()
    }

    @Test func whatHappensInAFolderInsideIsNoneOfItsBusiness() {
        func concerns(_ path: String, _ flag: Int = kFSEventStreamEventFlagItemCreated) -> Bool {
            FolderWatcher.concerns(
                FolderEvents.Change(path: path, flags: FSEventStreamEventFlags(flag)), "/a/Drop")
        }
        #expect(concerns("/a/Drop/new.png") && concerns("/a/Drop") && concerns("/a/Drop/inner"))
        #expect(!concerns("/a/Drop/inner/deep.png"))
        #expect(concerns("/private/a/Drop/new.png"))
        #expect(concerns("/a/Drop/inner", kFSEventStreamEventFlagMustScanSubDirs))
        #expect(concerns("/a", kFSEventStreamEventFlagRootChanged))
    }

    /// Sixty times an hour for days, the file would be written with what it holds already.
    @Test func theStateFileIsWrittenOnlyWhenItWouldChange() async throws {
        let h = try Harness()
        let w = World()
        let drop = try folder(h)
        let watcher = watcher(h, w)
        let file = h.dir.url.appending(path: "watch-state.json")
        await watcher.watch([])
        await watcher.scan()
        #expect(!FileManager.default.fileExists(atPath: file.path), "no folder, nothing to keep")
        // Each write is a new file renamed into place.
        func written() throws -> UInt64 {
            var info = Darwin.stat()
            try #require(lstat(file.path, &info) == 0)
            return info.st_ino
        }
        await watcher.watch([spec(drop)])
        let first = try written()
        await settle(watcher, w)
        #expect(try written() == first)
        try put(drop, "new.png", Pictures.png(bands: [(0x336699, 1)]))
        await settle(watcher, w)
        #expect(try written() != first)
        #expect(try String(contentsOf: file, encoding: .utf8).contains("new.png"))
    }

    @Test func aNewerStateFileIsLeftUntouchedAndNothingIsWatched() async throws {
        let h = try Harness()
        let w = World()
        let drop = try folder(h)
        let file = h.dir.url.appending(path: "watch-state.json")
        let newer = Data(#"{"v":2,"folders":{"later":true}}"#.utf8)
        try newer.write(to: file)
        let watcher = watcher(h, w)
        await watcher.watch([spec(drop)])
        try put(drop, "a.png", Pictures.png())
        await settle(watcher, w)
        #expect(try await total(h) == 0)
        #expect(try Data(contentsOf: file) == newer)
    }

    @Test func theStateFileHasAVersion() async throws {
        let h = try Harness()
        let w = World()
        let drop = try folder(h)
        try put(drop, "seen.png", Pictures.png())
        await watcher(h, w).watch([spec(drop)])
        let data = try Data(contentsOf: h.dir.url.appending(path: "watch-state.json"))
        let object = try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
        #expect(object["v"] as? Int == 1)
        let folders = try #require(object["folders"] as? [String: [String: Any]])
        #expect((folders.values.first?["files"] as? [String: Any])?.keys.first == "seen.png")
    }

    @Test func aFolderThatCouldNotBeReadAddsNothingThatWasThere() async throws {
        let h = try Harness()
        let w = World()
        let drop = try folder(h)
        try put(drop, "before.png", Pictures.png(bands: [(0x111111, 1)]))
        chmod(drop.path, 0)
        let watcher = watcher(h, w)
        await watcher.watch([spec(drop, trash: true)])
        await settle(watcher, w)
        chmod(drop.path, 0o755)
        await settle(watcher, w)
        #expect(try await total(h) == 0, "it was there before the folder could be read")
        // Unreadable again later: what it had seen is kept.
        chmod(drop.path, 0)
        await settle(watcher, w)
        chmod(drop.path, 0o755)
        await settle(watcher, w)
        #expect(try await total(h) == 0)
        #expect(w.trashed.withLock { $0 }.isEmpty)
        try put(drop, "after.png", Pictures.png(bands: [(0x222222, 1)]))
        await settle(watcher, w)
        #expect(try await total(h) == 1)
    }

    @Test func hostileNamesAndContentsReadNothingOutsideAndTrashOnlyWhatWasAdded() async throws {
        let h = try Harness()
        let w = World()
        let drop = try folder(h)
        let outside = try folder(h, "Outside")
        try put(outside, "secret.png", Pictures.png(bands: [(0x010101, 1)]))
        try put(outside, "target.png", Pictures.png(bands: [(0x020202, 1)]))
        let watcher = watcher(h, w)
        await watcher.watch([spec(drop, trash: true)])
        let fm = FileManager.default
        try fm.createSymbolicLink(
            at: drop.appending(path: "link.png"),
            withDestinationURL: outside.appending(path: "secret.png"))
        try fm.createSymbolicLink(
            at: drop.appending(path: "folder.png"), withDestinationURL: outside)
        try fm.linkItem(
            at: outside.appending(path: "target.png"), to: drop.appending(path: "hard.png"))
        #expect(mkfifo(drop.appending(path: "pipe.png").path, 0o600) == 0)
        let pictures = [
            "bell\u{07}line\nname.png", "\u{202E}gnp.exe.png", "zero\u{200B}width.png",
            "\u{0430}pple.png", String(repeating: "x", count: 251) + ".png",
        ]
        for (i, name) in pictures.enumerated() {
            try put(drop, name, Pictures.png(bands: [(UInt32(0x303030 + i * 0x101), 1)]))
        }
        let webloc = try PropertyListSerialization.data(
            fromPropertyList: ["URL": "javascript:alert(1)"], format: .xml, options: 0)
        try put(drop, "script.webloc", webloc)
        try put(drop, "garbage.webloc", Data([0xFF, 0x00, 0x13]))
        try put(drop, "local.url", Data("[InternetShortcut]\nURL=file:///etc/hosts\n".utf8))
        try put(
            drop, "huge.txt",
            Data(("https://example.com/" + String(repeating: "a", count: 5000)).utf8))
        try put(drop, "latin1.txt", Data([0x68, 0x74, 0x74, 0x70, 0x3A, 0x2F, 0x2F, 0xE9]))
        try put(drop, "spaced.txt", Data("https://exa mple.com/".utf8))
        await settle(watcher, w)
        await settle(watcher, w)
        let added = try await total(h)
        let trashed = Set(w.trashed.withLock { $0 })
        #expect(trashed.isSubset(of: Set(pictures + ["hard.png"])), "\(trashed)")
        #expect(added == trashed.count, "each trashed file was added, nothing else: \(trashed)")
        #expect(w.arrivals.withLock { $0.map(\.count).reduce(0, +) } == added)
        for kept in [
            "link.png", "folder.png", "pipe.png", "script.webloc", "local.url", "huge.txt",
        ] {
            #expect(fm.fileExists(atPath: drop.appending(path: kept).path), "\(kept)")
        }
        #expect(fm.fileExists(atPath: outside.appending(path: "secret.png").path))
        #expect(fm.fileExists(atPath: outside.appending(path: "target.png").path))
        #expect(
            trashed.contains(String(repeating: "x", count: 251) + ".png"), "a name of 255 bytes")
    }
}
