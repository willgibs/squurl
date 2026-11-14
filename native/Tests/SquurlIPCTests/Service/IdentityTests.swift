import Foundation
import SquurlModels
import Testing

@testable import SquurlIPC

@Suite struct IdentityTests {
    let origin = "chrome-extension://abcdefghijklmnopabcdefghijklmnop/"

    @Test func agentAccessStartsOff() async throws {
        let f = Fixture()
        let list = await f.call("clients.list")
        #expect(list.result?["agentAccess"] as? Bool == false)
        #expect(list.result?["agentsPaused"] as? Bool == false)
        // Setting up an agent never turns it on.
        try await f.create("cursor")
        #expect(
            f.hello("cursor", token: f.token("cursor"))
                == .refused(Refusal(.agentsOff, Messages.agentsOff)))
        #expect(f.hello("stranger") == .unpaired(canRequest: false))
        await f.setAccess(["agentAccess": true])
        let identity = try f.identity("cursor")
        #expect(identity.kind == .agent)
        #expect(identity.scopes == [.read, .add, .organize])
        #expect(identity.state == .active)
        #expect(identity.allowedCommands == nil)
    }

    @Test func refusedKinds() {
        let f = Fixture()
        for kind in ["app", "phone", "robot", ""] {
            guard case .refused(let r) = f.hello("x", kind: kind) else {
                Issue.record("\(kind) not refused")
                continue
            }
            #expect(r.reason == .kindNotAllowed)
        }
    }

    @Test func unpairedClientsLearnOnlyWhetherTheyMayAsk() async throws {
        let f = Fixture()
        #expect(f.hello("cli", kind: "cli") == .unpaired(canRequest: true))
        #expect(f.hello("cursor") == .unpaired(canRequest: false))
        #expect(
            f.hello("extension", kind: "extension", origin: origin) == .unpaired(canRequest: false))
        await f.setAccess(["agentAccess": true])
        #expect(f.hello("cursor") == .unpaired(canRequest: true))
        // An unknown or malformed token is the unpaired path, not an error.
        #expect(
            f.hello("cursor", token: try ClientToken.generate().text) == .unpaired(canRequest: true)
        )
        #expect(f.hello("cursor", token: "sqt_short") == .unpaired(canRequest: true))
        // A label that cannot name a credential file is never paired.
        #expect(f.hello("Bad Label") == .unpaired(canRequest: false))
        #expect(f.hello("../etc") == .unpaired(canRequest: false))
    }

    @Test func aTokenOnlyWorksForItsOwnLabelAndKind() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        try await f.create("cursor")
        try await f.create("cli", kind: "cli")
        let cursor = try #require(f.token("cursor"))
        let mismatch = ClientAuthentication.refused(
            Refusal(.clientMismatch, Messages.clientMismatch))
        #expect(f.hello("claude-code", token: cursor) == mismatch)
        #expect(f.hello("cursor", kind: "cli", token: cursor) == mismatch)
        #expect(f.hello("cli", kind: "cli", token: cursor) == mismatch)
        #expect(f.hello("cursor", kind: "extension", token: cursor, origin: origin) == mismatch)
        _ = try f.identity("cursor")
        _ = try f.identity("cli", kind: "cli")
    }

    @Test func revokedTokensStayRefusedEvenAfterTheLabelIsReused() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        let record = try await f.create("cursor", name: "Cursor")
        let old = try #require(f.token("cursor"))
        let id = try #require(record["id"] as? String)
        #expect((await f.call("clients.revoke", ["id": id])).ok)
        #expect(!exists(f.tokenPath("cursor")))
        let revoked = ClientAuthentication.refused(Refusal(.revoked, Messages.revoked("Cursor")))
        #expect(f.hello("cursor", token: old) == revoked)
        // Set up again under the same label: the old token is still the revoked one.
        try await f.create("cursor", name: "Cursor 2")
        #expect(f.hello("cursor", token: old) == revoked)
        let fresh = try f.identity("cursor")
        #expect(fresh.name == "Cursor 2")
        #expect(fresh.id.rawValue != id)
    }

    @Test func pauseWelcomesAgentsAndTheCLIButPaused() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true, "agentsPaused": true])
        try await f.create("cursor")
        try await f.create("cli", kind: "cli")
        try await f.create(
            "extension", kind: "extension", scopes: ["read", "add"], setup: "extension")
        #expect(try f.identity("cursor").state == .paused)
        #expect(try f.identity("cli", kind: "cli").state == .paused)
        // Pause and agent access do not apply to the extension.
        #expect(try f.identity("extension", kind: "extension", origin: origin).state == .active)
        await f.setAccess(["agentAccess": false])
        _ = try f.identity("cli", kind: "cli")
        _ = try f.identity("extension", kind: "extension", origin: origin)
    }

    @Test func theExtensionNeedsAnOriginTheAppWroteAndGetsItsCommandList() async throws {
        let f = Fixture()
        try await f.create(
            "extension", kind: "extension", scopes: ["read", "add", "organize"], setup: "extension")
        let token = f.token("extension")
        let refused = ClientAuthentication.refused(
            Refusal(.originNotAllowed, Messages.originNotAllowed))
        #expect(f.hello("extension", kind: "extension", token: token) == refused)
        #expect(
            f.hello(
                "extension", kind: "extension", token: token, origin: "chrome-extension://other/")
                == refused)
        let identity = try f.identity("extension", kind: "extension", origin: origin)
        #expect(identity.scopes == [.read, .add])
        #expect(identity.allowedCommands == Grants.extensionCommands)
    }

    @Test func checkAccessFollowsTheRegistryOnEveryRequest() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        let record = try await f.create("cursor")
        let cli = try await f.create("cli", kind: "cli")
        let agent = try f.identity("cursor")
        let cliIdentity = try f.identity("cli", kind: "cli")
        #expect(try f.service.checkAccess(agent).get() == agent)

        let id = try #require(record["id"] as? String)
        #expect(
            (await f.call("clients.update", ["id": id, "name": "Renamed", "scopes": ["read"]])).ok)
        let updated = try f.service.checkAccess(agent).get()
        #expect(updated.name == "Renamed")
        #expect(updated.scopes == [.read])

        func reason(_ identity: ClientIdentity) -> String? {
            if case .failure(let e) = f.service.checkAccess(identity),
                case .string(let r)? = e.error.details?["reason"]
            {
                return r
            }
            return nil
        }
        await f.setAccess(["agentsPaused": true])
        #expect(reason(agent) == "paused")
        #expect(reason(cliIdentity) == "paused")
        if case .failure(let e) = f.service.checkAccess(agent) {
            #expect(e.error.retryable == true)
        }
        await f.setAccess(["agentsPaused": false, "agentAccess": false])
        #expect(reason(agent) == "agents_off")
        #expect(reason(cliIdentity) == nil)
        _ = (await f.call("clients.revoke", ["id": try #require(cli["id"] as? String)]))
        #expect(reason(cliIdentity) == "revoked")

        // An identity the registry does not know, or knows under another label or kind.
        var forged = agent
        forged.id = ClientID.generate()
        #expect(reason(forged) == "not_paired")
        var relabelled = agent
        relabelled.label = "other"
        #expect(reason(relabelled) == "not_paired")
        var rekinded = agent
        rekinded.kind = .cli
        #expect(reason(rekinded) == "not_paired")
        // The app is never refused.
        #expect(try f.service.checkAccess(f.app).get() == f.app)
    }
}
