import Foundation
import SquurlCore
import SquurlIPC
import SquurlModels
import Synchronization
import Testing

@testable import SquurlShell

/// What an agent on the real socket gets when the person pauses it, revokes
/// it or turns agents off while its board is being drawn. Temporary folders only.
@Suite(.serialized) struct BoardPictureConsentTests {
    /// Draws when it is let go, and says whether it was told to stop.
    final class SlowArtist: BoardArtist {
        let begun = AsyncStream.makeStream(of: URL.self)
        let go = AsyncStream.makeStream(of: Void.self)
        let cancelled = Mutex(false)

        func drawMovie(
            _ sheet: BoardSheet, to file: URL, drawn: @escaping @Sendable (MovieDrawn) -> Void
        ) async throws -> DrawnMovie { throw BoardArtistError.failed("makes no movie") }

        func drawPages(
            _ sheet: BoardSheet, title: String, to file: URL,
            drawn: @escaping @Sendable (PagesDrawn) -> Void
        ) async throws -> DrawnPages { throw BoardArtistError.failed("makes no PDF") }

        func draw(_ sheet: BoardSheet, to file: URL, person: Bool) async throws -> DrawnBoard {
            begun.continuation.yield(file)
            var first = go.stream.makeAsyncIterator()
            _ = await first.next()
            cancelled.withLock { $0 = Task.isCancelled }
            try Data("a picture".utf8).write(to: file)
            return DrawnBoard(width: 300, height: 200, scale: 0.5)
        }
    }

    static func object(_ data: Data?) throws -> [String: Any] {
        try #require(try JSONSerialization.jsonObject(with: data ?? Data()) as? [String: Any])
    }

    @Test(arguments: ["nothing", "pause one", "pause all", "revoke", "off", "no boards"])
    func whatThePersonTakesAwayWhileABoardIsDrawn(_ how: String) async throws {
        let root = try AppServiceTests.folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let library = try await LibraryHost.open(at: root.appending(path: "T.squurllibrary"))
        let artist = SlowArtist()
        library.core.draws(with: artist)
        let paths = ServicePaths.temporary(in: root, bundle: root.appending(path: "Squurl.app"))
        let service = try await AppService(
            library: library, paths: paths, developmentExtension: false)
        let app = try await library.openAppSession()
        func ask(_ command: String, _ params: [String: Any]) async throws -> [String: Any] {
            let body: [String: Any] = ["v": 1, "id": "a", "command": command, "params": params]
            let answer = try Self.object(
                await app.handle(JSONSerialization.data(withJSONObject: body)))
            return try #require(answer["result"] as? [String: Any], "\(answer)")
        }
        let made = try await ask("boards.create", ["name": "Indigo"])
        let board = try #require((made["board"] as? [String: Any])?["id"] as? String)
        _ = try await ask(
            "boards.applyOps",
            [
                "id": board,
                "ops": [
                    [
                        "op": "add",
                        "node": ["x": 0, "y": 0, "w": 10, "h": 10, "color": ["color": "#112233"]],
                    ]
                ],
            ])

        _ = try #require(await service.appCall("clients.setAccess", ["agentAccess": true]))
        var events = service.events.listen().stream.makeAsyncIterator()
        let location = paths.socket
        let connecting = Task {
            try await SocketClient.connect(
                location: location,
                hello: SocketHello(kind: .agent, label: "t-agent", name: "T"),
                timeout: .seconds(10),
                pair: Data(
                    #"{"control":"pair","kind":"agent","label":"t-agent","name":"T","scopes":["read","add","organize","canvas"]}"#
                        .utf8), pairingTimeout: .seconds(20))
        }
        var request: String?
        while request == nil {
            let event = try Self.object(await events.next())
            request = (event["request"] as? [String: Any])?["requestId"] as? String
        }
        let requestID = try #require(request)
        _ = try #require(
            await service.appCall(
                "clients.answerPairing", ["requestId": requestID, "allow": true]))
        let client = try await connecting.value
        let id = client.welcome.client.id

        let asked = Task { () -> String in
            do {
                let line = try await client.request(
                    Data(
                        #"{"v":1,"id":"p","command":"boards.picture","params":{"id":"\#(board)"}}"#
                            .utf8))
                return String(decoding: line, as: UTF8.self)
            } catch { return "closed: \(error)" }
        }
        var begun = artist.begun.stream.makeAsyncIterator()
        let file = try #require(await begun.next())

        switch how {
        case "pause one":
            _ = try #require(
                await service.appCall("clients.setPaused", ["id": id, "paused": true]))
        case "pause all":
            _ = try #require(await service.appCall("clients.setAccess", ["agentsPaused": true]))
        case "revoke": _ = try #require(await service.appCall("clients.revoke", ["id": id]))
        case "off":
            _ = try #require(await service.appCall("clients.setAccess", ["agentAccess": false]))
        case "no boards":
            _ = await service.appCall("clients.update", ["id": id, "scopes": ["add"]])
        default: break
        }
        // What the person has just done reached the agent before the picture was drawn.
        try await Task.sleep(for: .milliseconds(200))
        artist.go.continuation.yield()
        let answer = await asked.value
        try await Task.sleep(for: .milliseconds(200))
        let there = FileManager.default.fileExists(atPath: file.path)
        if how == "nothing" {
            #expect(answer.contains(#""path""#) && there)
        } else {
            #expect(!answer.contains(#""status":"ok""#), "\(how): got its picture")
            #expect(!answer.contains(#""path""#), "\(how): got a path")
            #expect(!there, "\(how): the picture stays on the disk")
        }
        await service.stop()
        await library.close()
    }
}
