import Foundation
import GRDB
import SquurlIngest
import SquurlModels
import SquurlStore
import SquurlTestKit
import Synchronization
import Testing

@testable import SquurlCore

/// Doors that are shut to whoever is not the person: found shut, and held so.
@Suite struct DoorTests {
    static let kinds: [API.ClientKind] = [.agent, .extension, .phone, .cli]

    /// What each command of the core asks of a client, written down here a second time: whoever makes
    /// one ask for less has to say so in this place too.
    static let needed: [String: API.Scope] = {
        let lists: [(API.Scope, String)] = [
            (
                .read,
                """
                library.info library.colors items.query items.get items.media items.sheet items.imageText
                items.partColors items.subjects items.cutout items.pages items.pageText items.matches items.similar items.likePicture items.runs
                items.stopPictures
                collections.list collections.fileFacts collections.saveFile tags.list searches.list
                boards.list boards.get boards.picture boards.pdf boards.movie boards.loops moves.look
                moves.list moves.files view.set view.get history.list sync.changes
                """
            ),
            (.add, "items.add items.amendSave sync.upsert"),
            (.settings, "collections.hide collections.saveHere collections.unhide"),
            (
                .organize,
                """
                items.update items.fetchPicture items.trash items.restore items.hide items.unhide
                collections.create collections.update collections.delete collections.addItems
                collections.reorder collections.removeItems tags.add tags.remove tags.rename tags.update
                tags.delete details.add details.update details.remove descriptions.write
                descriptions.removeAll searches.create searches.update
                searches.reorder searches.delete moves.start moves.stop history.undo
                """
            ),
            (.destroy, "items.deleteForever items.emptyTrash boards.deleteForever"),
            (
                .canvas,
                """
                boards.create boards.update boards.trash boards.restore boards.applyOps boards.addItems
                boards.arrange
                """
            ),
        ]
        var needed: [String: API.Scope] = [:]
        for (scope, names) in lists {
            for name in names.split(whereSeparator: \.isWhitespace) { needed[String(name)] = scope }
        }
        return needed
    }()

    /// A valid request for each command, with the parameters of the contract's own examples:
    /// `just test-swift` writes them and names the file. An example's envelope names any command.
    static func examples() throws -> [String: Data]? {
        guard let path = ProcessInfo.processInfo.environment["SQUURL_API_PAYLOADS"] else {
            return nil
        }
        var examples: [String: Data] = [:]
        for line in try String(contentsOfFile: path, encoding: .utf8).split(separator: "\n") {
            let parts = line.split(separator: "\t", maxSplits: 1)
            guard parts.count == 2, parts[0].hasPrefix("request:") else { continue }
            let name = String(parts[0].dropFirst("request:".count))
            guard examples[name] == nil,
                var request = try JSONSerialization.jsonObject(with: Data(parts[1].utf8))
                    as? [String: Any]
            else { continue }
            request["command"] = name
            // An example is made at random, and with `force` a command can ask for more than by itself.
            if var params = request["params"] as? [String: Any] {
                params["force"] = nil
                request["params"] = params
            }
            examples[name] = try JSONSerialization.data(withJSONObject: request)
        }
        return examples
    }

    /// All that a client other than the app can be given.
    static let held = Harness.allScopes.filter { $0 != .settings && $0 != .destroy }

