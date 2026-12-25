import Foundation
import SquurlIPC
import SquurlModels
import SquurlStore
import Testing

@testable import SquurlShell

/// A library that cannot be opened: the open is logged with its reason, and the socket is still
/// served, with `hello` refused `library_closed` (docs/protocols/socket.md). Temporary folders only.
@Suite(.serialized) struct LibraryOpenFailureTests {
    /// A library whose `snapshots` folder is a link to a folder beside it.
    static func linkedLibrary(in root: URL) async throws -> URL {
        let url = root.appending(path: "T.squurllibrary", directoryHint: .isDirectory)
        await (try LibraryHost.open(at: url)).close()
        let outside = root.appending(path: "outside", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: outside, withIntermediateDirectories: true)
        let snapshots = url.appending(path: "snapshots", directoryHint: .notDirectory)
        try FileManager.default.removeItem(at: snapshots)
        try FileManager.default.createSymbolicLink(at: snapshots, withDestinationURL: outside)
        return url
    }

    @Test func aFailedOpenIsServedAndHelloIsRefusedLibraryClosed() async throws {
        let root = try AppServiceTests.folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let url = try await Self.linkedLibrary(in: root)
        let library = AppLibrary.test(at: url)
        var paths = ServicePaths.temporary(in: root, bundle: root.appending(path: "Squurl.app"))
        paths.judgesAppPlace = false
        let service = try #require(
            await AppService.start(library: library, paths: paths, developmentExtension: true)
                .value)
        #expect(await library.failure() as? StoreError == .unsafeFolder("snapshots"))
        #expect(service.importer == nil)
        #expect(FileManager.default.fileExists(atPath: paths.socket.primarySocket))

        // A paired client gets as far as `hello`, which is refused `library_closed`.
        let create =
            #"{"v":1,"id":"c-1","command":"clients.create","params":{"kind":"cli","label":"t-cli","name":"T","scopes":["read"],"setup":"manual"}}"#
        let made = try AppServiceTests.object(
            await service.service.handle(Data(create.utf8), caller: .app(id: ClientID.generate())))
        #expect(made["status"] as? String == "ok")
        let token = try String(
            contentsOf: paths.supportFolder.appending(path: "credentials/t-cli.token"),
            encoding: .utf8
        ).trimmingCharacters(in: .whitespacesAndNewlines)
        do {
            _ = try await SocketClient.connect(
                location: paths.socket,
                hello: SocketHello(kind: .cli, label: "t-cli", name: "T", token: token),
                timeout: .seconds(10))
            Issue.record("hello was accepted with no library open")
        } catch {
            #expect(error.reason == "library_closed")
        }

        // The page's commands about this Mac are answered; those about the library say why not.
        let connection = CoreConnection(library: library, service: Task { service })
        func ask(_ command: String) async throws -> [String: Any] {
            try AppServiceTests.object(
                Data(
                    await connection.handle(
                        #"{"v":1,"id":"t-1","command":"\#(command)","params":{}}"#
                    ).utf8))
        }
        let clients = try await ask("clients.list")["result"] as? [String: Any]
        #expect((clients?["clients"] as? [Any])?.count == 1)
        let place = try await ask("place.get")["result"] as? [String: Any]
        #expect((place?["place"] as? [String: Any])?["state"] as? String == "failed")
        let reply = try await ask("library.info")
        let answer = reply["error"] as? [String: Any]
        #expect(answer?["code"] as? String == "INTERNAL")
        #expect(
            answer?["message"] as? String
                == LibraryOpenFailure(StoreError.unsafeFolder("snapshots")).sentence)
        #expect(reply["id"] as? String == "t-1")

        // The browser extension did not start: not even the development origin was written.
        #expect(!FileManager.default.fileExists(atPath: paths.originsFile.path))
        await service.stop()
        #expect(!FileManager.default.fileExists(atPath: paths.socket.primarySocket))
        for await _ in service.events.listen().stream {}  // ends: nothing is left serving the page
    }

    /// The log line's public half: the step, and a reason that holds no path.
    @Test func theFailedOpenIsLoggedWithItsStepAndReason() {
        let linked = LibraryHost.openFailure(StoreError.unsafeFolder("derived"), creating: false)
        #expect(linked.step == "opening it")
        #expect(linked.reason == "the derived folder is a symbolic link")
        let file = LibraryHost.openFailure(StoreError.folderIsAFile("snapshots"), creating: false)
        #expect(file.reason == "there is a file where the snapshots folder should be")
        let unusable = LibraryHost.openFailure(
            StoreError.folderNotUsable("originals"), creating: false)
        #expect(unusable.reason == "Squurl cannot read and write the originals folder")
        let other = LibraryHost.openFailure(
            StoreError.notALibrary("/private/secret"), creating: false)
        #expect(other.reason == "notALibrary")
        let cocoa = LibraryHost.openFailure(CocoaError(.fileWriteNoPermission), creating: true)
        #expect(cocoa.step == "creating it")
        #expect(cocoa.reason == "NSCocoaErrorDomain 513")
    }
}
