import Foundation
import SquurlModels
import Synchronization
import Testing

@testable import SquurlIPC

@Suite struct CommandTests {
    let origin = "chrome-extension://abcdefghijklmnopabcdefghijklmnop/"

    /// A paired agent, CLI and extension, with agent access on.
    func callers(_ f: Fixture) async throws -> (
        agent: ClientIdentity, cli: ClientIdentity, ext: ClientIdentity
    ) {
        await f.setAccess(["agentAccess": true])
        try await f.create("cursor")
        f.clock.advance(1)
        try await f.create("cli", kind: "cli", scopes: ["read", "add", "organize", "canvas"])
        f.clock.advance(1)
        try await f.create(
            "extension", kind: "extension", scopes: ["read", "add"], setup: "extension")
        return (
            try f.identity("cursor"), try f.identity("cli", kind: "cli"),
            try f.identity("extension", kind: "extension", origin: origin)
        )
    }

    @Test func onlyTheAppMayCallAnyServiceCommand() async throws {
        let f = Fixture()
        let (agent, cli, ext) = try await callers(f)
        let id = try #require((try await f.create("other", kind: "cli"))["id"] as? String)
        let calls: [(String, [String: Any])] = [
            ("clients.list", [:]),
            (
                "clients.create",
                ["kind": "agent", "label": "x", "name": "X", "scopes": ["read"], "setup": "manual"]
            ),
            ("clients.update", ["id": id, "name": "Y"]),
            ("clients.revoke", ["id": id]),
            ("clients.answerPairing", ["requestId": "pair_1", "allow": true]),
            ("clients.setAccess", ["agentAccess": true]),
            ("inbox.failed", [:]),
            ("inbox.retry", ["id": "entry-0001"]),
            ("inbox.discard", ["id": "entry-0001"]),
            ("clients.setPaused", ["id": id, "paused": true]),
            ("clients.remove", ["id": id]),
            ("clients.resetRegistry", [:]),
            ("clients.setupText", ["setup": "cursor"]),
            ("app.info", [:]),
            ("library.storage", [:]),
            ("extension.browsers", [:]),
            ("extension.setBrowser", ["id": "chrome", "enabled": true]),
            ("inbox.folders", [:]),
            ("inbox.addFolder", ["path": "/tmp"]),
            ("inbox.updateFolder", ["id": "wf_01JD3R5V8Q2W6Y9Z0A1B2C3D4E", "after": "trash"]),
            ("inbox.removeFolder", ["id": "wf_01JD3R5V8Q2W6Y9Z0A1B2C3D4E"]),
            ("inbox.restoreFolder", ["id": "wf_01JD3R5V8Q2W6Y9Z0A1B2C3D4E"]),
            ("place.get", [:]),
            ("place.open", ["path": "/tmp/Main.squurllibrary"]),
            ("place.openNew", [:]),
            ("place.openEarlier", ["id": "ear_01JD3R5V8Q2W6Y9Z0A1B2C3D4E"]),
            ("place.forgetEarlier", ["id": "ear_01JD3R5V8Q2W6Y9Z0A1B2C3D4E"]),
        ]
        // In the contract, and not answered here yet: nobody gets anything from them.
        let notYet: Set<String> = ["place.look", "place.move", "place.stop"]
        #expect(Set(calls.map(\.0)).union(notYet) == ClientService.commands)
        #expect(notYet.isDisjoint(with: calls.map(\.0)))
        for command in notYet {
            for caller in [agent, cli] {
                #expect((await f.call(command, [:], as: caller)).code == "UNKNOWN_COMMAND")
            }
            #expect((await f.call(command, [:], as: ext)).reason == "command_not_allowed")
        }
        for (command, params) in calls {
            for caller in [agent, cli] {
                let r = await f.call(command, params, as: caller)
                #expect(r.code == "SCOPE_DENIED", "\(command) as \(caller.kind): \(r.json)")
                #expect((r.error?["details"] as? [String: Any])?["scope"] as? String == "settings")
            }
            let r = await f.call(command, params, as: ext)
            #expect(r.code == "SCOPE_DENIED")
            #expect(r.reason == "command_not_allowed", "\(command): \(r.json)")
        }
        // A host that built an identity with settings for a non-app kind still gets nothing:
        // the service takes scopes from the registry, and checks the kind as well.
        var forged = cli
        forged.scopes = [.read, .settings]
        #expect(
            (await f.call("clients.setAccess", ["agentsPaused": true], as: forged)).code
                == "SCOPE_DENIED")
        // Nothing changed.
        let list = await f.call("clients.list")
        #expect(list.result?["agentsPaused"] as? Bool == false)
        #expect((list.result?["clients"] as? [[String: Any]])?.count == 4)
    }

    @Test func refusedClientsAreRefusedBeforeAnythingElse() async throws {
        let f = Fixture()
        let (agent, cli, _) = try await callers(f)
        await f.setAccess(["agentsPaused": true])
        for command in ["clients.setAccess", "no.such", "clients.create"] {
            let r = await f.call(command, ["agentsPaused": false], as: agent)
            #expect(r.code == "ACCESS_DENIED")
            #expect(r.reason == "paused")
            #expect(r.error?["retryable"] as? Bool == true)
        }
        await f.setAccess(["agentsPaused": false, "agentAccess": false])
        let off = await f.call("clients.setAccess", ["agentAccess": true], as: agent)
        #expect(off.code == "ACCESS_DENIED")
        #expect(off.reason == "agents_off")
        #expect((await f.call("clients.list")).result?["agentAccess"] as? Bool == false)
        _ = await f.call("clients.revoke", ["id": cli.id.rawValue])
        #expect((await f.call("clients.list", as: cli)).reason == "revoked")
        var stranger = cli
        stranger.id = ClientID.generate()
        #expect((await f.call("clients.list", as: stranger)).reason == "not_paired")
    }

    @Test func envelopeErrors() async throws {
        let f = Fixture()
        let notObject = Response(await f.service.handle(Data("[1]".utf8), caller: f.app))
        #expect(notObject.code == "INVALID")
        #expect(notObject.id is NSNull)
        let garbage = Response(await f.service.handle(Data("{".utf8), caller: f.app))
        #expect(garbage.code == "INVALID")
        let unknown = await f.call("items.query")
        #expect(unknown.code == "UNKNOWN_COMMAND")
        #expect(unknown.id as? String == "r-1")
        #expect((await f.call("clients.nope")).code == "UNKNOWN_COMMAND")
        let noID = Response(
            await f.service.handle(
                Data(#"{"v":1,"command":"clients.list","params":{}}"#.utf8), caller: f.app))
        #expect(noID.code == "INVALID")
        #expect(noID.id is NSNull)
        let badV = Response(
            await f.service.handle(
                Data(#"{"v":2,"id":"a","command":"clients.list","params":{}}"#.utf8), caller: f.app)
        )
        #expect(badV.code == "INVALID")
        let big = Data(count: API.Limits.maxRequestBytes + 1)
        let tooLarge = Response(await f.service.handle(big, caller: f.app))
        #expect(tooLarge.code == "INVALID")
        #expect(tooLarge.reason == "too_large")
    }

    @Test func createFollowsTheContract() async throws {
        let f = Fixture()
        let client = try await f.create(
            "extension", kind: "extension", name: "Browser", scopes: ["read", "add", "organize"],
            setup: "extension")
        #expect(client["scopes"] as? [String] == ["read", "add"])
        #expect(client["state"] as? String == "active")
        #expect(client["sessions"] as? Int == 0)
        #expect(client["tokenSha256"] == nil)
        #expect(f.token("extension") != nil)

        let taken = await f.call(
            "clients.create",
            ["kind": "agent", "label": "extension", "name": "X", "scopes": [], "setup": "manual"])
        #expect(taken.code == "CONFLICT")
        #expect(taken.reason == "label_taken")

        let bad = await f.call(
            "clients.create",
            ["kind": "agent", "label": "Bad Label", "name": "x", "scopes": [], "setup": "manual"])
        #expect(bad.code == "INVALID")
        #expect(
            (bad.error?["issues"] as? [[String: Any]])?.first?["path"] as? String
                == "$.params.label")
        let badSetup = await f.call(
            "clients.create",
            ["kind": "agent", "label": "x", "name": "x", "scopes": [], "setup": "claude-code"])
        #expect(badSetup.code == "INVALID")

        // As in `22-clients.yaml`: the app is never a registered client, and a label with a line
        // break after, before or inside it is refused; none of them is set up.
        let app = await f.call(
            "clients.create",
            [
                "kind": "app", "label": "impostor", "name": "App", "scopes": ["read"],
                "setup": "manual",
            ])
        #expect(app.code == "INVALID")
        #expect(app.reason == "kind_not_allowed")
        #expect(
            (app.error?["issues"] as? [[String: Any]])?.first?["path"] as? String
                == "$.params.kind")
        for label in ["cursor\n", "cursor\u{2028}", "\ncursor", "cur\nsor"] {
            let broken = await f.call(
                "clients.create",
                ["kind": "agent", "label": label, "name": "x", "scopes": [], "setup": "manual"])
            #expect(broken.code == "INVALID", "\(label.debugDescription)")
        }
        let labels = ((await f.call("clients.list")).result?["clients"] as? [[String: Any]])?
            .compactMap { $0["label"] as? String }
        #expect(labels == ["extension"])
        #expect(f.token("impostor") == nil)

        // Capture sources never use the socket, so they get no credential file.
        try await f.create("iphone", kind: "phone", scopes: ["add", "read"], setup: "iphone")
        try await f.create("watch", kind: "phone", scopes: ["add"], setup: "watch_folder")
        #expect(!exists(f.tokenPath("iphone")))
        #expect(!exists(f.tokenPath("watch")))
        #expect(
            f.hello("iphone", kind: "phone")
                == .refused(Refusal(.kindNotAllowed, Messages.kindNotAllowed)))
        // Creating never turns agent access on.
        try await f.create("claude-code", setup: "claude_code")
        #expect((await f.call("clients.list")).result?["agentAccess"] as? Bool == false)
    }

    @Test func listUpdateRevokeAndSetAccess() async throws {
        let f = Fixture()
        let (agent, _, _) = try await callers(f)
        f.clock.advance(1)
        let ticket = try f.pair("waiting", kind: "cli").get()
        let list = try #require((await f.call("clients.list")).result)
        let clients = try #require(list["clients"] as? [[String: Any]])
        #expect(clients.map { $0["label"] as? String } == ["cursor", "cli", "extension"])
        #expect(clients.allSatisfy { $0["tokenSha256"] == nil && $0["token"] == nil })
        let pending = try #require(list["pending"] as? [[String: Any]])
        #expect(pending.first?["requestId"] as? String == ticket.requestId)
        #expect(pending.first?["executablePath"] as? String == "/usr/local/bin/waiting")
        #expect(list["declined"] as? [String] == [])

        // Update: a rename and scopes limited to the kind, announced to open sessions.
        let updated = await f.call(
            "clients.update",
            ["id": agent.id.rawValue, "name": "Claude", "scopes": ["read", "settings", "destroy"]])
        #expect((updated.result?["client"] as? [String: Any])?["scopes"] as? [String] == ["read"])
        #expect(
            f.recorder.directives.contains(.grantChanged(agent.id, name: "Claude", scopes: [.read]))
        )
        #expect(
            (await f.call("clients.update", ["id": ClientID.generate().rawValue])).code
                == "NOT_FOUND")

        // Revoke: closes its sessions, deletes its file, and twice is the same as once.
        let revoked = await f.call("clients.revoke", ["id": agent.id.rawValue])
        #expect((revoked.result?["client"] as? [String: Any])?["state"] as? String == "revoked")
        #expect(
            f.recorder.directives.contains(
                .closeClient(agent.id, message: Messages.revoked("Claude"))))
        #expect(!exists(f.tokenPath("cursor")))
        let twice = await f.call("clients.revoke", ["id": agent.id.rawValue])
        #expect((twice.result?["client"] as? [String: Any])?["name"] as? String == "Claude")
        let afterRevoke = await f.call("clients.update", ["id": agent.id.rawValue, "name": "Back"])
        #expect(afterRevoke.code == "CONFLICT")
        #expect(afterRevoke.reason == "revoked")
        #expect(
            (await f.call("clients.revoke", ["id": "cli_01JD3R5V8Q2W6Y9Z0A1B2C3D4E"])).code
                == "NOT_FOUND")
        #expect(
            (await f.call("clients.revoke", ["id": "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E"])).code
                == "INVALID")

        // Set access: pause, resume, off; each becomes a directive.
        let paused = await f.call("clients.setAccess", ["agentsPaused": true])
        #expect(paused.result?["agentsPaused"] as? Bool == true)
        #expect(paused.result?["agentAccess"] as? Bool == true)
        #expect(f.recorder.directives.last == .setPaused(true))
        await f.setAccess(["agentsPaused": false])
        #expect(f.recorder.directives.last == .setPaused(false))
        await f.setAccess(["agentAccess": false])
        #expect(f.recorder.directives.last == .closeAgents(message: Messages.agentsOff))
        // Setting what is already set changes nothing and tells nobody.
        let before = f.recorder.directives.count
        await f.setAccess(["agentAccess": false, "agentsPaused": false])
        #expect(f.recorder.directives.count == before)
        #expect(f.recorder.changes.contains(.access))
    }

    @Test func sessionsAndPresence() async throws {
        let f = Fixture()
        let (agent, _, _) = try await callers(f)
        f.clock.advance(5)
        let one = f.service.sessionOpened(agent)
        let two = f.service.sessionOpened(agent)
        func count() async -> Int? {
            let clients = (await f.call("clients.list")).result?["clients"] as? [[String: Any]]
            return clients?.first { $0["label"] as? String == "cursor" }?["sessions"] as? Int
        }
        #expect(await count() == 2)
        #expect(f.recorder.presence.map(\.sessions) == [1, 2])
        #expect(f.recorder.presence.last?.connected == true)
        #expect(f.recorder.presence.last?.clientId == agent.id)
        f.service.sessionClosed(one)
        f.service.sessionClosed(one)
        #expect(await count() == 1)
        f.service.sessionClosed(two)
        #expect(await count() == 0)
        #expect(f.recorder.presence.map(\.connected) == [true, true, true, false])
        // Last seen is kept across a relaunch.
        f.relaunch()
        let clients = (await f.call("clients.list")).result?["clients"] as? [[String: Any]]
        let seen = clients?.first { $0["label"] as? String == "cursor" }?["lastSeenAt"] as? String
        #expect(seen == APITimestamp.format(f.clock.now))
        // The app's own session is not a client presence.
        _ = f.service.sessionOpened(f.app)
        #expect(f.recorder.presence.count == 4)
    }

    @Test func revokedClientsReportNoSessions() async throws {
        let f = Fixture()
        let (agent, _, _) = try await callers(f)
        _ = f.service.sessionOpened(agent)
        let r = await f.call("clients.revoke", ["id": agent.id.rawValue])
        #expect((r.result?["client"] as? [String: Any])?["sessions"] as? Int == 0)
    }

    final class FakeInbox: InboxCommands {
        let entries = Mutex<Set<String>>(["entry-0001"])
        func failed() async throws -> API.InboxFailedResult { API.InboxFailedResult(entries: []) }
        func retry(_ p: API.InboxEntryParams) async throws -> API.InboxRetryResult {
            guard entries.withLock({ $0.remove(p.id) }) != nil else {
                throw ServiceError.notFound("no failed Inbox entry \(p.id)", id: p.id)
            }
            return API.InboxRetryResult(status: "queued")
        }
        func discard(_ p: API.InboxEntryParams) async throws -> API.InboxDiscardResult {
            struct Boom: Error {}
            throw Boom()
        }
        func importWaiting() async -> Bool { true }
    }

    @Test func inboxCommandsGoToTheHostsImporter() async throws {
        let f = Fixture()
        let missing = await f.call("inbox.failed")
        #expect(missing.code == "LIBRARY_LOCKED")
        #expect(missing.reason == "inbox_unavailable")
        #expect(missing.error?["retryable"] as? Bool == true)
        // Params are still checked first.
        #expect((await f.call("inbox.retry", ["id": "x"])).code == "INVALID")

        f.service.setInbox(FakeInbox())
        #expect((await f.call("inbox.failed")).result?["entries"] as? [Any] != nil)
        #expect(
            (await f.call("inbox.retry", ["id": "entry-0001"])).result?["status"] as? String
                == "queued")
        #expect((await f.call("inbox.retry", ["id": "entry-0001"])).code == "NOT_FOUND")
        #expect((await f.call("inbox.discard", ["id": "entry-0001"])).code == "INTERNAL")
        f.service.setInbox(nil)
        #expect((await f.call("inbox.failed")).code == "LIBRARY_LOCKED")
    }

    /// The conformance scenario `22-clients.yaml`, replayed against this service (the socket
    /// lane will run the YAML itself once it can host service scenarios).
    @Test func theClientsScenario() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        try await f.create("agent")
        let agent = try f.identity("agent")
        _ = f.service.sessionOpened(agent)
        let cursor = try f.pair("cursor").get()
        let sketchy = try f.pair("sketchy").get()
        let list = try #require((await f.call("clients.list")).result)
        #expect(
            (list["pending"] as? [[String: Any]])?.map { $0["label"] as? String } == [
                "cursor", "sketchy",
            ])
        #expect(
            (await f.call("clients.setAccess", ["agentsPaused": false], as: agent)).code
                == "SCOPE_DENIED")

        let allowed = await f.call(
            "clients.answerPairing",
            ["requestId": cursor.requestId, "allow": true, "scopes": ["read", "destroy"]])
        #expect((allowed.result?["client"] as? [String: Any])?["scopes"] as? [String] == ["read"])
        guard case .paired(_, .welcome(let cursorIdentity)) = await cursor.outcome() else {
            Issue.record("cursor not paired")
            return
        }
        #expect(cursorIdentity.scopes == [.read])
        _ = await f.call("clients.answerPairing", ["requestId": sketchy.requestId, "allow": false])
        #expect(await sketchy.outcome() == .refused(Refusal(.denied, Messages.denied("sketchy"))))

        await f.setAccess(["agentAccess": false])
        #expect(
            f.service.checkAccess(cursorIdentity).failure?.error.details?["reason"]
                == .string("agents_off"))
        try await f.create("claude-code", setup: "claude_code")
        #expect((await f.call("clients.list")).result?["agentAccess"] as? Bool == false)
        await f.setAccess(["agentAccess": true])
        #expect((try f.service.checkAccess(cursorIdentity).get()).name == "cursor")
    }
}
