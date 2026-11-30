import Darwin
import Foundation
import SquurlIPC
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
        let replies = try AppServiceTests.exchange(
            paths.socket.primarySocket,
            [
                #"{"control":"hello","protocol":1,"apiVersion":"0.5.0","client":{"kind":"cli","label":"t-cli","name":"T"},"events":[]}"#
            ])
        #expect(replies.first?.contains(#""canRequest":true"#) == true)
        await service.stop()
        #expect(!FileManager.default.fileExists(atPath: paths.socket.primarySocket))
        await library.close()
    }

    /// With the switch off and no other origin allowed, launch removes the `extension` client and
    /// its token through the registry's own commands; switching it on again makes fresh ones.
    @Test func theExtensionsCredentialGoesWhenTheSwitchIsOff() async throws {
        let root = try AppServiceTests.folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let library = try await LibraryHost.open(at: root.appending(path: "T.squurllibrary"))
        let paths = ServicePaths.temporary(in: root, bundle: root.appending(path: "Squurl.app"))
        let tokenFile = paths.supportFolder.appending(path: "credentials/extension.token")
        // One service, its launch step run again as the next launch runs it: a stopped service
        // keeps the instance lock until the process ends.
        let service = try await AppService(
            library: library, paths: paths, developmentExtension: true)
        var first = true
        func launch(_ development: Bool) async throws -> (ids: [String], token: Data?) {
            if !first {
                await service.browser.launch(developmentExtension: development, service: service)
            }
            first = false
            let ids = try await Self.extensionRecords(service).compactMap { $0["id"] as? String }
            return (ids, try? Data(contentsOf: tokenFile))
        }
        let on = try await launch(true)
        #expect(on.ids.count == 1)
        #expect(on.token != nil)
        let off = try await launch(false)
        #expect(off.ids.isEmpty)
        #expect(off.token == nil)
        #expect(!FileManager.default.fileExists(atPath: paths.originsFile.path))
        let again = try await launch(true)
        #expect(again.ids.count == 1)
        #expect(again.token != nil)
        #expect(again.ids != on.ids)
        #expect(again.token != on.token)
        await service.stop()
        await library.close()
    }

    /// A quit between the revoke and the remove leaves a revoked record: the next launch with the
    /// switch off removes it, and one with the switch on still makes a working client.
    @Test func aRevokeLeftHalfDoneIsFinished() async throws {
        let root = try AppServiceTests.folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let library = try await LibraryHost.open(at: root.appending(path: "T.squurllibrary"))
        let paths = ServicePaths.temporary(in: root, bundle: root.appending(path: "Squurl.app"))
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
        await service.browser.launch(developmentExtension: false, service: service)
        #expect(try await Self.extensionRecords(service).isEmpty)

        await service.browser.launch(developmentExtension: true, service: service)
        try await revokeOnly()
        await service.browser.launch(developmentExtension: true, service: service)
        #expect(await service.browser.isOn(service))
        #expect(FileManager.default.fileExists(atPath: tokenFile.path))
        await service.stop()
        await library.close()
    }

    /// An app under a temporary folder writes no manifest and leaves one that points elsewhere.
    @Test func aTransientAppWritesNoManifest() async throws {
        let root = try AppServiceTests.folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let library = try await LibraryHost.open(at: root.appending(path: "T.squurllibrary"))
        let paths = ServicePaths.temporary(in: root, bundle: root.appending(path: "Squurl.app"))
        let chrome = paths.browserRoot.appending(path: "Google/Chrome/NativeMessagingHosts")
        try FileManager.default.createDirectory(at: chrome, withIntermediateDirectories: true)
        let kept = try BrowserExtension.manifest(
            host: URL(filePath: "/Applications/Squurl.app/Contents/Helpers/SquurlNativeHost"),
            origins: [BrowserExtension.origin(BrowserExtension.developmentID)])
        let manifest = chrome.appending(path: BrowserExtension.manifestName)
        try kept.write(to: manifest)
        let chromium = paths.browserRoot.appending(path: "Chromium")
        try FileManager.default.createDirectory(at: chromium, withIntermediateDirectories: true)

        let service = try await AppService(
            library: library, paths: paths, developmentExtension: true)
        #expect(try Data(contentsOf: manifest) == kept)
        #expect(
            !FileManager.default.fileExists(
                atPath: chromium.appending(path: "NativeMessagingHosts").path))
        // The client is still made: only the manifests wait for an app that stays put.
        #expect(try await Self.extensionRecords(service).count == 1)
        await service.stop()
        await library.close()
    }

    @Test func theAppsPlaceIsJudged() {
        let temporary = FileManager.default.temporaryDirectory.path(percentEncoded: false)
        let transient = [
            "/private/var/folders/ab/cdef/T/AppTranslocation/0A1B/d/Squurl.app/Contents/Helpers",
            "/var/folders/ab/cdef/T/Squurl.app/Contents/Helpers",
            "/tmp/Squurl.app/Contents/Helpers",
            "/private/tmp/x/Squurl.app/Contents/Helpers",
            temporary + "x/Squurl.app/Contents/Helpers",
        ]
        for path in transient {
            #expect(BrowserExtension.transientPlace(of: URL(filePath: path)) != nil, "\(path)")
        }
        for path in [
            "/Applications/Squurl.app/Contents/Helpers",
            "/Users/Shared/Apps/Squurl.app/Contents/Helpers",
            "/Volumes/NoSuchVolume/Squurl.app/Contents/Helpers",
        ] {
            #expect(BrowserExtension.transientPlace(of: URL(filePath: path)) == nil, "\(path)")
        }
    }
}
