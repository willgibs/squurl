import Foundation
import SquurlModels
import Synchronization
import Testing

@testable import SquurlIPC

/// Records the places the service tells its watcher.
private final class Told: FolderWatching {
    let places = Mutex<[[WatchedPlace]]>([])
    func watch(_ places: [WatchedPlace]) async { self.places.withLock { $0.append(places) } }
    var last: [WatchedPlace] { places.withLock { $0.last ?? [] } }
}

/// Records the places told, the first telling slowly.
private final class SlowFirst: FolderWatching {
    let places = Mutex<[[WatchedPlace]]>([])
    let calls = Mutex(0)
    func watch(_ places: [WatchedPlace]) async {
        if calls.withLock({
            $0 += 1
            return $0
        }) == 2 {
            try? await Task.sleep(for: .milliseconds(300))
        }
        self.places.withLock { $0.append(places) }
    }
    var last: [WatchedPlace] { places.withLock { $0.last ?? [] } }
}

/// A service whose home and library are temporary folders.
private func fixture() throws -> (Fixture, URL) {
    let f = Fixture()
    let home = f.root.appending(path: "home", directoryHint: .isDirectory)
    let library = home.appending(path: "Pictures/Squurl/Main.squurllibrary")
    try FileManager.default.createDirectory(
        at: library.appending(path: "originals"), withIntermediateDirectories: true)
    f.home = home
    f.library = library
    f.relaunch()
    return (f, home)
}

private func make(_ url: URL, _ path: String) throws -> String {
    let made = url.appending(path: path, directoryHint: .isDirectory)
    try FileManager.default.createDirectory(at: made, withIntermediateDirectories: true)
    return made.path(percentEncoded: false)
}

@Suite struct WatchedFolderTests {
    @Test func everyRefusalAgainstRealFolders() async throws {
        let (f, home) = try fixture()
        let file = home.appending(path: "note.txt")
        try Data("x".utf8).write(to: file)
        let phone = try make(home, WatchedFolders.phoneFolder)
        let one = try make(home, "Watch/01")
        try FileManager.default.createSymbolicLink(
            atPath: home.appending(path: "link").path, withDestinationPath: one)
        let refusals: [(String, String, String)] = [
            (file.path, "INVALID", "not_a_folder"),
            (home.appending(path: "Nowhere").path, "INVALID", "not_a_folder"),
            ("/", "INVALID", "disk_root"),
            (home.path + "/", "INVALID", "home_folder"),
            (f.library!.path, "INVALID", "inside_library"),
            (f.library!.appending(path: "originals").path, "INVALID", "inside_library"),
            (phone, "INVALID", "phone_folder"),
        ]
        for (path, code, reason) in refusals {
            let r = await f.call("inbox.addFolder", ["path": path])
            #expect(r.code == code && r.reason == reason, "\(path): \(r.json)")
        }
        #expect(await f.call("inbox.addFolder", ["path": one]).ok)
        let again = await f.call("inbox.addFolder", ["path": home.appending(path: "link").path])
        #expect(again.reason == "already_watched", "links are resolved")
        for i in 2...16 {
            let r = await f.call("inbox.addFolder", ["path": try make(home, "Watch/\(i)")])
            #expect(r.ok, "\(r.json)")
        }
        let full = await f.call("inbox.addFolder", ["path": try make(home, "Watch/17")])
        #expect(full.code == "INVALID" && full.reason == "too_many_folders")
        #expect(full.error?["message"] as? String == "Squurl can watch at most 16 folders.")
    }

