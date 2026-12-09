import Foundation
import SquurlModels
import Synchronization
import Testing

@testable import SquurlCore

/// A clock the test moves, the Trash as a folder that records, and the arrivals told.
private final class World: Sendable {
    let clock = Mutex(Date(timeIntervalSince1970: 2_000_000_000))
    let trashed = Mutex<[String]>([])
    let arrivals = Mutex<[FolderWatcher.Arrival]>([])
    let downloads = Mutex<[String]>([])

    func advance(_ seconds: TimeInterval) { clock.withLock { $0 += seconds } }
}

private let client = InboxClient(id: .generate(), name: "Drop", kind: .phone, scopes: [.add])

private func watcher(_ h: Harness, _ w: World, trash: URL? = nil) -> FolderWatcher {
    var c = FolderWatcher.Configuration(
        stateFile: h.dir.url.appending(path: "watch-state.json"))
    c.watch = false
    c.rescanInterval = .seconds(3600)
    c.now = { w.clock.withLock { $0 } }
    let bin = trash ?? h.dir.url.appending(path: "Trash")
    c.trash = { url in
        try? FileManager.default.createDirectory(at: bin, withIntermediateDirectories: true)
        try FileManager.default.moveItem(
            at: url, to: bin.appending(path: UUID().uuidString + url.lastPathComponent))
        w.trashed.withLock { $0.append(url.lastPathComponent) }
    }
    c.download = { url in w.downloads.withLock { $0.append(url.lastPathComponent) } }
    return FolderWatcher(
        core: h.core, configuration: c, arrived: { a in w.arrivals.withLock { $0.append(a) } })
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
        // Not tried again until it changes.
        await settle(watcher, w)
        #expect(w.arrivals.withLock { $0.count } == 1)
        chmod(drop.appending(path: "broken.png").path, 0o644)
        try put(drop, "broken.png", Pictures.png(width: 300, bands: [(0x0F0F0F, 1)]))
        await settle(watcher, w)
        #expect(try await total(h) == 2)
        #expect(w.trashed.withLock { $0.count } == 3)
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
        let watcher = watcher(h, w)
        await watcher.watch([spec(drop)])
        try put(drop, ".IMG_0001.heic.icloud", Data())
        await settle(watcher, w)
        #expect(w.downloads.withLock { $0 } == ["IMG_0001.heic", "IMG_0001.heic"])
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
}
