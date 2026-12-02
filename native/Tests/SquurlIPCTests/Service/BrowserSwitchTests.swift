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
}

/// An Inbox that notes, when asked to import, whether the extension's client was still active.
final class OrderedInbox: InboxCommands {
    private let seen = Mutex<[String]>([])
    let service: ClientService
    let app: ClientIdentity
    init(service: ClientService, app: ClientIdentity) {
        self.service = service
        self.app = app
    }
    var calls: [String] { seen.withLock { $0 } }

    func importWaiting() async {
        let list = Data(#"{"v":1,"id":"i-1","command":"clients.list","params":{}}"#.utf8)
        let clients = Response(await service.handle(list, caller: app)).result?["clients"]
        let record = (clients as? [[String: Any]] ?? []).first {
            $0["label"] as? String == "extension"
        }
        let state = record?["state"] as? String ?? "none"
        seen.withLock { $0.append(state) }
    }
    func failed() async throws -> API.InboxFailedResult { API.InboxFailedResult(entries: []) }
    func retry(_ params: API.InboxEntryParams) async throws -> API.InboxRetryResult {
        throw CancellationError()
    }
    func discard(_ params: API.InboxEntryParams) async throws -> API.InboxDiscardResult {
        throw CancellationError()
    }
}
