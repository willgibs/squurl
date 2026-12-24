import Darwin
import Foundation
import SquurlIPC
import SquurlModels
import SquurlSpool
import Testing

@testable import SquurlShell

/// What a quit leaves behind, on temporary folders only: a crash's socket and lock, a switched-off
/// extension's client and token, and manifests from an app that runs from a place that will vanish.
@Suite(.serialized) struct LeftBehindTests {
    static let list = Data(#"{"v":1,"id":"t-1","command":"clients.list","params":{}}"#.utf8)

    static func extensionRecords(_ service: AppService) async throws -> [[String: Any]] {
        let reply = try AppServiceTests.object(await service.handleAppRequest(list))
        let clients = (reply["result"] as? [String: Any])?["clients"] as? [[String: Any]] ?? []
        return clients.filter { $0["label"] as? String == BrowserExtension.label }
    }

    /// A crash (SIGKILL) leaves the socket file bound to nothing and the lock file; the next
    /// launch takes both over and serves.
    @Test func aLaunchAfterACrashServes() async throws {
        let root = try AppServiceTests.folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let paths = ServicePaths.temporary(in: root, bundle: root.appending(path: "Squurl.app"))
        try FileManager.default.createDirectory(
            atPath: paths.socket.runFolder, withIntermediateDirectories: true,
            attributes: [.posixPermissions: 0o700])
        #expect(
            FileManager.default.createFile(
                atPath: paths.socket.lockFile, contents: nil, attributes: [.posixPermissions: 0o600]
            ))
        let stale = socket(AF_UNIX, SOCK_STREAM, 0)
        var address = sockaddr_un()
        address.sun_family = sa_family_t(AF_UNIX)
        withUnsafeMutableBytes(of: &address.sun_path) { buffer in
            buffer.copyBytes(from: paths.socket.primarySocket.utf8.prefix(buffer.count - 1))
        }
        let bound = withUnsafePointer(to: &address) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                bind(stale, $0, socklen_t(MemoryLayout<sockaddr_un>.size))
            }
        }
        #expect(bound == 0)
        close(stale)

        let library = try await LibraryHost.open(at: root.appending(path: "T.squurllibrary"))
        let service = try await AppService(
            library: library, paths: paths, developmentExtension: false)
        let replies = try await AppServiceTests.exchange(
            paths.socket.primarySocket,
            [
                #"{"control":"hello","protocol":1,"apiVersion":"0.5.0","client":{"kind":"cli","label":"t-cli","name":"T"},"events":[]}"#
            ])
        #expect(replies.first?.contains(#""canRequest":true"#) == true)
        await service.stop()
        #expect(!FileManager.default.fileExists(atPath: paths.socket.primarySocket))
        await library.close()
    }

    /// A development launch turns the extension on in every browser found and records it like a
    /// person's own choice: the next launch keeps the client, its token and the switch, and only
    /// takes the development origin off the list. Turning the last browser off removes the
    /// client; another development launch makes fresh ones.
    @Test func aDevelopmentLaunchIsRememberedLikeAChoice() async throws {
        let root = try AppServiceTests.folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let library = try await LibraryHost.open(at: root.appending(path: "T.squurllibrary"))
        var paths = ServicePaths.temporary(in: root, bundle: root.appending(path: "Squurl.app"))
        paths.judgesAppPlace = false
        let tokenFile = paths.supportFolder.appending(path: "credentials/extension.token")
        let manifest = paths.browserRoot.appending(
            path: "Google/Chrome/NativeMessagingHosts/\(BrowserSwitch.manifestName)")
        // One service, its launch step run again as the next launch runs it: a stopped service
        // keeps the instance lock until the process ends.
        let service = try await AppService(
            library: library, paths: paths, developmentExtension: true)
        func state() async throws -> (ids: [String], token: Data?, origins: [String]?) {
            let ids = try await Self.extensionRecords(service).compactMap { $0["id"] as? String }
            let written = (try? Data(contentsOf: manifest)).flatMap {
                try? JSONSerialization.jsonObject(with: $0) as? [String: Any]
            }
            return (ids, try? Data(contentsOf: tokenFile), written?["allowed_origins"] as? [String])
        }
        let on = try await state()
        #expect(on.ids.count == 1)
        #expect(on.token != nil)
        #expect(on.origins == [BrowserExtension.origin(BrowserExtension.developmentID)])

        await service.browser.launch(developmentExtension: false, service: service)
        let kept = try await state()
        #expect(kept.ids == on.ids)
        #expect(kept.token == on.token)
        #expect(kept.origins == [])
        #expect(!FileManager.default.fileExists(atPath: paths.originsFile.path))

        let off = try AppServiceTests.object(
            await service.handleAppRequest(
                Data(
                    #"{"v":1,"id":"t-2","command":"extension.setBrowser","params":{"id":"chrome","enabled":false}}"#
                        .utf8)))
        #expect(off["status"] as? String == "ok")
        let gone = try await state()
        #expect(gone.ids.isEmpty)
        #expect(gone.token == nil)
        #expect(gone.origins == nil)

        await service.browser.launch(developmentExtension: true, service: service)
        let again = try await state()
        #expect(again.ids.count == 1)
        #expect(again.token != nil)
        #expect(again.ids != on.ids)
        #expect(again.token != on.token)
        await service.stop()
        await library.close()
    }

    /// A quit between the revoke and the remove leaves a revoked record: a launch with no browser
    /// on removes it, and a development launch still makes a working client.
    @Test func aRevokeLeftHalfDoneIsFinished() async throws {
        let root = try AppServiceTests.folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let library = try await LibraryHost.open(at: root.appending(path: "T.squurllibrary"))
        var paths = ServicePaths.temporary(in: root, bundle: root.appending(path: "Squurl.app"))
        paths.judgesAppPlace = false
        let tokenFile = paths.supportFolder.appending(path: "credentials/extension.token")
        let service = try await AppService(
            library: library, paths: paths, developmentExtension: true)
        func revokeOnly() async throws {
            let active = try await Self.extensionRecords(service).filter {
                $0["state"] as? String == "active"
            }
            let id = try #require(active.first?["id"] as? String)
            #expect(await service.appCall("clients.revoke", ["id": id]) != nil)
            #expect(!FileManager.default.fileExists(atPath: tokenFile.path))
        }
        try await revokeOnly()
        // Chrome's folder gone: no browser on this Mac has the extension on any more.
        try FileManager.default.removeItem(at: paths.browserRoot.appending(path: "Google"))
        await service.browser.launch(developmentExtension: false, service: service)
        #expect(try await Self.extensionRecords(service).isEmpty)

        try FileManager.default.createDirectory(
            at: paths.browserRoot.appending(path: "Google/Chrome"),
            withIntermediateDirectories: true)
        await service.browser.launch(developmentExtension: true, service: service)
        try await revokeOnly()
        await service.browser.launch(developmentExtension: true, service: service)
        #expect(service.service.activeExtension() != nil)
        #expect(FileManager.default.fileExists(atPath: tokenFile.path))
        await service.stop()
        await library.close()
    }

    /// An app under a temporary folder writes no manifest, leaves one that points elsewhere and
    /// turns no browser on, so it makes no client either.
    @Test func aTransientAppWritesNoManifest() async throws {
        let root = try AppServiceTests.folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let library = try await LibraryHost.open(at: root.appending(path: "T.squurllibrary"))
        let paths = ServicePaths.temporary(in: root, bundle: root.appending(path: "Squurl.app"))
        let chrome = paths.browserRoot.appending(path: "Google/Chrome/NativeMessagingHosts")
        try FileManager.default.createDirectory(at: chrome, withIntermediateDirectories: true)
        let kept = try BrowserSwitch.manifest(
            host: URL(filePath: "/Applications/Squurl.app/Contents/Helpers/SquurlNativeHost"),
            origins: [BrowserExtension.origin(BrowserExtension.developmentID)])
        let manifest = chrome.appending(path: BrowserSwitch.manifestName)
        try kept.write(to: manifest)
        let chromium = paths.browserRoot.appending(path: "Chromium")
        try FileManager.default.createDirectory(at: chromium, withIntermediateDirectories: true)

        let service = try await AppService(
            library: library, paths: paths, developmentExtension: true)
        #expect(try Data(contentsOf: manifest) == kept)
        #expect(
            !FileManager.default.fileExists(
                atPath: chromium.appending(path: "NativeMessagingHosts").path))
        #expect(try await Self.extensionRecords(service).isEmpty)
        #expect(service.service.browsers.list().blocked == .transientPlace)
        await service.stop()
        await library.close()
    }

    /// A support folder from before `browsers.json` (the model on main: an `extension` client and
    /// its token, Chrome's manifest from a development launch, a save queued while the app was
    /// closed): the first launch imports the save while the client can still run it, then removes
    /// the client. No browser is on, so no manifest is written, and the old one is left as it was.
    @Test func anOldFolderImportsItsQueueThenRemovesTheClient() async throws {
        let root = try AppServiceTests.folder()
        defer { try? FileManager.default.removeItem(at: root) }
        var paths = ServicePaths.temporary(in: root, bundle: root.appending(path: "Squurl.app"))
        paths.judgesAppPlace = false
        let old = ClientService(ClientService.Configuration(folder: paths.supportFolder))
        let create =
            #"{"v":1,"id":"o-1","command":"clients.create","params":{"kind":"extension","label":"extension","name":"Browser extension","scopes":["read","add"],"setup":"extension"}}"#
        let made = try AppServiceTests.object(
            await old.handle(Data(create.utf8), caller: .app(id: ClientID.generate())))
        #expect(made["status"] as? String == "ok")
        let manifest = paths.browserRoot.appending(
            path: "Google/Chrome/NativeMessagingHosts/\(BrowserSwitch.manifestName)")
        try FileManager.default.createDirectory(
            at: manifest.deletingLastPathComponent(), withIntermediateDirectories: true)
        let written = try BrowserSwitch.manifest(
            host: paths.nativeHost,
            origins: [BrowserExtension.origin(BrowserExtension.developmentID)])
        try BrowserSwitch.writeAtomically(written, to: manifest, mode: 0o644)
        let spool = Spool(root: paths.inbox)
        let note: API.JSONValue = .object(["kind": .string("note"), "text": .string("queued")])
        let entry = try spool.write(
            SpoolDraft(request: "items.add", params: .object(["inputs": .array([note])])))

        let library = try await LibraryHost.open(at: root.appending(path: "T.squurllibrary"))
        let service = try await AppService(
            library: library, paths: paths, developmentExtension: false)
        #expect(try spool.waiting().isEmpty)
        let failed = try AppServiceTests.object(
            await service.handleAppRequest(
                Data(#"{"v":1,"id":"t-2","command":"inbox.failed","params":{}}"#.utf8)))
        #expect(((failed["result"] as? [String: Any])?["entries"] as? [Any])?.isEmpty == true)
        let imported = try String(
            contentsOf: paths.inbox.appending(path: "imported.log"), encoding: .utf8)
        #expect(imported.contains(entry))
        #expect(try await Self.extensionRecords(service).isEmpty)
        #expect(
            !FileManager.default.fileExists(
                atPath: paths.supportFolder.appending(path: "credentials/extension.token").path))
        #expect(
            !FileManager.default.fileExists(
                atPath: paths.supportFolder.appending(path: "credentials/browsers.json").path))
        #expect(try Data(contentsOf: manifest) == written)
        await service.stop()
        await library.close()
    }

    /// The place is judged by `AppPlace.transient` (SquurlIPCTests); the log keeps its words.
    @Test func theLogNamesEachPlaceAsBefore() {
        #expect(
            API.TransientPlace.allCases.map(BrowserExtension.words) == [
                "translocated", "in a temporary folder", "on a read-only disk image",
            ])
        #expect(AppPlace.transient(URL(filePath: "/tmp/Squurl.app/Contents/Helpers")) == .temporary)
    }
}