    @Test func missingDeniedAndANewPlace() async throws {
        let (f, home) = try fixture()
        let told = Told()
        await f.service.setFolderWatcher(told)
        let path = try make(home, "Drop")
        let added = await f.call("inbox.addFolder", ["path": path, "after": "trash"])
        let folder = try #require(added.result?["folder"] as? [String: Any])
        let id = try #require(folder["id"] as? String)
        #expect(told.last.map(\.trash) == [true])
        try FileManager.default.moveItem(atPath: path, toPath: home.appending(path: "Moved").path)
        var list = await f.call("inbox.folders")
        #expect(
            (list.result?["folders"] as? [[String: Any]])?.first?["state"] as? String == "missing")
        let moved = await f.call(
            "inbox.updateFolder", ["id": id, "path": home.appending(path: "Moved").path])
        let now = try #require(moved.result?["folder"] as? [String: Any], "\(moved.json)")
        #expect(now["state"] as? String == "watching" && now["name"] as? String == "Moved")
        #expect(now["displayPath"] as? String == "~/Moved" && now["after"] as? String == "trash")
        #expect(told.last.first?.clientName == "Moved")
        chmod(home.appending(path: "Moved").path, 0)
        defer { chmod(home.appending(path: "Moved").path, 0o755) }
        list = await f.call("inbox.folders")
        #expect(
            (list.result?["folders"] as? [[String: Any]])?.first?["state"] as? String == "denied")
    }

    @Test func theScreenshotPlace() async throws {
        let (f, home) = try fixture()
        _ = try make(home, "Desktop")
        let shots = try make(home, "Shots")
        #expect(await f.call("inbox.addFolder", ["path": shots]).ok)
        #expect(await f.call("inbox.addFolder", ["path": home.appending(path: "Desktop").path]).ok)
        func flags() async -> [Bool] {
            let list = await f.call("inbox.folders")
            return (list.result?["folders"] as? [[String: Any]] ?? []).map {
                $0["screenshots"] as? Bool ?? false
            }
        }
        #expect(await flags() == [false, true], "the Desktop when nothing is set")
        f.screenshots = "~/Shots/"
        f.relaunch()
        #expect(await flags() == [true, false])
    }

    @Test func thePhoneNeedsICloudDriveAndItsShortcutsFolder() async throws {
        let (f, home) = try fixture()
        var r = await f.call("inbox.folders")
        #expect(r.result?["iCloudDrive"] as? String == "off")
        r = await f.call("inbox.addFolder", ["kind": "phone"])
        #expect(r.reason == "icloud_drive_off")
        _ = try make(home, "Library/Mobile Documents/com~apple~CloudDocs")
        r = await f.call("inbox.addFolder", ["kind": "phone"])
        #expect(r.reason == "icloud_drive_off", "the Shortcuts folder is not there")
        let shortcuts = try make(
            home, "Library/Mobile Documents/iCloud~is~workflow~my~workflows/Documents")
        r = await f.call("inbox.addFolder", ["kind": "phone"])
        let phone = try #require(r.result?["folder"] as? [String: Any], "\(r.json)")
        #expect(phone["kind"] as? String == "phone" && phone["after"] as? String == "trash")
        #expect(phone["displayPath"] as? String == "iCloud Drive/Shortcuts/Squurl")
        #expect(FileManager.default.fileExists(atPath: shortcuts + "/Squurl"))
        try FileManager.default.removeItem(atPath: shortcuts)
        r = await f.call("inbox.folders")
        #expect(r.result?["iCloudDrive"] as? String == "off")
        #expect((r.result?["folders"] as? [[String: Any]])?.first?["state"] as? String == "missing")
    }

    @Test func restoreBringsBackTheSameFolderAndArrivalsCount() async throws {
        let (f, home) = try fixture()
        let told = Told()
        await f.service.setFolderWatcher(told)
        let added = await f.call("inbox.addFolder", ["path": try make(home, "Drop")])
        let folder = try #require(added.result?["folder"] as? [String: Any])
        let id = try #require(folder["id"] as? String)
        let wf = API.WatchedFolderID(unchecked: id)
        f.service.folderArrived(wf, count: 2, itemIds: [.generate(), .generate()], at: f.clock.now)
        guard case .inboxArrived(let event)? = f.recorder.pairing.last else {
            Issue.record("no inbox.arrived")
            return
        }
        #expect(event.count == 2 && event.name == "Drop" && event.kind == .folder)
        #expect(await f.call("inbox.removeFolder", ["id": id]).ok)
        #expect(told.last.isEmpty)
        let back = await f.call("inbox.restoreFolder", ["id": id])
        let restored = try #require(back.result?["folder"] as? [String: Any])
        #expect(
            restored["added"] as? Int == 2
                && restored["clientId"] as? String == folder["clientId"] as? String)
        #expect(told.last.map(\.id.rawValue) == [id])
        // Kept across a launch.
        f.relaunch()
        let list = await f.call("inbox.folders")
        #expect((list.result?["folders"] as? [[String: Any]])?.first?["added"] as? Int == 2)
        #expect(await f.call("inbox.restoreFolder", ["id": id]).code == "NOT_FOUND")
    }

    @Test func aNewerListIsLeftByteForByteAndEveryChangeIsRefused() async throws {
        let (f, home) = try fixture()
        _ = try make(home, "Library/Mobile Documents/com~apple~CloudDocs")
        _ = try make(home, "Library/Mobile Documents/iCloud~is~workflow~my~workflows/Documents")
        try FileManager.default.createDirectory(at: f.folder, withIntermediateDirectories: true)
        let file = f.folder.appending(path: "watched-folders.json")
        let newer = Data(#"{"v":2,"folders":[{"from":"later"}]}"#.utf8)
        try newer.write(to: file)
        chmod(file.path, 0o600)
        f.relaunch()
        let list = await f.call("inbox.folders")
        #expect((list.result?["folders"] as? [Any])?.isEmpty == true)
        let drop = try make(home, "Drop")
        for params: [String: Any] in [["path": drop], ["kind": "phone"]] {
            let r = await f.call("inbox.addFolder", params)
            #expect(r.code == "CONFLICT" && r.reason == "newer_settings", "\(r.json)")
        }
        #expect(try Data(contentsOf: file) == newer)
    }

    @Test func anUnreadableListIsMovedAsideBeforeTheNextWrite() async throws {
        let (f, home) = try fixture()
        try FileManager.default.createDirectory(at: f.folder, withIntermediateDirectories: true)
        let file = f.folder.appending(path: "watched-folders.json")
        let broken = Data("{not json".utf8)
        try broken.write(to: file)
        chmod(file.path, 0o600)
        f.relaunch()
        #expect(await f.call("inbox.addFolder", ["path": try make(home, "Drop")]).ok)
        #expect(
            try Data(contentsOf: f.folder.appending(path: "watched-folders.json.unreadable"))
                == broken)
        let object =
            try JSONSerialization.jsonObject(with: Data(contentsOf: file)) as? [String: Any]
        #expect(object?["v"] as? Int == 1)
    }

    @Test func theWatcherHearsTheListsInOrder() async throws {
        let (f, home) = try fixture()
        let slow = SlowFirst()
        await f.service.setFolderWatcher(slow)
        let one = try make(home, "One")
        let two = try make(home, "Two")
        let (service, app) = (f.service!, f.app)
        func add(_ path: String) -> Data {
            Data(#"{"v":1,"id":"r","command":"inbox.addFolder","params":{"path":"\#(path)"}}"#.utf8)
        }
        let (bodyA, bodyB) = (add(one), add(two))
        let a = Task { await service.handle(bodyA, caller: app) }
        try await Task.sleep(for: .milliseconds(100))
        let b = Task { await service.handle(bodyB, caller: app) }
        _ = (await a.value, await b.value)
        #expect(slow.places.withLock { $0.count } >= 3)
        #expect(Set(slow.last.map(\.clientName)) == ["One", "Two"])
    }

    @Test func aRevokedFolderClientIsNoLongerWatched() async throws {
        let (f, home) = try fixture()
        let told = Told()
        await f.service.setFolderWatcher(told)
        let added = await f.call("inbox.addFolder", ["path": try make(home, "Drop")])
        let client = try #require(
            (added.result?["folder"] as? [String: Any])?["clientId"] as? String)
        #expect(told.last.count == 1)
        #expect(await f.call("clients.revoke", ["id": client]).ok)
        for _ in 0..<100 where !told.last.isEmpty { try await Task.sleep(for: .milliseconds(10)) }
        #expect(told.last.isEmpty)
    }

    @Test func aNewerListIsNeverToldToTheWatcher() async throws {
        let (f, _) = try fixture()
        try FileManager.default.createDirectory(at: f.folder, withIntermediateDirectories: true)
        try Data(#"{"v":2,"folders":[]}"#.utf8).write(
            to: f.folder.appending(path: "watched-folders.json"))
        f.relaunch()
        let told = Told()
        await f.service.setFolderWatcher(told)
        #expect(told.places.withLock { $0 }.isEmpty, "what the watcher remembers is kept")
    }

    // After Reset paired apps the Settings page stops watching every listed entry itself (FX1):
    // `inbox.removeFolder` takes the iPhone's entry, and a reset does not refuse it.

    @Test func removeFolderTakesThePhonesEntry() async throws {
        let (f, home) = try fixture()
        _ = try make(home, "Library/Mobile Documents/com~apple~CloudDocs")
        _ = try make(home, "Library/Mobile Documents/iCloud~is~workflow~my~workflows/Documents")
        let r = await f.call("inbox.addFolder", ["kind": "phone"])
        let id = try #require(
            (r.result?["folder"] as? [String: Any])?["id"] as? String, "\(r.json)")
        let removed = await f.call("inbox.removeFolder", ["id": id])
        #expect((removed.result?["folder"] as? [String: Any])?["kind"] as? String == "phone")
        let list = await f.call("inbox.folders")
        #expect((list.result?["folders"] as? [Any])?.isEmpty == true, "\(list.json)")
    }

    @Test func removeFolderIsAllowedRightAfterAReset() async throws {
        let (f, home) = try fixture()
        _ = try make(home, "Library/Mobile Documents/com~apple~CloudDocs")
        _ = try make(home, "Library/Mobile Documents/iCloud~is~workflow~my~workflows/Documents")
        var ids: [String] = []
        for params: [String: Any] in [["path": try make(home, "Drop")], ["kind": "phone"]] {
            let r = await f.call("inbox.addFolder", params)
            ids.append(
                try #require((r.result?["folder"] as? [String: Any])?["id"] as? String, "\(r.json)")
            )
        }
        let reset = await f.call("clients.resetRegistry")
        #expect(reset.ok, "\(reset.json)")
        for id in ids {
            let r = await f.call("inbox.removeFolder", ["id": id])
            #expect(r.ok, "\(r.json)")
        }
        let list = await f.call("inbox.folders")
        #expect((list.result?["folders"] as? [Any])?.isEmpty == true, "\(list.json)")
    }
}
