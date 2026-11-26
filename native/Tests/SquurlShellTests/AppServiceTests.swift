import Foundation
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
            library: library, paths: paths, developmentExtension: true, emit: { _ in })

        // A second copy does not take the socket.
        await #expect(throws: (any Error).self) {
            _ = try await AppService(
                library: library, paths: paths, developmentExtension: false, emit: { _ in })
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
