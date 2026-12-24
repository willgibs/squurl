import Foundation
import SquurlModels
import Synchronization
import Testing

@testable import SquurlIPC

/// Contract 0.4.0's service commands and events: `clients.setPaused`, `clients.remove`,
/// `clients.resetRegistry`, `clients.setupText`, failing closed, and the pairing events.
@Suite struct ClientsCommandTests {
    func id(_ record: [String: Any]) throws -> String { try #require(record["id"] as? String) }

    // MARK: clients.setPaused

    @Test func pausingOneClientRefusesItAloneAndIsToldToItsSessions() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        let cursor = try id(try await f.create("cursor"))
        try await f.create("other")
        let agent = try f.identity("cursor")
        let r = await f.call("clients.setPaused", ["id": cursor, "paused": true])
        let client = try #require(r.result?["client"] as? [String: Any], "\(r.json)")
        #expect(client["paused"] as? Bool == true)
        #expect(client["state"] as? String == "active")
        #expect(
            f.recorder.directives.last == .clientPaused(ClientID(unchecked: cursor), paused: true))
        guard case .failure(let error) = f.service.checkAccess(agent) else {
            Issue.record("a paused client was let through")
            return
        }
        #expect(error.error.details?["reason"] == .string("paused"))
        #expect(error.error.retryable == true)
        if case .failure = f.service.checkAccess(try f.identity("other")) {
            Issue.record("pausing one client paused another")
        }
        // A paused client is welcomed paused, and the pause survives a relaunch.
        f.relaunch()
        guard case .welcome(let again) = f.hello("cursor", token: f.token("cursor")) else {
            Issue.record("a paused client was not welcomed")
            return
        }
        #expect(again.state == .paused)
        let resumed = await f.call("clients.setPaused", ["id": cursor, "paused": false])
        #expect((resumed.result?["client"] as? [String: Any])?["paused"] as? Bool == false)
        if case .failure(let e) = f.service.checkAccess(agent) { Issue.record("\(e)") }
        // Every listed record says whether it is paused.
        let list = try #require(
            (await f.call("clients.list")).result?["clients"] as? [[String: Any]])
        #expect(list.allSatisfy { $0["paused"] as? Bool == false })
    }

    /// An earlier version let the extension's client be paused, and kept that in the file: read
    /// now, it works again, and an agent beside it stays paused.
    @Test func anExtensionThatWasPausedOnceWorksAgain() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        try await f.create("cursor")
        try await f.create("extension", kind: "extension")
        let file = f.folder.appending(path: "clients.json")
        var registry = try #require(
            try JSONSerialization.jsonObject(with: Data(contentsOf: file)) as? [String: Any])
        let stored = try #require(registry["clients"] as? [[String: Any]])
        registry["clients"] = stored.map { $0.merging(["paused": true]) { $1 } }
        try JSONSerialization.data(withJSONObject: registry).write(to: file)
        f.relaunch()
        let origin = try #require(f.origins.first)
        guard
            case .welcome(let browser) = f.hello(
                "extension", kind: "extension", token: f.token("extension"), origin: origin),
            case .welcome(let agent) = f.hello("cursor", token: f.token("cursor"))
        else {
            Issue.record("one of the two was not welcomed")
            return
        }
        #expect(browser.state == .active && agent.state == .paused)
        if case .failure(let e) = f.service.checkAccess(browser) { Issue.record("\(e)") }
        #expect(f.service.activeExtension()?.state == .active)
        let list = try #require(
            (await f.call("clients.list")).result?["clients"] as? [[String: Any]])
        let paused = list.map { "\($0["label"] ?? "") \($0["paused"] ?? "")" }
        #expect(paused == ["cursor 1", "extension 0"], "\(paused)")
    }

    @Test func aRevokedOrUnknownClientCannotBePaused() async throws {
        let f = Fixture()
        let cli = try id(try await f.create("cli", kind: "cli"))
        _ = await f.call("clients.revoke", ["id": cli])
        let revoked = await f.call("clients.setPaused", ["id": cli, "paused": true])
        #expect(revoked.code == "CONFLICT")
        #expect(revoked.reason == "revoked")
        let unknown = await f.call(
            "clients.setPaused", ["id": ClientID.generate().rawValue, "paused": true])
        #expect(unknown.code == "NOT_FOUND")
    }

    @Test func aPauseHoldsUnsavedButAResumeDoesNot() async throws {
        let f = Fixture()
        final class Flag: Sendable { let on = Mutex(false) }
        let failing = Flag()
        f.relaunch(fault: { file, step in
            struct DiskFull: Error {}
            if failing.on.withLock({ $0 }), file == "clients.json", step == .written {
                throw DiskFull()
            }
        })
        let cli = try id(try await f.create("cli", kind: "cli"))
        let identity = try f.identity("cli", kind: "cli")
        failing.on.withLock { $0 = true }
        let paused = await f.call("clients.setPaused", ["id": cli, "paused": true])
        #expect(paused.reason == "not_saved", "\(paused.json)")
        #expect(f.recorder.directives.last == .clientPaused(ClientID(unchecked: cli), paused: true))
        guard case .failure = f.service.checkAccess(identity) else {
            Issue.record("an unsaved pause did not hold")
            return
        }
        let resumed = await f.call("clients.setPaused", ["id": cli, "paused": false])
        #expect(resumed.code == "INTERNAL")
        #expect(resumed.reason != "not_saved")
        guard case .failure = f.service.checkAccess(identity) else {
            Issue.record("a resume applied unsaved")
            return
        }
    }

    // MARK: clients.remove

    @Test func onlyARevokedClientIsRemovedAndItsLabelMayBeReused() async throws {
        let f = Fixture()
        let cli = try id(try await f.create("cli", kind: "cli"))
        let active = await f.call("clients.remove", ["id": cli])
        #expect(active.code == "CONFLICT")
        #expect(active.reason == "not_revoked")
        _ = await f.call("clients.revoke", ["id": cli])
        #expect((await f.call("clients.remove", ["id": cli])).ok)
        #expect((await f.call("clients.remove", ["id": cli])).code == "NOT_FOUND")
        let list = try #require((await f.call("clients.list")).result?["clients"] as? [Any])
        #expect(list.isEmpty)
        f.relaunch()
        #expect(f.service.status == .ready)
        try await f.create("cli", kind: "cli")
    }

    // MARK: clients.resetRegistry

    @Test func resetDropsEveryClientAndRequestAndTurnsAccessOff() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true, "agentsPaused": true])
        try await f.create("cursor")
        let ticket = try #require(f.pair("cli", kind: "cli").success)
        let r = await f.call("clients.resetRegistry")
        #expect(r.ok, "\(r.json)")
        #expect(await ticket.outcome() == .cancelled)
        let list = try #require((await f.call("clients.list")).result)
        #expect((list["clients"] as? [Any])?.isEmpty == true)
        #expect((list["pending"] as? [Any])?.isEmpty == true)
        #expect(list["agentAccess"] as? Bool == false)
        #expect(list["agentsPaused"] as? Bool == false)
        #expect(f.token("cursor") == nil)
        guard case .clientPairingResolved(let resolved) = f.recorder.pairing.last else {
            Issue.record("no pairingResolved: \(f.recorder.pairing)")
            return
        }
        #expect(resolved.requestId == ticket.requestId)
        #expect(resolved.outcome == .cancelled)
        #expect(resolved.clientId == nil)
    }

    // MARK: Failing closed

    @Test func anUnreadableRegistryLetsOnlyListSetupTextAndResetRun() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        let cli = try id(try await f.create("cli", kind: "cli"))
        let identity = try f.identity("cli", kind: "cli")
        try Data("{".utf8).write(to: URL(fileURLWithPath: f.registryPath))
        f.relaunch()
        guard case .failure(let error) = f.service.checkAccess(identity) else {
            Issue.record("a failed-closed registry admitted a client")
            return
        }
        #expect(error.error.code == .accessDenied)
        #expect(error.error.details?["reason"] == .string("registry_unavailable"))
        let list = try #require((await f.call("clients.list")).result)
        #expect(list["registryUnavailable"] as? Bool == true)
        #expect(list["agentAccess"] as? Bool == false)
        #expect((list["pending"] as? [Any])?.isEmpty == true)
        let writes: [(String, [String: Any])] = [
            (
                "clients.create",
                ["kind": "cli", "label": "x", "name": "X", "scopes": ["read"], "setup": "manual"]
            ),
            ("clients.update", ["id": cli, "name": "Y"]),
            ("clients.revoke", ["id": cli]),
            ("clients.answerPairing", ["requestId": "pair_1", "allow": true]),
            ("clients.setAccess", ["agentsPaused": true]),
            ("clients.setPaused", ["id": cli, "paused": true]),
            ("clients.remove", ["id": cli]),
        ]
        for (command, params) in writes {
            let r = await f.call(command, params)
            #expect(r.code == "CONFLICT", "\(command): \(r.json)")
            #expect(r.reason == "registry_unavailable", "\(command)")
        }
        #expect(f.pair("other", kind: "cli").failure != nil)
        #expect((await f.call("clients.setupText", ["setup": "cursor"])).ok)
        #expect((await f.call("clients.resetRegistry")).ok)
        #expect(f.service.status == .ready)
        let after = try #require((await f.call("clients.list")).result)
        #expect(after["registryUnavailable"] == nil)
        let kept = try FileManager.default.contentsOfDirectory(atPath: f.folder.path)
        #expect(kept.contains { $0.hasPrefix("clients.json.unusable-") })
    }

    // MARK: clients.setupText

    /// The text each agent app's documentation asks for (`docs/protocols/mcp.md`), its JSON spread
    /// over lines, for a path with a space, a double quote, a backslash and an apostrophe.
    /// core-mock's `setup-text.test.ts` pins the same four texts for the same path.
    @Test func setupTextIsWhatEachAppAsksFor() async throws {
        let f = Fixture()
        f.helperPath = #"/Users/me/My "Apps" \ It's/Squurl.app/Contents/Helpers/squurl"#
        f.relaunch()
        let helper = try #require(f.helperPath)
        func text(_ setup: String) async throws -> String {
            let r = await f.call("clients.setupText", ["setup": setup])
            let result = try #require(r.result, "\(r.json)")
            #expect(result["setup"] as? String == setup)
            #expect(result["helperPath"] as? String == helper)
            return try #require(result["text"] as? String)
        }
        #expect(
            try await text("claude_desktop") == #"""
                {
                  "mcpServers": {
                    "squurl": {
                      "command": "/Users/me/My \"Apps\" \\ It's/Squurl.app/Contents/Helpers/squurl",
                      "args": ["mcp", "--client", "claude-desktop"]
                    }
                  }
                }
                """#)
        #expect(
            try await text("claude_code")
                == #"claude mcp add-json --scope user squurl '{"type":"stdio","command":"/Users/me/My \"Apps\" \\ It'\''s/Squurl.app/Contents/Helpers/squurl","args":["mcp","--client","claude-code"]}'"#
        )
        #expect(
            try await text("cursor") == #"""
                {
                  "mcpServers": {
                    "squurl": {
                      "type": "stdio",
                      "command": "/Users/me/My \"Apps\" \\ It's/Squurl.app/Contents/Helpers/squurl",
                      "args": ["mcp", "--client", "cursor"]
                    }
                  }
                }
                """#)
        #expect(
            try await text("vscode") == #"""
                {
                  "mcpServers": {
                    "squurl": {
                      "type": "stdio",
                      "command": "/Users/me/My \"Apps\" \\ It's/Squurl.app/Contents/Helpers/squurl",
                      "args": ["mcp", "--client", "vscode"],
                      "tools": ["*"]
                    }
                  }
                }
                """#)
        #expect((await f.call("clients.setupText", ["setup": "manual"])).code == "INVALID")
    }

    @Test func setupTextWithoutAHelperFails() async throws {
        let f = Fixture()
        f.helperPath = nil
        f.relaunch()
        let r = await f.call("clients.setupText", ["setup": "cursor"])
        #expect(r.code == "INTERNAL")
        #expect(r.reason == "helper_missing")
    }

    /// A `'` with a mark on it (`'` and U+0301 are one Character to Swift) is closed, escaped and
    /// reopened like any other, so a shell reads one argument and runs nothing. Compared as UTF-8,
    /// since `==` on String would let canonically equal texts pass. core-mock's
    /// `setup-text.test.ts` pins the same text and runs it under /bin/sh and /bin/zsh.
    @Test func setupTextClosesAnApostropheThatCarriesAMark() {
        let helper = "/Users/x/It'\u{301}s $(printf PWNED) x'\u{301}/squurl"
        let text = SetupText.text(for: .claudeCode, helper: helper)
        let want =
            #"claude mcp add-json --scope user squurl '{"type":"stdio","command":"/Users/x/It'\''"#
            + "\u{301}" + #"s $(printf PWNED) x'\''"# + "\u{301}"
            + #"/squurl","args":["mcp","--client","claude-code"]}'"#
        #expect(Array(text.utf8) == Array(want.utf8), "\(text.debugDescription)")
    }

    // MARK: Pairing events

    @Test func pairingEventsFollowEachRequestFromArrivalToAnswer() async throws {
        let f = Fixture()
        f.limits = PairingLimits(maxPending: 5, lifetime: 60, window: 60, maxNewPerWindow: 5)
        f.relaunch()
        await f.setAccess(["agentAccess": true])
        let allowed = try #require(f.pair("cursor").success)
        let declined = try #require(f.pair("sketchy").success)
        guard case .clientPairingRequested(let asked) = f.recorder.pairing.first else {
            Issue.record("no pairingRequested: \(f.recorder.pairing)")
            return
        }
        #expect(asked.request.requestId == allowed.requestId)
        #expect(asked.request.executablePath == "/usr/local/bin/cursor")
        #expect(asked.request.nameInUse == nil)
        let pending = try #require(
            (await f.call("clients.list")).result?["pending"] as? [[String: Any]])
        #expect(pending.map { $0["nameInUse"] as? Bool } == [nil, nil])

        let yes = await f.call(
            "clients.answerPairing", ["requestId": allowed.requestId, "allow": true])
        let clientId = try #require((yes.result?["client"] as? [String: Any])?["id"] as? String)
        _ = await f.call(
            "clients.answerPairing", ["requestId": declined.requestId, "allow": false])
        let late = try #require(f.pair("late").success)
        f.clock.advance(61)
        f.service.sweep()
        let resolved = f.recorder.pairing.compactMap { e -> API.ClientPairingResolvedEvent? in
            if case .clientPairingResolved(let r) = e { return r }
            return nil
        }
        #expect(
            resolved.map { [$0.requestId, $0.outcome.rawValue, $0.clientId?.rawValue ?? "-"] } == [
                [allowed.requestId, "approved", clientId],
                [declined.requestId, "denied", "-"],
                [late.requestId, "expired", "-"],
            ])
    }

    @Test func aRequestNamedLikeAnActiveClientSaysSo() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        try await f.create("first", name: "  Cursor ")
        let ticket = try #require(
            f.service.requestPairing(
                hello: ClientHello(kind: "agent", label: "second", name: "cursor"),
                claim: PairingClaim(kind: "agent", label: "second", name: "CURSOR", scopes: []),
                executablePath: nil
            ).success)
        guard case .clientPairingRequested(let asked) = f.recorder.pairing.last else {
            Issue.record("no pairingRequested")
            return
        }
        #expect(asked.request.requestId == ticket.requestId)
        #expect(asked.request.nameInUse == true)
    }

    @Test func pairingEventsAreNeverOfferedToSocketClients() {
        #expect(!SocketProtocol.clientEvents.contains("client.pairingRequested"))
        #expect(!SocketProtocol.clientEvents.contains("client.pairingResolved"))
        #expect(!SocketProtocol.clientEvents.contains("client.presence"))
    }
}

extension Result {
    var success: Success? { if case .success(let s) = self { s } else { nil } }
}
