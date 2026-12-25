import Foundation
import SquurlCore
import SquurlIPC
import SquurlModels
import Testing

@testable import SquurlShell

/// What an agent on the real socket gets when the person pauses it, revokes it or takes its reading
/// away while its contact sheets are being drawn, one after another. Temporary folders only.
@Suite(.serialized) struct ContactSheetConsentTests {
    @Test(arguments: ["pause", "revoke", "no reading"])
    func whatThePersonTakesAwayWhileSheetsAreDrawn(_ how: String) async throws {
        let root = try AppServiceTests.folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let library = try await LibraryHost.open(at: root.appending(path: "T.squurllibrary"))
        let paths = ServicePaths.temporary(in: root, bundle: root.appending(path: "Squurl.app"))
        let service = try await AppService(
            library: library, paths: paths, developmentExtension: false)
        let app = try await library.openAppSession()
        let notes = (1...50).map {
            ["kind": "note", "text": String(repeating: "note \($0) ", count: 90)]
        }
        _ = await app.handle(
            try JSONSerialization.data(withJSONObject: [
                "v": 1, "id": "a", "command": "items.add", "params": ["inputs": notes],
            ]))

        _ = try #require(await service.appCall("clients.setAccess", ["agentAccess": true]))
        var events = service.events.listen().stream.makeAsyncIterator()
        let location = paths.socket
        let connecting = Task {
            try await SocketClient.connect(
                location: location,
                hello: SocketHello(kind: .agent, label: "t-agent", name: "T"),
                timeout: .seconds(10),
                pair: Data(
                    #"{"control":"pair","kind":"agent","label":"t-agent","name":"T","scopes":["read","add"]}"#
                        .utf8), pairingTimeout: .seconds(20))
        }
        var request: String?
        while request == nil {
            let event = try BoardPictureConsentTests.object(await events.next())
            request = (event["request"] as? [String: Any])?["requestId"] as? String
        }
        let requestID = try #require(request)
        _ = try #require(
            await service.appCall(
                "clients.answerPairing", ["requestId": requestID, "allow": true]))
        let client = try await connecting.value
        let id = client.welcome.client.id

        // One is drawn, and the others wait behind it.
        let count = 8
        let answers = await withTaskGroup(of: (Int, String).self) { group in
            for number in 0..<count {
                group.addTask {
                    do {
                        let line = try await client.request(
                            Data(
                                #"{"v":1,"id":"s\#(number)","command":"items.sheet","params":{"maxSide":4096}}"#
                                    .utf8))
                        return (number, String(decoding: line, as: UTF8.self))
                    } catch { return (number, "closed: \(error)") }
                }
            }
            var got: [String] = []
            while let (_, answer) = await group.next() {
                got.append(answer)
                guard got.count == 1 else { continue }
                switch how {
                case "pause":
                    _ = await service.appCall("clients.setPaused", ["id": id, "paused": true])
                case "revoke": _ = await service.appCall("clients.revoke", ["id": id])
                default: _ = await service.appCall("clients.update", ["id": id, "scopes": ["add"]])
                }
            }
            return got
        }
        #expect(answers.first?.contains(#""path""#) == true, "\(answers.first ?? "")")
        let given = answers.count { $0.contains(#""status":"ok""#) }
        #expect(given < count, "\(how): the ones in line were still drawn")
        for answer in answers where !answer.contains(#""status":"ok""#) {
            #expect(!answer.contains("pictures") && !answer.contains(#""entries""#), "\(how)")
        }
        // Nothing lies about that nobody was given: at most the one that was done just then.
        let folder = library.core.store.package.root.appending(path: "tmp/pictures")
        let files = try FileManager.default.contentsOfDirectory(atPath: folder.path)
        #expect(files.count <= given + 1, "\(how): \(files.count) files for \(given) answers")
        let mode = try FileManager.default.attributesOfItem(atPath: folder.path)[.posixPermissions]
        #expect(mode as? Int == 0o700, "nobody else on this Mac reads it")
        await service.stop()
        await library.close()
        #expect(!FileManager.default.fileExists(atPath: folder.path) || Self.isEmpty(folder))
    }

    private static func isEmpty(_ folder: URL) -> Bool {
        (try? FileManager.default.contentsOfDirectory(atPath: folder.path))?.isEmpty ?? true
    }
}
