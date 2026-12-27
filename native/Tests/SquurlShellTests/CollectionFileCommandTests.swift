import AppKit
import SquurlModels
import Synchronization
import Testing
import WebKit

@testable import SquurlShell

/// A collection's file on its way out of the window: stand-ins for the core, the panel and the picker,
/// and files in a temporary folder.
@MainActor @Suite struct CollectionFileCommandTests {
    let dir: TempDir
    let native: NativeCommands
    let core = FakeCore()
    let id = CollectionID.generate().rawValue

    final class FakeCore: Sendable {
        let asked = Mutex<[API.CollectionsSaveFileParams]>([])
        let refuses = Mutex<String?>(nil)

        func answer(_ command: String, _ payload: String) async throws -> String {
            #expect(command == CoreConnection.requestCommand)
            let request = try APICoders.decoder().decode(
                API.RequestEnvelope<API.CollectionsSaveFileParams>.self, from: Data(payload.utf8))
            #expect(request.command == "collections.saveFile")
            asked.withLock { $0.append(request.params) }
            if let reason = refuses.withLock({ $0 }) {
                return """
                    {"status":"error","id":"x","error":{"code":"CONFLICT","message":"no",
                     "details":{"reason":"\(reason)"}}}
                    """
            }
            try Data("a file".utf8).write(to: URL(filePath: request.params.path))
            let result = API.CollectionsSaveFileResult(
                path: request.params.path, items: 3, byteSize: 6,
                leftOut: .init(hidden: 1, missing: 0, otherKinds: 0, places: 2), unchecked: 4)
            let reply = API.ResponseEnvelope.ok(API.ResponseOk(id: request.id, result: result))
            return String(decoding: try APICoders.encoder().encode(reply), as: UTF8.self)
        }
    }

    init() throws {
        dir = try TempDir()
        try dir.write("saved/here", Data())
        native = NativeCommands(
            webView: ShellWebView(frame: .zero, configuration: WKWebViewConfiguration()),
            resolver: MapResolver([:]), effects: FakeHostEffects())
        native.core = { [core] in try await core.answer($0, $1) }
        native.collectionFiles = CollectionFileDesk(root: dir.url.appending(path: "out"))
        native.collectionFiles.make = { [core] in
            try await $0.made(by: { try await core.answer($0, $1) })
        }
        native.askWhere = { _, _ in
            Issue.record("a panel was asked for")
            return nil
        }
    }

    private func file(_ version: String = "1", name: String = "Smart ring") -> String {
        """
        {"id":"\(id)","name":"\(name)","notes":true,"details":false,"descriptions":false,"places":false,"version":"\(version)"}
        """
    }
    private func answer(_ text: String) throws -> [String: Any] {
        try #require(try JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any])
    }
    private var made: [String] {
        let out = dir.url.appending(path: "out")
        let found = FileManager.default.enumerator(at: out, includingPropertiesForKeys: nil)
        return (found?.allObjects as? [URL] ?? []).filter { !$0.hasDirectoryPath }
            .map(\.lastPathComponent).sorted()
    }

    @Test func theCoreWritesItWhereThePersonSays() async throws {
        let place = dir.url.appending(path: "saved/Theirs.squurl")
        native.askWhere = { name, _ in
            #expect(name == "Smart ring.squurl")
            return place
        }
        let said = try answer(try await native.saveCollectionFile(file()))
        #expect(said["done"] as? Bool == true)
        let of = try #require(said["file"] as? [String: Any])
        #expect(of["items"] as? Int == 3 && of["unchecked"] as? Int == 4)
        #expect(of["path"] as? String == "/", "the page hears of no path")
        let asked = try #require(core.asked.withLock { $0.first })
        #expect(asked.path == place.path && asked.notes == true && asked.places == false)
        #expect(asked.replace == true, "the save panel has asked about one that is there")
        #expect(FileManager.default.fileExists(atPath: place.path))
        #expect(made.isEmpty, "nothing is written twice")
    }

    @Test func decidedAgainstNothingIsWritten() async throws {
        native.askWhere = { _, _ in nil }
        let said = try answer(try await native.saveCollectionFile(file()))
        #expect(said["done"] as? Bool == false && said["refused"] == nil)
        #expect(core.asked.withLock { $0.isEmpty })
    }

    @Test func whatTheCoreRefusesIsSaidByItsReason() async throws {
        core.refuses.withLock { $0 = "no_room" }
        native.askWhere = { [dir] _, _ in dir.url.appending(path: "saved/A.squurl") }
        for said in [
            try answer(try await native.saveCollectionFile(file())),
            try answer(try await native.readyCollectionFile(file())),
        ] {
            #expect(said["done"] as? Bool == false && said["refused"] as? String == "no_room")
        }
        // The next to ask tries again.
        core.refuses.withLock { $0 = nil }
        #expect(try answer(try await native.readyCollectionFile(file()))["file"] != nil)
    }

    @Test func oneFileServesUntilTheCollectionIsAnother() async throws {
        for _ in 0..<2 { _ = try await native.readyCollectionFile(file()) }
        #expect(core.asked.withLock { $0.count } == 1)
        #expect(made == ["Smart ring.squurl"])
        _ = try await native.readyCollectionFile(file("2", name: "../\\u202Eevil"))
        #expect(core.asked.withLock { $0.count } == 2)
        #expect(core.asked.withLock { $0.last?.replace } == false)
        // The panel closes: what nobody took goes.
        _ = try await native.readyCollectionFile("null")
        for _ in 0..<200 where !made.isEmpty { try await Task.sleep(for: .milliseconds(10)) }
        #expect(made.isEmpty)
    }

    @Test func whatNoPageOfOursSendsIsRefused() async throws {
        for payload in [
            #"{"id":"x","name":"a","notes":true,"details":false,"descriptions":false,"places":false,"version":"1"}"#,
            #"{"id":"\#(id)"}"#, "[]",
        ] {
            await #expect(throws: BridgeError.self) {
                _ = try await native.readyCollectionFile(payload)
            }
        }
    }
}