    /// Asks each command as a client that has all of these except what the table says it needs, and
    /// returns those that did not refuse for want of exactly that.
    static func open(_ needed: [String: API.Scope], as kind: API.ClientKind, _ h: Harness)
        async throws
        -> Set<String>
    {
        let examples = try #require(try examples())
        var open = Set<String>()
        // One that only the mock answers so far does nothing here for anybody.
        for (command, scope) in needed where Routes.table[command] != nil {
            let session = try await h.session(kind, scopes: held.filter { $0 != scope })
            let answer = try JSONSerialization.jsonObject(
                with: await session.handle(try #require(examples[command], "\(command)")))
            let error = (answer as? [String: Any])?["error"] as? [String: Any]
            let details = error?["details"] as? [String: Any]
            if error?["code"] as? String != "SCOPE_DENIED"
                || details?["scope"] as? String != scope.rawValue
            {
                open.insert(command)
            }
        }
        return open
    }

    /// Whether the examples were written: a bare `swift test` has none.
    static let hasExamples = ProcessInfo.processInfo.environment["SQUURL_API_PAYLOADS"] != nil

    @Test func theTableHoldsEveryCommand() {
        #expect(Set(Self.needed.keys) == Set(API.Commands.all(in: .core).map(\.name)))
        #expect(Set(Routes.table.keys).union(Routes.notYet) == Set(Self.needed.keys))
    }

    @Test(.enabled(if: hasExamples), arguments: kinds)
    func everyCommandNeedsItsScope(_ kind: API.ClientKind) async throws {
        #expect(try await Self.open(Self.needed, as: kind, Harness()) == [])
    }

    /// The sweep above has to notice it when a command asks for less than the table says: with one
    /// scope of each kind written down wrong here, it finds those commands, and them alone.
    @Test(.enabled(if: hasExamples), arguments: kinds)
    func aCommandThatAsksForLessIsNoticed(_ kind: API.ClientKind) async throws {
        let wrong: [String: API.Scope] = [
            "items.query": .organize, "sync.upsert": .organize, "tags.rename": .read,
            "items.deleteForever": .organize, "boards.trash": .read,
        ]
        let needed = Self.needed.merging(wrong) { $1 }
        #expect(try await Self.open(needed, as: kind, Harness()) == Set(wrong.keys))
    }

    /// The person's disk, and what lies on it, whatever a client may do in the library.
    @Test(arguments: [API.ClientKind.agent, .extension, .phone])
    func nobodyElseLooksIntoFolders(_ kind: API.ClientKind) async throws {
        let h = try Harness()
        let session = try await h.session(kind, scopes: [.read, .add, .organize, .canvas])
        let id = "mov_01JD0000000000000000000001"
        let ring = try await h.core.store.createCollection(named: "Ring", parent: nil, color: nil).0
        let out = h.dir.url.appending(path: "Ring.squurl").path
        let calls: [(String, [String: Any])] = [
            ("moves.look", ["paths": [h.dir.url.path]]), ("moves.start", ["id": id]),
            ("moves.stop", ["id": id]), ("moves.list", [:]),
            ("moves.files", ["id": id, "group": "added"]),
            ("collections.fileFacts", ["id": ring.rawValue]),
            ("collections.saveFile", ["id": ring.rawValue, "path": out]),
        ]
        for (command, params) in calls {
            let reply = try await session.send(command, params)
            #expect(reply.code == "SCOPE_DENIED" || reply.code == "INVALID", "\(command)")
            #expect(reply.result.isEmpty, "\(command)")
        }
        #expect(
            try await session.send("moves.look", ["paths": [h.dir.url.path]]).code == "SCOPE_DENIED"
        )
        #expect(try await session.send("moves.list").code == "SCOPE_DENIED")
        #expect(!FileManager.default.fileExists(atPath: out))
    }

    /// Notes each address that is asked for, and answers with a picture.
    final class Asked: FetchTransport {
        let hosts = Mutex<[String]>([])
        func exchange(
            _ url: URL, for purpose: FetchPurpose, guarded: Bool, timeout: Duration, sink: BodySink
        ) async throws -> FetchExchange {
            hosts.withLock { $0.append(url.absoluteString) }
            _ = sink.append(FakeFetchTransport.png)
            return FetchExchange(
                status: 200, connectedAddresses: [FakeFetchTransport.publicAddress])
        }
    }

    /// This Mac and its network in every spelling that a resolver, a browser or IDNA would read.
    @Test func noSpellingOfALocalAddressIsAskedFor() async throws {
        let asked = Asked()
        let h = try Harness(fetcher: MediaFetcher(transport: asked))
        let agent = try await h.session(.agent)
        let hosts = [
            "127.0.0.1", "127.1", "2130706433", "0x7f000001", "0177.0.0.1", "0x7f.1",
            "\u{FF11}\u{FF12}\u{FF17}.0.0.1", "127\u{3002}0\u{3002}0\u{3002}1",
            "127\u{FF0E}0\u{FF0E}0\u{FF0E}1", "\u{2460}\u{2461}\u{2466}.0.0.1", "127.0.0.1.",
            "%31%32%37.0.0.1", "[::1]", "[::ffff:127.0.0.1]", "[::ffff:7f00:1]", "[::]",
            "[fe80::1%25en0]", "[64:ff9b::7f00:1]", "[2002:7f00:1::]", "0.0.0.0", "0",
            "169.254.169.254", "192.168.1.1", "10.0.0.1", "172.16.0.1", "100.64.0.1",
            "localhost", "LOCALHOST", "localhost.", "a.localhost", "loc\u{00AD}alhost",
            "\u{FF4C}ocalhost", "printer.local", "printer.local.",
        ]
        for host in hosts {
            for address in ["https://\(host)/a.png", "https://\(host):8443/a.png"] {
                let reply = try await agent.send(
                    "items.add",
                    ["inputs": [["kind": "url", "url": address, "expect": "media"]]])
                let outcome = (reply.result["outcomes"] as? [[String: Any]])?.first
                #expect(outcome?["status"] as? String != "added", "\(address)")
            }
        }
        #expect(asked.hosts.withLock { $0 } == [])
    }

    /// A library somebody else made: its rows can name any file on the Mac.
    @Test func noRowLeadsOutOfTheLibrary() async throws {
        let h = try Harness()
        let app = try await h.session()
        let secret = h.dir.url.appending(path: "secret.png")
        try FakeFetchTransport.png.write(to: secret)
        let package = h.core.store.package
        let paths = [
            "../secret.png", secret.path, "originals/../../secret.png", "originals/link.png",
            "originals/../\(package.databaseURL.lastPathComponent)", "library.json", "originals",
        ]
        var ids: [String] = []
        for n in paths.indices {
            let bytes = FakeFetchTransport.png + [UInt8(n)]
            let reply = try await app.send(
                "items.add",
                [
                    "inputs": [
                        [
                            "kind": "data", "mime": "image/png",
                            "base64": bytes.base64EncodedString(),
                        ]
                    ]
                ])
            let outcome = (reply.result["outcomes"] as? [[String: Any]])?.first
            ids.append(try #require(outcome?["id"] as? String))
        }
        await h.core.stop()
        try await h.core.store.close()
        try FileManager.default.createSymbolicLink(
            at: package.originalsURL.appending(path: "link.png"), withDestinationURL: secret)
        do {
            let database = try DatabaseQueue(path: package.databaseURL.path)
            try await database.write { [ids] db in
                for (id, path) in zip(ids, paths) {
                    try db.execute(
                        sql: "UPDATE items SET original_path = ? WHERE id = ?",
                        arguments: [path, id])
                }
            }
            try database.close()
        }
        let again = try Harness(reopening: h.dir)
        let person = try await again.session()
        let locator = MediaLocator(store: again.core.store)
        for (id, path) in zip(ids, paths) {
            #expect(await locator.locate(item: id, variant: "original") == nil, "\(path)")
        }
        _ = try await person.send("items.trash", ["ids": ids])
        _ = try await person.send("items.deleteForever", ["ids": ids])
        for file in [secret, package.databaseURL, package.root.appending(path: "library.json")] {
            #expect(FileManager.default.fileExists(atPath: file.path), "\(file.lastPathComponent)")
        }
        #expect(try Data(contentsOf: secret) == FakeFetchTransport.png)
        await again.core.stop()
        try await again.core.store.close()
    }
}
