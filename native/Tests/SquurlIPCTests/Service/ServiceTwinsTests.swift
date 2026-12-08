import Foundation
import SquurlModels
import Testing

@testable import SquurlIPC

/// `nameShared` on a listed client (contract 0.16.0): the `nameInUse` rule, active clients only.
/// The mock holds the same test names (packages/core-mock/src/who-and-twins.test.ts).
@Suite struct ServiceTwinsTests {
    func shared(_ f: Fixture) async -> [String: Bool] {
        let clients = (await f.call("clients.list")).result?["clients"] as? [[String: Any]] ?? []
        return Dictionary(
            uniqueKeysWithValues: clients.map {
                ($0["label"] as? String ?? "", $0["nameShared"] as? Bool ?? false)
            })
    }

    @Test("two active clients whose names read the same are both marked nameShared")
    func twins() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        try await f.create("claude-code", name: "Claude Code")
        try await f.create("claude-code-2", name: "CLAUDE CODE")
        try await f.create("cursor", name: "Cursor")
        #expect(
            await shared(f) == ["claude-code": true, "claude-code-2": true, "cursor": false])
    }

    @Test("a revoked client is not compared")
    func revokedNotCompared() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        try await f.create("claude-code", name: "Claude Code")
        let twin = try await f.create("claude-code-2", name: "Claude Code")["id"] as? String
        #expect((await f.call("clients.revoke", ["id": twin ?? ""])).ok)
        #expect(await shared(f)["claude-code"] == false)
    }

    @Test("a rename that makes two names differ clears the mark")
    func renameClears() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        try await f.create("claude-code", name: "Claude Code")
        let twin = try await f.create("claude-code-2", name: "Claude Code")["id"] as? String
        let renamed = await f.call(
            "clients.update", ["id": twin ?? "", "name": "Claude Code (work)"])
        #expect((renamed.result?["client"] as? [String: Any])?["nameShared"] == nil)
        #expect(await shared(f) == ["claude-code": false, "claude-code-2": false])
    }

    @Test("look-alike and invisible-character twins are marked as name-pairs.json says")
    func namePairs() async throws {
        // clients.create takes a name of 1 to 120 characters; the table's empty names are left out.
        for (a, b, same) in try RegistryParityTests.namePairs() where !a.isEmpty && !b.isEmpty {
            let f = Fixture()
            await f.setAccess(["agentAccess": true])
            try await f.create("first", name: a)
            try await f.create("second", name: b)
            #expect(await shared(f) == ["first": same, "second": same], "\(a) vs \(b)")
        }
    }
}
