import CryptoKit
import Foundation
import SquurlModels
import Testing

@testable import SquurlIPC

/// Boards came after the first words a level was chosen from. A client that was allowed before has
/// none until the person says so.
@Suite struct ConsentWordsTests {
    private func records(_ f: Fixture) async throws -> [String: [String: Any]] {
        let list = try #require(
            (await f.call("clients.list")).result?["clients"] as? [[String: Any]])
        return Dictionary(uniqueKeysWithValues: list.map { ($0["label"] as? String ?? "", $0) })
    }

    private func before() throws -> Fixture {
        let f = Fixture()
        try BeforeBoards.write(to: f.folder.path)
        f.relaunch()
        try #require(f.service.status == .ready, "\(f.service.status)")
        return f
    }

    private func mayUseBoards(_ f: Fixture, _ label: String) throws -> Bool {
        let identity = try f.identity(label, kind: label == "cli" ? "cli" : "agent")
        // What each request is checked against says the same as the hello did.
        #expect(try f.service.checkAccess(identity).get().boards == identity.boards)
        #expect(f.service.mayUseBoards(identity.id) == identity.boards)
        return identity.boards
    }

    @Test func nobodyInAFileFromBeforeHasBoards() async throws {
        let f = try before()
        let all = try await records(f)
        #expect(all.count == 4)
        for (label, _) in BeforeBoards.clients {
            #expect(try !mayUseBoards(f, label))
            #expect(all[label]?["boards"] == nil)
        }
    }

    @Test func nothingElseGivesThem() async throws {
        let f = try before()
        let id = try #require(try await records(f)["organizer"]?["id"] as? String)
        #expect(await f.call("clients.update", ["id": id, "name": "Mine"]).ok)
        #expect(await f.call("clients.setPaused", ["id": id, "paused": true]).ok)
        #expect(await f.call("clients.setPaused", ["id": id, "paused": false]).ok)
        await f.setAccess(["agentsPaused": true])
        await f.setAccess(["agentsPaused": false])
        // Asking to pair again is refused, and it keeps what it had.
        guard case .failure(let refusal) = f.pair("organizer", scopes: ["read", "canvas"]) else {
            Issue.record("asked again")
            return
        }
        #expect(refusal.reason == .labelTaken)
        // Nobody can send the answer along.
        let sent = await f.call("clients.update", ["id": id, "boards": true, "consent": 2])
        #expect(sent.ok && (sent.result?["client"] as? [String: Any])?["boards"] == nil)
        f.relaunch()
        #expect(try !mayUseBoards(f, "organizer"))
        let kept = try #require(try await records(f)["organizer"])
        #expect(kept["scopes"] as? [String] == ["read", "add", "organize"])

        await f.setAccess(["agentAccess": false])
        await f.setAccess(["agentAccess": true])
        #expect(try !mayUseBoards(f, "organizer"))
    }

    private func choose(_ f: Fixture, _ label: String, _ scopes: [String]) async throws -> Bool {
        let id = try #require(try await records(f)[label]?["id"] as? String)
        let chosen = await f.call("clients.update", ["id": id, "scopes": scopes])
        let boards = (chosen.result?["client"] as? [String: Any])?["boards"] as? Bool ?? false
        #expect(try mayUseBoards(f, label) == boards)
        return boards
    }

    /// Less than it had, or Add where it had Read: nobody has said anything about boards.
    @Test func anotherLevelGivesNoneButOrganize() async throws {
        let f = try before()
        #expect(try await !choose(f, "organizer", ["read", "add"]))
        #expect(try await !choose(f, "organizer", ["read"]))
        #expect(try await !choose(f, "adder", ["read"]))
        #expect(try await !choose(f, "adder", ["read", "add"]))
        #expect(try await !choose(f, "reader", ["read", "add"]))
        #expect(try await !choose(f, "cli", ["read"]))
        f.relaunch()
        for (label, _) in BeforeBoards.clients { #expect(try !mayUseBoards(f, label)) }

        for (label, _) in BeforeBoards.clients {
            #expect(try await choose(f, label, ["read", "add", "organize", "canvas"]))
            // What was agreed stays agreed.
            #expect(try await choose(f, label, ["read"]))
        }
        f.relaunch()
        for (label, _) in BeforeBoards.clients { #expect(try mayUseBoards(f, label)) }
    }

    /// Allow Boards.
    @Test func theLevelItHasChosenAgainIsAYes() async throws {
        let f = try before()
        #expect(try await choose(f, "reader", ["read"]))
        #expect(try await choose(f, "adder", ["add", "read"]))
        #expect(try !mayUseBoards(f, "organizer"))
    }

    @Test func whoIsAllowedFromNowOnHasThem() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        #expect(try await f.create("cursor", scopes: ["read"])["boards"] as? Bool == true)
        #expect(try mayUseBoards(f, "cursor"))
        let ticket = try f.pair("claude", scopes: ["read"]).get()
        let list = (await f.call("clients.list")).result
        let request = (list?["pending"] as? [[String: Any]])?.first?["requestId"]
        let allowed = await f.call(
            "clients.answerPairing", ["requestId": request as Any, "allow": true])
        #expect((allowed.result?["client"] as? [String: Any])?["boards"] as? Bool == true)
        #expect(try mayUseBoards(f, "claude"))
        withExtendedLifetime(ticket) {}
    }

    /// Kinds that are given no level say nothing about boards.
    @Test func onlyALevelIsAskedFor() async throws {
        let f = Fixture()
        let phone = try await f.create("phone", kind: "phone", scopes: ["add"], setup: "iphone")
        #expect(phone["boards"] == nil)
    }
}

