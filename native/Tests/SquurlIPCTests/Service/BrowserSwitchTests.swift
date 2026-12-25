import Foundation
import SquurlModels
import Synchronization
import Testing

@testable import SquurlIPC

/// `extension.browsers` and `extension.setBrowser`, on temporary folders standing in for the
/// browsers' own: never a real browser's folder.
@Suite struct BrowserSwitchTests {
    static let origin = "chrome-extension://abcdefghijklmnopabcdefghijklmnop/"

    /// A fixture whose `browsers/` holds Chrome's and Arc's data folders.
    static func fixture() throws -> Fixture {
        let f = Fixture(origins: [origin])
        for browser in ["Google/Chrome", "Arc/User Data"] {
            try FileManager.default.createDirectory(
                at: f.folder.appending(path: "browsers/\(browser)"),
                withIntermediateDirectories: true)
        }
        return f
    }

    static func manifest(_ f: Fixture, _ browser: String) -> URL {
        f.folder.appending(path: "browsers/\(browser)/NativeMessagingHosts/com.squurl.host.json")
    }

    static func extensionClients(_ f: Fixture) async -> [[String: Any]] {
        let list = await f.call("clients.list")
        return (list.result?["clients"] as? [[String: Any]] ?? []).filter {
            $0["label"] as? String == "extension"
        }
    }

    static func set(_ f: Fixture, _ id: String, _ on: Bool) async -> Response {
        await f.call("extension.setBrowser", ["id": id, "enabled": on])
    }

    @Test func listsTheBrowsersFoundInOrderAndEveryOneIsOffAtFirst() async throws {
        let f = try Self.fixture()
        let r = await f.call("extension.browsers")
        let browsers = try #require(r.result?["browsers"] as? [[String: Any]], "\(r.json)")
        #expect(browsers.map { $0["id"] as? String } == ["chrome", "arc"])
        #expect(browsers.map { $0["name"] as? String } == ["Google Chrome", "Arc"])
        #expect(browsers.allSatisfy { $0["enabled"] as? Bool == false && $0.count == 3 })
        #expect(r.result?["blocked"] == nil)
        #expect(KnownBrowser.all.map(\.id) == API.BrowserId.allCases)
    }

