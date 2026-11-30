import Foundation
import SquurlIPC
import Testing

@testable import SquurlShell

/// The app's service on temporary folders only: never the real support folder or browsers.
@Suite(.serialized) struct AppServiceTests {
    static func folder() throws -> URL {
        let url = FileManager.default.temporaryDirectory.appending(
            path: "sqt\(UUID().uuidString.prefix(6))", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }

    @Test func servesOnceAndAnswersThePageThroughTheSameService() async throws {
        let root = try Self.folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let library = try await LibraryHost.open(at: root.appending(path: "T.squurllibrary"))
        let paths = ServicePaths.temporary(in: root, bundle: root.appending(path: "Squurl.app"))
        let service = try await AppService(
            library: library, paths: paths, developmentExtension: true)

        // A second copy does not take the socket.
        await #expect(throws: (any Error).self) {
            _ = try await AppService(
                library: library, paths: paths, developmentExtension: false)
        }

        // The page's clients.list reaches the service and shows the extension client it made.
        let connection = CoreConnection(
            session: Task { try await library.openAppSession() }, service: Task { service })
        let reply = await connection.handle(
            #"{"v":1,"id":"t-1","command":"clients.list","params":{}}"#)
        let object = try #require(
            try JSONSerialization.jsonObject(with: Data(reply.utf8)) as? [String: Any])
        let clients = (object["result"] as? [String: Any])?["clients"] as? [[String: Any]]
        #expect(clients?.map { $0["label"] as? String } == ["extension"])
        #expect(
            FileManager.default.fileExists(
                atPath: paths.supportFolder.appending(path: "credentials/extension.token").path))

        // The manifest points at the bundled host and lists exactly the allowed origins.
        let manifest = try #require(
            try JSONSerialization.jsonObject(
                with: Data(
                    contentsOf: paths.browserRoot.appending(
                        path: "Google/Chrome/NativeMessagingHosts/com.squurl.host.json")))
                as? [String: Any])
        #expect(manifest["path"] as? String == paths.nativeHost.path(percentEncoded: false))
        #expect(
            manifest["allowed_origins"] as? [String]
                == ["chrome-extension://kgeiakilgojlhohfecjofdodmhpgbmaf/"])
        // No manifest for a browser that is not installed.
        #expect(
            !FileManager.default.fileExists(
                atPath: paths.browserRoot.appending(path: "Chromium").path))

        await service.stop()
        #expect(!FileManager.default.fileExists(atPath: paths.socket.primarySocket))
        await library.close()
    }

    /// A pairing request reaches the page's event stream, then its resolution, in that order;
    /// the page approves through the same service; the setup text names the bundled helper.
    static func object(_ data: Data?) throws -> [String: Any] {
        try #require(try JSONSerialization.jsonObject(with: data ?? Data()) as? [String: Any])
    }

    @Test func pairingEventsReachThePageInOrder() async throws {
        let root = try Self.folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let library = try await LibraryHost.open(at: root.appending(path: "T.squurllibrary"))
        let paths = ServicePaths.temporary(in: root, bundle: root.appending(path: "Squurl.app"))
        let service = try await AppService(
            library: library, paths: paths, developmentExtension: false)
        let connection = CoreConnection(
            session: Task { try await library.openAppSession() }, service: Task { service })
        var events = service.events.makeAsyncIterator()

        let connecting = Task { () -> Bool in
            let pair = Data(
                #"{"control":"pair","kind":"cli","label":"t-cli","name":"T","scopes":["read"]}"#
                    .utf8)
            return
                (try? await SocketClient.connect(
                    location: paths.socket,
                    hello: SocketHello(kind: .cli, label: "t-cli", name: "T"),
                    timeout: .seconds(10), pair: pair, pairingTimeout: .seconds(20))) != nil
        }
        let requested = try Self.object(await events.next())
        #expect(requested["event"] as? String == "client.pairingRequested")
        let requestId = try #require(
            (requested["request"] as? [String: Any])?["requestId"] as? String)
        let answer = await connection.handle(
            #"{"v":1,"id":"t-2","command":"clients.answerPairing","params":{"requestId":"\#(requestId)","allow":true}}"#
        )
        #expect(answer.contains(#""status":"ok""#))
        let resolved = try Self.object(await events.next())
        #expect(resolved["event"] as? String == "client.pairingResolved")
        #expect(resolved["outcome"] as? String == "approved")
        #expect(await connecting.value)

        let setup = await connection.handle(
            #"{"v":1,"id":"t-3","command":"clients.setupText","params":{"setup":"claude_code"}}"#)
        #expect(setup.contains(paths.helper.path(percentEncoded: false)))

        await service.stop()
        await library.close()
    }

    @Test func theDevelopmentOriginComesOffWhenTheSwitchIsUnset() async throws {
        let root = try Self.folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let paths = ServicePaths.temporary(in: root)
        let browser = BrowserExtension(paths: paths)
        let dev = BrowserExtension.origin(BrowserExtension.developmentID)
        try browser.writeList([dev])
        #expect(BrowserExtension.readList(paths.originsFile) == [dev])
        let mode =
            try FileManager.default.attributesOfItem(atPath: paths.originsFile.path)[
                .posixPermissions] as? Int
        #expect(mode == 0o600)
        try browser.writeList([])
        #expect(!FileManager.default.fileExists(atPath: paths.originsFile.path))
    }

    @Test func aMalformedListCountsAsEmpty() throws {
        let root = try Self.folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let file = root.appending(path: "list.json")
        for body in [
            #"{"v":1,"origins":["chrome-extension://KGEIAKILGOJLHOHFECJOFDODMHPGBMAF/"]}"#,
            #"{"v":2,"origins":[]}"#,
            #"{"v":true,"origins":["chrome-extension://kgeiakilgojlhohfecjofdodmhpgbmaf/"]}"#,
            #"{"v":1,"origins":[],"x":1}"#,
            #"{"v":1,"origins":["https://example.com/"]}"#,
        ] {
            try Data(body.utf8).write(to: file)
            #expect(BrowserExtension.readList(file).isEmpty, "\(body)")
        }
    }
}