/// `clients.json` as Squurl wrote it before the levels named boards: the command line and one agent of
/// each level, each with the token made of its letter.
enum BeforeBoards {
    static let clients = [("cli", "A"), ("reader", "B"), ("adder", "C"), ("organizer", "D")]
    static func token(_ letter: String) -> String {
        "sqt_" + String(repeating: letter, count: 43)
    }
    static let registry = [
        #"{"agentAccess":true,"agentsPaused":false,"clients":["#,
        #"{"createdAt":"2026-12-22T11:02:19.414Z","id":"cli_01MAEPN70P1BX1DFTGBZPTJK7Y","kind":"cli","label":"cli","name":"squurl","scopes":["read","add","organize"],"setup":"manual","state":"active","tokenSha256":"\#(hash("A"))"},"#,
        #"{"createdAt":"2026-12-22T11:02:19.445Z","id":"cli_01MAEPN71NAYE7SJESR3B11WN2","kind":"agent","label":"reader","name":"Reader","scopes":["read"],"setup":"manual","state":"active","tokenSha256":"\#(hash("B"))"},"#,
        #"{"createdAt":"2026-12-22T11:02:19.455Z","id":"cli_01MAEPN71Z84R4P5RR2SM8K7G6","kind":"agent","label":"adder","name":"Adder","scopes":["read","add"],"setup":"cursor","state":"active","tokenSha256":"\#(hash("C"))"},"#,
        #"{"createdAt":"2026-12-22T11:02:19.466Z","id":"cli_01MAEPN72954GWTX0E75JVTNJP","kind":"agent","label":"organizer","name":"Organizer","scopes":["read","add","organize"],"setup":"claude_desktop","state":"active","tokenSha256":"\#(hash("D"))"}"#,
        #"],"declined":[],"version":1}"#, "\n",
    ].joined()

    private static func hash(_ letter: String) -> String {
        SHA256.hash(data: Data(token(letter).utf8)).map { String(format: "%02x", $0) }.joined()
    }

    /// Puts the file and the tokens where the service looks for them.
    static func write(to support: String) throws {
        let files = FileManager.default
        try files.createDirectory(
            atPath: support + "/credentials", withIntermediateDirectories: true,
            attributes: [.posixPermissions: 0o700])
        func write(_ text: String, _ path: String) {
            _ = files.createFile(
                atPath: support + path, contents: Data(text.utf8),
                attributes: [.posixPermissions: 0o600])
        }
        write(registry, "/clients.json")
        for (label, letter) in clients {
            write(token(letter) + "\n", "/credentials/\(label).token")
        }
    }
}
