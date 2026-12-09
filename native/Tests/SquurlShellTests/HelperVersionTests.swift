import Foundation
import SquurlIPC
import SquurlModels
import Testing

@testable import SquurlShell

/// The command line, the MCP helper and the native host ship inside the app, so the Core API
/// version a helper names in `hello` is information only: a helper that names another is served
/// (docs/compatibility.md). Temporary folders only.
@Suite(.serialized) struct HelperVersionTests {
    @Test(arguments: ["0.1.0", "99.0.0", nil] as [String?])
    func aHelperNamingAnotherAPIVersionIsServed(_ apiVersion: String?) async throws {
        let root = try AppServiceTests.folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let library = try await LibraryHost.open(at: root.appending(path: "T.squurllibrary"))
        var paths = ServicePaths.temporary(in: root, bundle: root.appending(path: "Squurl.app"))
        paths.judgesAppPlace = false
        let service = try await AppService(
            library: library, paths: paths, developmentExtension: false)
        let create =
            #"{"v":1,"id":"c-1","command":"clients.create","params":{"kind":"cli","label":"t-cli","name":"T","scopes":["read"],"setup":"manual"}}"#
        let made = try AppServiceTests.object(
            await service.service.handle(Data(create.utf8), caller: .app(id: ClientID.generate())))
        #expect(made["status"] as? String == "ok")
        let token = try String(
            contentsOf: paths.supportFolder.appending(path: "credentials/t-cli.token"),
            encoding: .utf8
        ).trimmingCharacters(in: .whitespacesAndNewlines)
        let client = try await SocketClient.connect(
            location: paths.socket,
            hello: SocketHello(
                apiVersion: apiVersion, kind: .cli, label: "t-cli", name: "T", token: token),
            timeout: .seconds(10))
        #expect(client.welcome.apiVersion == API.version)
        let reply = try AppServiceTests.object(
            try await client.request(
                Data(#"{"v":1,"id":"i-1","command":"library.info","params":{}}"#.utf8)))
        #expect(reply["status"] as? String == "ok")
        client.close()
        await service.stop()
        await library.close()
    }
}