    @Test func onWritesOneManifestAndMakesTheClientOnce() async throws {
        let f = try Self.fixture()
        let on = await Self.set(f, "chrome", true)
        #expect(on.ok, "\(on.json)")
        #expect((on.result?["browser"] as? [String: Any])?["enabled"] as? Bool == true)
        let data = try Data(contentsOf: Self.manifest(f, "Google/Chrome"))
        let manifest = try #require(
            try JSONSerialization.jsonObject(with: data) as? [String: Any])
        #expect(manifest["allowed_origins"] as? [String] == [Self.origin])
        #expect(
            manifest["path"] as? String
                == "/Applications/Squurl.app/Contents/Helpers/SquurlNativeHost")
        #expect(!FileManager.default.fileExists(atPath: Self.manifest(f, "Arc/User Data").path))
        let first = await Self.extensionClients(f)
        #expect(first.count == 1)
        #expect(f.token("extension") != nil)
        #expect(await Self.set(f, "chrome", true).ok)
        #expect(await Self.set(f, "arc", true).ok)
        let after = await Self.extensionClients(f)
        #expect(after.map { $0["id"] as? String } == first.map { $0["id"] as? String })
        // What is on is what the file says, across a relaunch.
        f.relaunch()
        let listed = await f.call("extension.browsers")
        let browsers = try #require(listed.result?["browsers"] as? [[String: Any]])
        #expect(browsers.map { $0["enabled"] as? Bool } == [true, true])
    }

    @Test func offRemovesThatManifestOnlyAndTheLastOffImportsThenRevokes() async throws {
        let f = try Self.fixture()
        let inbox = OrderedInbox(service: f.service, app: f.app)
        f.service.setInbox(inbox)
        #expect(await Self.set(f, "chrome", true).ok)
        #expect(await Self.set(f, "arc", true).ok)
        #expect(await Self.set(f, "arc", false).ok)
        #expect(!FileManager.default.fileExists(atPath: Self.manifest(f, "Arc/User Data").path))
        #expect(FileManager.default.fileExists(atPath: Self.manifest(f, "Google/Chrome").path))
        #expect(inbox.calls.isEmpty)
        #expect(await Self.extensionClients(f).count == 1)

        let off = await Self.set(f, "chrome", false)
        #expect(off.ok, "\(off.json)")
        #expect(!FileManager.default.fileExists(atPath: Self.manifest(f, "Google/Chrome").path))
        // Imported while the client could still run the queue; only then revoked and removed.
        #expect(inbox.calls == ["active"])
        #expect(await Self.extensionClients(f).isEmpty)
        #expect(f.token("extension") == nil)
        // Off twice changes nothing.
        #expect(await Self.set(f, "chrome", false).ok)
        #expect(inbox.calls == ["active"])
    }

    /// The library goes while what is queued is being imported: the rest needs the client to be, as
    /// it does when the extension is turned off later.
    @Test func offAsTheLibraryGoesKeepsTheClientUntilOneIsOpen() async throws {
        let f = try Self.fixture()
        #expect(await Self.set(f, "chrome", true).ok)
        f.service.setInbox(InterruptedInbox(service: f.service))
        #expect(await Self.set(f, "chrome", false).ok)
        #expect(!FileManager.default.fileExists(atPath: Self.manifest(f, "Google/Chrome").path))
        #expect(f.service.activeExtension() != nil, "what is still queued has nobody to run as")
        // Another opens, and all of it is imported.
        let inbox = OrderedInbox(service: f.service, app: f.app)
        f.service.setLibrary(f.root)
        f.service.setInbox(inbox)
        await f.service.libraryCame()
        #expect(inbox.calls == ["active"])
        #expect(f.service.activeExtension() == nil)
    }

    /// The library is open and was not looked through yet, so what is queued has to wait.
    @Test func offWhileTheQueueHasToWaitKeepsTheClientUntilItWasImported() async throws {
        let f = try Self.fixture()
        let inbox = OrderedInbox(service: f.service, app: f.app)
        inbox.takes.withLock { $0 = false }
        f.service.setInbox(inbox)
        #expect(await Self.set(f, "chrome", true).ok)
        #expect(await Self.set(f, "chrome", false).ok)
        #expect(!FileManager.default.fileExists(atPath: Self.manifest(f, "Google/Chrome").path))
        #expect(f.service.activeExtension() != nil, "what is still queued has nobody to run as")
        inbox.takes.withLock { $0 = true }
        await f.service.libraryCame()
        #expect(inbox.calls == ["active", "active"])
        #expect(f.service.activeExtension() == nil)
    }

    /// Whom a queued save runs as: the one active client the extension's browsers share.
    @Test func theActiveExtensionIsTheOneClientAndOnlyWhileItStands() async throws {
        let f = try Self.fixture()
        #expect(f.service.activeExtension() == nil)
        #expect(await Self.set(f, "chrome", true).ok)
        let listed = try #require(await Self.extensionClients(f).first)
        let found = try #require(f.service.activeExtension())
        #expect(found.id.rawValue == listed["id"] as? String)
        #expect(found.name == listed["name"] as? String)
        #expect(found.kind == .extension)
        #expect(found.scopes.map(\.rawValue) == listed["scopes"] as? [String])
        // It is whom the Inbox runs as, and lets nobody call as the extension.
        #expect(throws: ServiceError.self) { try f.service.checkAccess(found).get() }
        #expect(await f.call("clients.revoke", ["id": found.id.rawValue]).ok)
        #expect(f.service.activeExtension() == nil)
        // An agent that took the label is not the extension.
        let taken = await f.call(
            "clients.create",
            [
                "kind": "agent", "label": "extension", "name": "Not it", "scopes": ["read"],
                "setup": "manual",
            ])
        #expect(taken.ok, "\(taken.json)")
        #expect(f.service.activeExtension() == nil)
    }

    @Test func revokingTheExtensionClientTurnsEveryBrowserOffAfterImportingTheInbox() async throws {
        let f = try Self.fixture()
        let inbox = OrderedInbox(service: f.service, app: f.app)
        f.service.setInbox(inbox)
        #expect(await Self.set(f, "chrome", true).ok)
        #expect(await Self.set(f, "arc", true).ok)
        let id = try #require(await Self.extensionClients(f).first?["id"] as? String)
        let revoked = await f.call("clients.revoke", ["id": id])
        #expect(revoked.ok, "\(revoked.json)")
        #expect((revoked.result?["client"] as? [String: Any])?["state"] as? String == "revoked")
        for browser in ["Google/Chrome", "Arc/User Data"] {
            #expect(!FileManager.default.fileExists(atPath: Self.manifest(f, browser).path))
        }
        #expect(inbox.calls == ["active"])  // imported while the client could still run it
        #expect(await Self.extensionClients(f).isEmpty)
        #expect(f.token("extension") == nil)
        // browsers.json says both are off, across a relaunch.
        f.relaunch()
        let listed = await f.call("extension.browsers")
        let browsers = try #require(listed.result?["browsers"] as? [[String: Any]])
        #expect(browsers.map { $0["enabled"] as? Bool } == [false, false])
    }

    @Test func revokingAnotherClientLeavesTheBrowsersAsTheyAre() async throws {
        let f = try Self.fixture()
        let inbox = OrderedInbox(service: f.service, app: f.app)
        f.service.setInbox(inbox)
        #expect(await Self.set(f, "chrome", true).ok)
        let agent = try await f.create("helper")
        let revoked = await f.call("clients.revoke", ["id": agent["id"] as Any])
        #expect((revoked.result?["client"] as? [String: Any])?["state"] as? String == "revoked")
        #expect(FileManager.default.fileExists(atPath: Self.manifest(f, "Google/Chrome").path))
        #expect(inbox.calls.isEmpty)
        let states = await Self.extensionClients(f).compactMap { $0["state"] as? String }
        #expect(states == ["active"])
        let listed = await f.call("extension.browsers")
        let browsers = try #require(listed.result?["browsers"] as? [[String: Any]])
        #expect(browsers.map { $0["enabled"] as? Bool } == [true, false])
        let clients = await f.call("clients.list")
        let helper = (clients.result?["clients"] as? [[String: Any]])?.first {
            $0["label"] as? String == "helper"
        }
        #expect(helper?["state"] as? String == "revoked")
    }

    @Test func aRevokeFromAPlaceThatWillVanishHoldsAndLeavesTheSwitches() async throws {
        let f = try Self.fixture()
        #expect(await Self.set(f, "chrome", true).ok)
        let id = try #require(await Self.extensionClients(f).first?["id"] as? String)
        f.appBundle = URL(filePath: "/tmp/Squurl.app")
        f.relaunch()
        let revoked = await f.call("clients.revoke", ["id": id])
        #expect(revoked.ok, "\(revoked.json)")
        #expect(await Self.extensionClients(f).isEmpty)
        #expect(FileManager.default.fileExists(atPath: Self.manifest(f, "Google/Chrome").path))
    }

    @Test func refusesABrowserNotOnThisMacABlockedAppAndAnUnreadableRegistry() async throws {
        let f = try Self.fixture()
        let missing = await Self.set(f, "edge", true)
        #expect(missing.code == "NOT_FOUND")
        let invalid = await Self.set(f, "firefox", true)
        #expect(invalid.code == "INVALID")

        f.appBundle = URL(filePath: "/tmp/Squurl.app")
        f.relaunch()
        let listed = await f.call("extension.browsers")
        #expect(listed.result?["blocked"] as? String == "transient_place")
        let blocked = await Self.set(f, "chrome", true)
        #expect(blocked.code == "CONFLICT")
        #expect(blocked.reason == "transient_place")
        #expect(!FileManager.default.fileExists(atPath: Self.manifest(f, "Google/Chrome").path))
        #expect(await Self.extensionClients(f).isEmpty)
        #expect(await f.service.launchBrowsers(development: true) == false)
        #expect(!FileManager.default.fileExists(atPath: Self.manifest(f, "Google/Chrome").path))

        f.appBundle = nil
        f.relaunch()
        try Data("not json".utf8).write(to: URL(filePath: f.registryPath))
        f.relaunch()
        let unreadable = await Self.set(f, "chrome", true)
        #expect(unreadable.code == "CONFLICT")
        #expect(unreadable.reason == "registry_unavailable")
    }

    @Test func otherKindsAreRefused() async throws {
        let f = try Self.fixture()
        try await f.create("ext", kind: "extension", scopes: ["read", "add"], setup: "extension")
        let caller = try f.identity("ext", kind: "extension", origin: Self.origin)
        let browsers = await f.call("extension.browsers", as: caller)
        #expect(browsers.code == "SCOPE_DENIED")
        let set = await f.call(
            "extension.setBrowser", ["id": "chrome", "enabled": true], as: caller)
        #expect(set.code == "SCOPE_DENIED")
    }

    @Test func aResetKeepsWhatWasOnAndMakesTheClientAgain() async throws {
        let f = try Self.fixture()
        #expect(await Self.set(f, "chrome", true).ok)
        let before = f.token("extension")
        #expect(await f.call("clients.resetRegistry").ok)
        let clients = await Self.extensionClients(f)
        #expect(clients.count == 1)
        #expect(clients.first?["state"] as? String == "active")
        #expect(f.token("extension") != nil)
        #expect(f.token("extension") != before)
        let listed = await f.call("extension.browsers")
        #expect(
            (listed.result?["browsers"] as? [[String: Any]])?.first?["enabled"] as? Bool == true)
    }

    @Test func theTimesMoveOnlyForTheBrowserThatConnected() async throws {
        let f = try Self.fixture()
        #expect(await Self.set(f, "chrome", true).ok)
        var identity = try f.identity("extension", kind: "extension", origin: Self.origin)
        // An unknown parent: no browser named, no time moves.
        f.service.sessionClosed(f.service.sessionOpened(identity))
        f.service.extensionSaveImported(from: .arc, queuedAt: f.clock.now - 30)
        identity.browser = .chrome
        f.service.sessionClosed(f.service.sessionOpened(identity))
        f.service.extensionSaved(in: .chrome)
        let at = APITimestamp.format(f.clock.now)
        // A queued save older than the newest one leaves it.
        f.service.extensionSaveImported(from: .chrome, queuedAt: f.clock.now - 3600)
        f.relaunch()
        let listed = await f.call("extension.browsers")
        let browsers = try #require(listed.result?["browsers"] as? [[String: Any]])
        #expect(browsers[0]["extensionSeenAt"] as? String == at)
        #expect(browsers[0]["lastSaveAt"] as? String == at)
        #expect(browsers[1]["extensionSeenAt"] == nil)
        #expect(browsers[1]["lastSaveAt"] as? String == APITimestamp.format(f.clock.now - 30))
    }

    @Test func theHostKnowsItsBrowserByItsParentsProgram() {
        #expect(
            KnownBrowser.running(at: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")
                == .chrome)
        #expect(
            KnownBrowser.running(
                at: "/Users/x/Applications/Brave Browser.app/Contents/MacOS/Brave Browser")
                == .brave)
        #expect(KnownBrowser.running(at: "/Applications/Arc.app/Contents/MacOS/Arc") == .arc)
        #expect(KnownBrowser.running(at: "/usr/local/bin/Google Chrome") == nil)
        #expect(
            KnownBrowser.running(at: "/Applications/Firefox.app/Contents/MacOS/firefox") == nil)
        #expect(KnownBrowser.running(at: "/sbin/launchd") == nil)
    }

    @Test func theHelloCarriesTheBrowserOfAnExtensionOnly() throws {
        let hello = SocketHello(
            kind: .extension, label: "extension", name: "Browser extension", token: "t",
            origin: Self.origin, browser: .edge)
        guard case .hello(let parsed) = SocketHello.parse(hello.encoded()) else {
            Issue.record("not a hello")
            return
        }
        #expect(parsed.browser == .edge)
        for (kind, browser) in [("extension", "firefox"), ("cli", "chrome")] {
            let line = Data(
                #"{"control":"hello","protocol":1,"client":{"kind":"\#(kind)","label":"x","name":"X","browser":"\#(browser)"},"events":[]}"#
                    .utf8)
            guard case .hello(let other) = SocketHello.parse(line) else {
                Issue.record("not a hello: \(kind)")
                continue
            }
            #expect(other.browser == nil)
        }
    }

    @Test func twoFirstTurnOnsAtOnceMakeOneClient() async throws {
        let f = try Self.fixture()
        let (service, app) = (f.service!, f.app)
        @Sendable func on(_ id: String) async -> Bool {
            let request =
                #"{"v":1,"id":"\#(id)","command":"extension.setBrowser","params":{"id":"\#(id)","enabled":true}}"#
            return Response(await service.handle(Data(request.utf8), caller: app)).ok
        }
        async let chrome = on("chrome")
        async let arc = on("arc")
        #expect(await [chrome, arc] == [true, true])
        #expect(await Self.extensionClients(f).count == 1)
    }

    @Test func onTwiceAndOffTwiceChangeNoByte() async throws {
        let f = try Self.fixture()
        let file = f.folder.appending(path: "credentials/browsers.json")
        let registry = URL(filePath: f.registryPath)
        #expect(await Self.set(f, "chrome", true).ok)
        let state = { () throws -> [Data] in
            [try Data(contentsOf: file), try Data(contentsOf: registry)]
        }
        let (on, manifest, token) = (
            try state(), try Data(contentsOf: Self.manifest(f, "Google/Chrome")),
            f.token("extension")
        )
        f.clock.advance(5)
        #expect(await Self.set(f, "chrome", true).ok)
        #expect(try state() == on)
        #expect(try Data(contentsOf: Self.manifest(f, "Google/Chrome")) == manifest)
        #expect(f.token("extension") == token)
        #expect(await Self.set(f, "chrome", false).ok)
        let off = try state()
        f.clock.advance(5)
        #expect(await Self.set(f, "chrome", false).ok)
        #expect(try state() == off)
        #expect(!FileManager.default.fileExists(atPath: Self.manifest(f, "Google/Chrome").path))
    }

    /// `{"v":1,"browsers":{<id>:{enabled, extensionSeenAt, lastSaveAt}}}`, mode 0600; a time
    /// moves only when it is a minute or more after the one written.
    @Test func theFileHoldsTheSwitchAndTwoTimesWrittenAtMostOnceAMinute() async throws {
        let f = try Self.fixture()
        #expect(await Self.set(f, "chrome", true).ok)
        var identity = try f.identity("extension", kind: "extension", origin: Self.origin)
        identity.browser = .chrome
        let first = f.clock.now
        let connect = { f.service.sessionClosed(f.service.sessionOpened(identity)) }
        connect()
        f.service.extensionSaved(in: .chrome)
        f.clock.advance(59)
        connect()
        f.service.extensionSaved(in: .chrome)
        let file = f.folder.appending(path: "credentials/browsers.json")
        func saved() throws -> [String: Any] {
            let top = try #require(
                try JSONSerialization.jsonObject(with: Data(contentsOf: file)) as? [String: Any])
            #expect(Set(top.keys) == ["v", "browsers"] && top["v"] as? Int == 1)
            let browsers = try #require(top["browsers"] as? [String: Any])
            #expect(Array(browsers.keys) == ["chrome"])
            return try #require(browsers["chrome"] as? [String: Any])
        }
        #expect(Set(try saved().keys) == ["enabled", "extensionSeenAt", "lastSaveAt"])
        #expect(try saved()["extensionSeenAt"] as? String == APITimestamp.format(first))
        #expect(try saved()["lastSaveAt"] as? String == APITimestamp.format(first))
        let mode = try FileManager.default.attributesOfItem(atPath: file.path)[.posixPermissions]
        #expect(mode as? Int == 0o600)
        f.clock.advance(1)
        connect()
        f.service.extensionSaved(in: .chrome)
        #expect(try saved()["extensionSeenAt"] as? String == APITimestamp.format(first + 60))
        #expect(try saved()["lastSaveAt"] as? String == APITimestamp.format(first + 60))
    }

    /// A revoke in Connected Apps turns the switch off and removes the manifest and the record;
    /// turning that browser on again makes a fresh client.
    @Test func aRevokeTurnsTheSwitchOffAndOnAgainMakesAFreshClient() async throws {
        let f = try Self.fixture()
        #expect(await Self.set(f, "chrome", true).ok)
        let first = try #require(await Self.extensionClients(f).first?["id"] as? String)
        #expect(await f.call("clients.revoke", ["id": first]).ok)
        #expect(f.token("extension") == nil)
        let listed = await f.call("extension.browsers")
        let browsers = listed.result?["browsers"] as? [[String: Any]]
        #expect(browsers?.first?["enabled"] as? Bool == false)
        #expect(!FileManager.default.fileExists(atPath: Self.manifest(f, "Google/Chrome").path))
        #expect(await Self.set(f, "chrome", true).ok)
        let clients = await Self.extensionClients(f)
        #expect(clients.compactMap { $0["state"] as? String } == ["active"])
        #expect(clients.first?["id"] as? String != first)
        #expect(f.token("extension") != nil)
    }

    @Test func aResetWithNoBrowserOnMakesNoClient() async throws {
        let f = try Self.fixture()
        #expect(await Self.set(f, "chrome", true).ok)
        #expect(await Self.set(f, "chrome", false).ok)
        #expect(await f.call("clients.resetRegistry").ok)
        #expect(await Self.extensionClients(f).isEmpty)
        #expect(f.token("extension") == nil)
    }

    @Test func aMovedAppRewritesTheManifestsOfTheBrowsersThatAreOn() async throws {
        let f = try Self.fixture()
        #expect(await Self.set(f, "chrome", true).ok)
        f.helperPath = "/Applications/Moved/Squurl.app/Contents/Helpers/squurl"
        f.relaunch()
        #expect(await f.service.launchBrowsers(development: false))
        let data = try Data(contentsOf: Self.manifest(f, "Google/Chrome"))
        let manifest = try #require(
            try JSONSerialization.jsonObject(with: data) as? [String: Any])
        #expect(
            manifest["path"] as? String
                == "/Applications/Moved/Squurl.app/Contents/Helpers/SquurlNativeHost")
        #expect(!FileManager.default.fileExists(atPath: Self.manifest(f, "Arc/User Data").path))
        #expect(await Self.extensionClients(f).count == 1)
    }

    /// A browser keeps its data on a disk that is not there at one start (a linked folder), and is
    /// there again at the next: the extension is on in it all along.
    @Test func aBrowserWhoseFolderIsAwayAtOneStartKeepsTheExtension() async throws {
        let f = try Self.fixture()
        #expect(await Self.set(f, "chrome", true).ok)
        let token = f.token("extension")
        #expect(token != nil)
        let there = f.folder.appending(path: "browsers/Google")
        let away = f.folder.appending(path: "browsers/away")
        try FileManager.default.moveItem(at: there, to: away)
        f.relaunch()
        _ = await f.service.launchBrowsers(development: false)
        try FileManager.default.moveItem(at: away, to: there)
        f.relaunch()
        #expect(await f.service.launchBrowsers(development: false))
        let browsers = await f.call("extension.browsers").result?["browsers"] as? [[String: Any]]
        #expect(browsers?.first?["enabled"] as? Bool == true)
        #expect(await Self.extensionClients(f).count == 1)
        #expect(f.token("extension") == token)
    }

    /// Such a browser is still listed while the extension is on in it, so the person can turn it off;
    /// with the last one the client and its token go. Its folder is not made for it, and it is not
    /// listed once it is off.
    @Test func aBrowserWhoseFolderIsGoneCanStillBeTurnedOff() async throws {
        let f = try Self.fixture()
        #expect(await Self.set(f, "chrome", true).ok)
        let folder = f.folder.appending(path: "browsers/Google")
        try FileManager.default.removeItem(at: folder)
        f.relaunch()
        _ = await f.service.launchBrowsers(development: false)
        #expect(f.service.browsers.list().browsers.map(\.id) == [.chrome, .arc])
        let again = await Self.set(f, "chrome", true)
        #expect(again.code == "NOT_FOUND")
        #expect(!FileManager.default.fileExists(atPath: folder.path))
        let off = await Self.set(f, "chrome", false)
        #expect(off.ok, "\(off.json)")
        #expect((off.result?["browser"] as? [String: Any])?["enabled"] as? Bool == false)
        #expect(f.service.browsers.list().browsers.map(\.id) == [.arc])
        #expect(await Self.extensionClients(f).isEmpty)
        #expect(f.token("extension") == nil)
        #expect(await Self.set(f, "chrome", false).code == "NOT_FOUND")
    }

    /// Revoking the client turns off a browser whose folder is away too: nothing says "on" after it.
    @Test func aRevokeTurnsOffABrowserWhoseFolderIsAway() async throws {
        let f = try Self.fixture()
        #expect(await Self.set(f, "chrome", true).ok)
        let there = f.folder.appending(path: "browsers/Google")
        let away = f.folder.appending(path: "browsers/away")
        try FileManager.default.moveItem(at: there, to: away)
        let id = try #require(await Self.extensionClients(f).first?["id"] as? String)
        #expect(await f.call("clients.revoke", ["id": id]).ok)
        try FileManager.default.moveItem(at: away, to: there)
        #expect(f.service.browsers.list().browsers.map(\.enabled) == [false, false])
    }

    /// Turned off while its folder was away, a browser keeps the manifest there. The next launch
    /// takes it out, or the client another browser still has would serve this one too.
    @Test func aManifestLeftInABrowserThatIsOffGoesAtLaunch() async throws {
        let f = try Self.fixture()
        #expect(await Self.set(f, "chrome", true).ok)
        #expect(await Self.set(f, "arc", true).ok)
        let there = f.folder.appending(path: "browsers/Google")
        let away = f.folder.appending(path: "browsers/away")
        try FileManager.default.moveItem(at: there, to: away)
        #expect(await Self.set(f, "chrome", false).ok)
        #expect(await Self.extensionClients(f).count == 1)
        try FileManager.default.moveItem(at: away, to: there)
        f.relaunch()
        #expect(await f.service.launchBrowsers(development: false))
        #expect(!FileManager.default.fileExists(atPath: Self.manifest(f, "Google/Chrome").path))
        #expect(FileManager.default.fileExists(atPath: Self.manifest(f, "Arc/User Data").path))
    }

    @Test func withNoAllowedOriginABrowserIsStillTurnedOn() async throws {
        let f = Fixture(origins: [])
        try FileManager.default.createDirectory(
            at: f.folder.appending(path: "browsers/Google/Chrome"),
            withIntermediateDirectories: true)
        #expect(await f.service.launchBrowsers(development: false) == false)
        #expect(!FileManager.default.fileExists(atPath: Self.manifest(f, "Google/Chrome").path))
        let file = f.folder.appending(path: "credentials/browsers.json")
        #expect(!FileManager.default.fileExists(atPath: file.path))
        let on = await Self.set(f, "chrome", true)
        let browser = try #require(on.result?["browser"] as? [String: Any], "\(on.json)")
        #expect(browser["enabled"] as? Bool == true && browser["extensionSeenAt"] == nil)
        let data = try Data(contentsOf: Self.manifest(f, "Google/Chrome"))
        let manifest = try #require(
            try JSONSerialization.jsonObject(with: data) as? [String: Any])
        #expect(manifest["allowed_origins"] as? [String] == [])
    }

    @Test func anOddIdIsInvalidAndWritesNothing() async throws {
        let f = try Self.fixture()
        let long = String(repeating: "c", count: 10_000)
        for id: Any in [
            "safari", "", long, 7, true, ["chrome"], "firefox", "Chrome", "\u{0441}hrome",
        ] {
            let r = await f.call("extension.setBrowser", ["id": id, "enabled": true])
            #expect(r.code == "INVALID", "\(String(describing: id).prefix(20))")
        }
        #expect(!FileManager.default.fileExists(atPath: Self.manifest(f, "Google/Chrome").path))
        #expect(await Self.extensionClients(f).isEmpty)
        #expect(
            !FileManager.default.fileExists(
                atPath: f.folder.appending(path: "credentials/browsers.json").path))
        // A data folder that is a file is no browser on this Mac.
        try Data().write(to: f.folder.appending(path: "browsers/Microsoft Edge"))
        let listed = await f.call("extension.browsers")
        let ids = (listed.result?["browsers"] as? [[String: Any]])?.map { $0["id"] as? String }
        #expect(ids == ["chrome", "arc"])
        let edge = await Self.set(f, "edge", true)
        #expect(edge.code == "NOT_FOUND")
        #expect(edge.error?["message"] as? String == "That browser is not on this Mac.")
        #expect((edge.error?["details"] as? [String: Any])?["id"] as? String == "edge")
    }

    @Test func aBadFileCountsAsEveryBrowserOffAndIsNeverWrittenThrough() async throws {
        let f = try Self.fixture()
        let file = f.folder.appending(path: "credentials/browsers.json")
        try FileManager.default.createDirectory(
            at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        let on = #"{"v":1,"browsers":{"chrome":{"enabled":true}}}"#
        let cases: [(String, Bool)] = [
            ("not json", false), ("[]", false), (#"{"v":2,"browsers":{}}"#, false),
            (#"{"v":true,"browsers":{"chrome":{"enabled":true}}}"#, false),
            (#"{"v":1,"browsers":[]}"#, false),
            (#"{"v":1,"browsers":{"chrome":{"enabled":"yes"},"сhrome":{"enabled":true}}}"#, false),
            (#"{"v":1,"browsers":{"firefox":{"enabled":true},"chrome":7}}"#, false),
            (String(repeating: " ", count: 5000) + on, false),
            (
                #"{"v":1,"browsers":{"chrome":{"enabled":true,"extensionSeenAt":7,"lastSaveAt":"x"}}}"#,
                true
            ),
        ]
        for (text, chrome) in cases {
            try Data(text.utf8).write(to: file)
            f.relaunch()
            let listed = await f.call("extension.browsers")
            let browsers = try #require(listed.result?["browsers"] as? [[String: Any]], "\(text)")
            #expect(
                browsers.map { $0["enabled"] as? Bool } == [chrome, false], "\(text.prefix(40))")
            #expect(browsers.allSatisfy { $0["extensionSeenAt"] == nil && $0["lastSaveAt"] == nil })
        }
        // Unreadable, then a link in its place: off, and the next save replaces the link.
        try Data(on.utf8).write(to: file)
        chmod(file.path, 0)
        f.relaunch()
        #expect(f.service.browsers.list().browsers.map(\.enabled) == [false, false])
        try FileManager.default.removeItem(at: file)
        let elsewhere = f.root.appending(path: "elsewhere.json")
        try Data(on.utf8).write(to: elsewhere)
        try FileManager.default.createSymbolicLink(at: file, withDestinationURL: elsewhere)
        f.relaunch()
        #expect(f.service.browsers.list().browsers.map(\.enabled) == [false, false])
        #expect(await Self.set(f, "arc", true).ok)
        #expect(try Data(contentsOf: elsewhere) == Data(on.utf8))
        let kind = try FileManager.default.attributesOfItem(atPath: file.path)[.type]
        #expect(kind as? FileAttributeType == .typeRegular)
    }

    @Test func onlyABrowsersOwnProgramNamesIt() {
        let helper =
            "/Applications/Google Chrome.app/Contents/Frameworks/Google Chrome Framework.framework/"
            + "Versions/1/Helpers/Google Chrome Helper.app/Contents/MacOS/Google Chrome Helper"
        let cases: [(String, API.BrowserId?)] = [
            (helper, nil),
            ("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome\n", nil),
            ("/Applications/Google Chrome.app/Contents/MacOS/google chrome", nil),
            ("/Applications/Google Chrome.app/Contents/Resources/Google Chrome", nil),
            ("/Applications/Arc.app/Contents/MacOS/Arc\u{200B}", nil),
            ("/Applications/\u{0410}rc.app/Contents/MacOS/\u{0410}rc", nil),
            ("Contents/MacOS/Arc", nil), ("", nil), ("/", nil),
            // The program's name decides, wherever its bundle is and whatever it is called.
            ("/Users/x/Downloads/Not Chrome.app/Contents/MacOS/Google Chrome", .chrome),
            ("/Applications/\u{202E}crA.app/Contents/MacOS/Arc", .arc),
        ]
        for (path, id) in cases { #expect(KnownBrowser.running(at: path) == id, "\(path)") }
    }

    @Test func aHelloBrowserThatIsNotExactlyAnIdIsAbsent() {
        let long = "\"" + String(repeating: "chrome", count: 200) + "\""
        let odd = [
            "7", "true", "null", #"["chrome"]"#, #""CHROME""#, #""chrome\n""#, #""chrome\u0000""#,
            #""\#u{202E}chrome""#, #""chrome\#u{200B}""#, #""сhrome""#, long,
        ]
        for value in odd {
            let line = Data(
                #"{"control":"hello","protocol":1,"client":{"kind":"extension","label":"extension","name":"Browser extension","origin":"\#(Self.origin)","browser":\#(value)},"events":[]}"#
                    .utf8)
            guard case .hello(let parsed) = SocketHello.parse(line) else {
                Issue.record("not a hello: \(value.prefix(20))")
                continue
            }
            #expect(parsed.browser == nil, "\(value.prefix(20))")
        }
    }
}

/// An Inbox whose library is let go while it imports.
private final class InterruptedInbox: InboxCommands {
    let service: ClientService
    init(service: ClientService) { self.service = service }
    func importWaiting() async -> Bool {
        service.setLibrary(nil, missing: .diskAway)
        service.setInbox(nil)
        return true
    }
    func failed() async throws -> API.InboxFailedResult { API.InboxFailedResult(entries: []) }
    func retry(_ params: API.InboxEntryParams) async throws -> API.InboxRetryResult {
        throw CancellationError()
    }
    func discard(_ params: API.InboxEntryParams) async throws -> API.InboxDiscardResult {
        throw CancellationError()
    }
}

/// An Inbox that notes, when asked to import, whether the extension's client was still active.
final class OrderedInbox: InboxCommands {
    private let seen = Mutex<[String]>([])
    /// Whether the library can take what is queued.
    let takes = Mutex(true)
    let service: ClientService
    let app: ClientIdentity
    init(service: ClientService, app: ClientIdentity) {
        self.service = service
        self.app = app
    }
    var calls: [String] { seen.withLock { $0 } }

    func importWaiting() async -> Bool {
        let list = Data(#"{"v":1,"id":"i-1","command":"clients.list","params":{}}"#.utf8)
        let clients = Response(await service.handle(list, caller: app)).result?["clients"]
        let record = (clients as? [[String: Any]] ?? []).first {
            $0["label"] as? String == "extension"
        }
        let state = record?["state"] as? String ?? "none"
        seen.withLock { $0.append(state) }
        return takes.withLock { $0 }
    }
    func failed() async throws -> API.InboxFailedResult { API.InboxFailedResult(entries: []) }
    func retry(_ params: API.InboxEntryParams) async throws -> API.InboxRetryResult {
        throw CancellationError()
    }
    func discard(_ params: API.InboxEntryParams) async throws -> API.InboxDiscardResult {
        throw CancellationError()
    }
}
