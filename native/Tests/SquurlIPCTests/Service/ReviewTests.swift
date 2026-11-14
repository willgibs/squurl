import Foundation
import SquurlModels
import Synchronization
import Testing

@testable import SquurlIPC

// The security review's findings, each pinned by a test that failed before its fix.

@Suite struct ReviewTests {
    func reason(_ result: Result<ClientIdentity, ServiceError>) -> String? {
        if case .failure(let e) = result, case .string(let r)? = e.error.details?["reason"] {
            return r
        }
        return nil
    }

    // MARK: The app is never a registered client

    @Test func createRefusesTheAppKind() async throws {
        let f = Fixture()
        let r = await f.call(
            "clients.create",
            [
                "kind": "app", "label": "shadow", "name": "Squurl", "scopes": ["settings"],
                "setup": "manual",
            ])
        #expect(r.code == "INVALID", "\(r.json)")
        #expect(r.reason == "kind_not_allowed")
        let clients = (await f.call("clients.list")).result?["clients"] as? [Any]
        #expect(clients?.isEmpty == true)
        #expect(!exists(f.tokenPath("shadow")))
    }

    @Test func anAppRecordOnDiskFailsClosed() async throws {
        let f = Fixture()
        try await f.create("cli", kind: "cli")
        let text = try String(contentsOfFile: f.registryPath, encoding: .utf8)
            .replacingOccurrences(of: "\"kind\":\"cli\"", with: "\"kind\":\"app\"")
        try Data(text.utf8).write(to: URL(fileURLWithPath: f.registryPath))
        f.relaunch()
        guard case .failedClosed(.corrupt) = f.service.status else {
            Issue.record("expected failed closed, got \(f.service.status)")
            return
        }
    }

    // MARK: Labels never reach the file system

    @Test(arguments: [
        "", ".", "..", "../x", "a/b", "/etc", "x\0y", "Cursor", "curſor", "café", "a\n",
        "a-\u{202E}b", String(repeating: "a", count: 33), "1abc", "-a", "a b", "a.token",
    ])
    func hostileLabelsAreRefusedEverywhere(label: String) async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        #expect(f.hello(label) == .unpaired(canRequest: false))
        #expect(
            f.hello(label, kind: "cli", token: "sqt_" + String(repeating: "A", count: 43))
                == .unpaired(canRequest: false))
        guard case .failure(let refusal) = f.pair(label, kind: "cli") else {
            Issue.record("a pairing request with label \(label.debugDescription) was accepted")
            return
        }
        #expect(refusal.reason == .clientMismatch)
        let r = await f.call(
            "clients.create",
            ["kind": "cli", "label": label, "name": "x", "scopes": [], "setup": "manual"])
        #expect(r.code == "INVALID")
        let creds = f.folder.appendingPathComponent("credentials").path
        #expect(((try? FileManager.default.contentsOfDirectory(atPath: creds)) ?? []).isEmpty)
        #expect(!exists(f.root.appendingPathComponent("x").path))
    }

    // MARK: Case-insensitive names

    /// On a case-insensitive volume a stray `Cursor.token` is the same entry as `cursor.token`.
    /// Renaming over it kept the stray spelling, and the next launch removed the live credential
    /// because its name did not spell an active label.
    @Test(arguments: ["Cursor.token", "CURSOR.token", "curſor.token"])
    func aCredentialUnderAFoldedNameSurvivesRelaunch(stray: String) async throws {
        let f = Fixture()
        _ = f.service.status
        let creds = f.folder.appendingPathComponent("credentials")
        #expect(
            FileManager.default.createFile(
                atPath: creds.appendingPathComponent(stray).path, contents: Data("old\n".utf8),
                attributes: [.posixPermissions: 0o600]))
        try await f.create("cursor", kind: "cli")
        f.relaunch()
        #expect(f.token("cursor") != nil, "the credential was removed at launch")
        _ = try f.identity("cursor", kind: "cli")
        let names = try FileManager.default.contentsOfDirectory(atPath: creds.path)
        #expect(names == ["cursor.token"], "\(names)")
    }

    // MARK: Restrictions hold even when they cannot be saved

    @Test func offPauseAndRevokeHoldWhenTheDiskIsFull() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        try await f.create("cursor")
        let cliRecord = try await f.create("cli", kind: "cli")
        struct DiskFull: Error {}
        f.relaunch(fault: { name, step in
            if name == "clients.json", step == .synced { throw DiskFull() }
        })
        let agent = try f.identity("cursor")
        let cli = try f.identity("cli", kind: "cli")
        let cliToken = try #require(f.token("cli"))

        // Turning something on is refused unsaved...
        let resume = await f.call("clients.setAccess", ["clearDeclined": ["zzz"]])
        #expect(resume.ok, "nothing to clear is no change: \(resume.json)")

        // ...but pausing holds now.
        let pause = await f.call("clients.setAccess", ["agentsPaused": true])
        #expect(pause.code == "INTERNAL")
        #expect(pause.reason == "not_saved", "\(pause.json)")
        #expect(reason(f.service.checkAccess(cli)) == "paused")
        #expect(f.recorder.directives.contains(.setPaused(true)))

        let off = await f.call("clients.setAccess", ["agentAccess": false])
        #expect(off.reason == "not_saved", "\(off.json)")
        #expect(reason(f.service.checkAccess(agent)) == "agents_off")
        #expect(f.recorder.directives.contains(.closeAgents(message: Messages.agentsOff)))
        if case .welcome = f.hello("cursor", token: f.token("cursor")) {
            Issue.record("an agent was welcomed after access was turned off")
        }

        // Turning access back on must not happen unsaved.
        let on = await f.call("clients.setAccess", ["agentAccess": true, "agentsPaused": false])
        #expect(on.code == "INTERNAL")
        #expect(on.reason != "not_saved")
        #expect(reason(f.service.checkAccess(agent)) == "agents_off")

        let id = try #require(cliRecord["id"] as? String)
        let revoke = await f.call("clients.revoke", ["id": id])
        #expect(revoke.reason == "not_saved", "\(revoke.json)")
        #expect(reason(f.service.checkAccess(cli)) == "revoked")
        #expect(!exists(f.tokenPath("cli")))
        #expect(
            f.recorder.directives.contains { if case .closeClient = $0 { true } else { false } })
        #expect(
            f.hello("cli", kind: "cli", token: cliToken)
                == .refused(Refusal(.revoked, Messages.revoked("cli"))))
    }

    // MARK: The extension's origin is checked on every request

    @Test func uncheckingABrowserLocksOutItsOpenSessions() async throws {
        let root = FileManager.default.temporaryDirectory
            .appendingPathComponent("squurl-service-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: root) }
        let chrome = "chrome-extension://abcdefghijklmnopabcdefghijklmnop/"
        let ticked = Mutex<Set<String>>([chrome])
        let service = ClientService(
            ClientService.Configuration(
                folder: root.appendingPathComponent("Squurl"),
                extensionOrigins: { ticked.withLock { $0 } }))
        let app = ClientIdentity.app(id: ClientID.generate())
        let body: [String: Any] = [
            "v": 1, "id": "r", "command": "clients.create",
            "params": [
                "kind": "extension", "label": "extension", "name": "Browser",
                "scopes": ["read", "add"], "setup": "extension",
            ],
        ]
        let created = Response(
            await service.handle(try JSONSerialization.data(withJSONObject: body), caller: app))
        #expect(created.ok)
        let token = try String(
            contentsOf: root.appendingPathComponent("Squurl/credentials/extension.token"),
            encoding: .utf8
        ).trimmingCharacters(in: .newlines)
        guard
            case .welcome(let identity) = service.authenticate(
                ClientHello(kind: "extension", label: "extension", token: token, origin: chrome))
        else {
            Issue.record("expected welcome")
            return
        }
        #expect((try? service.checkAccess(identity).get()) != nil)
        ticked.withLock { $0 = [] }
        #expect(reason(service.checkAccess(identity)) == "not_paired")
        // Ticked again, it works again; the command list comes from the kind, not the identity.
        ticked.withLock { $0 = [chrome] }
        var stripped = identity
        stripped.allowedCommands = nil
        #expect(
            (try? service.checkAccess(stripped).get())?.allowedCommands
                == Grants.extensionCommands)
    }

    // MARK: Failed closed says why

    @Test func aFailedClosedRegistryTellsRunningClientsWhy() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        try await f.create("cli", kind: "cli")
        let cli = try f.identity("cli", kind: "cli")
        try Data("{".utf8).write(to: URL(fileURLWithPath: f.registryPath))
        f.relaunch()
        guard case .failure(let error) = f.service.checkAccess(cli) else {
            Issue.record("a failed-closed registry admitted a client")
            return
        }
        #expect(error.error.message == Messages.registryUnavailable)
    }

    // MARK: Connections do not each force a synced write

    @Test func reconnectingDoesNotRewriteTheRegistryEveryTime() async throws {
        let f = Fixture()
        try await f.create("cli", kind: "cli")
        let writes = Mutex(0)
        f.relaunch(fault: { name, step in
            if name == "clients.json", step == .renamed { writes.withLock { $0 += 1 } }
        })
        let cli = try f.identity("cli", kind: "cli")
        for _ in 0..<25 {
            let t = f.service.sessionOpened(cli)
            f.service.sessionClosed(t)
        }
        #expect(writes.withLock { $0 } <= 1, "\(writes.withLock { $0 }) registry writes")
        #expect(f.recorder.presence.count == 50)
        f.clock.advance(61)
        let t = f.service.sessionOpened(cli)
        f.service.sessionClosed(t)
        #expect(writes.withLock { $0 } <= 2)
        f.relaunch()
        let clients = (await f.call("clients.list")).result?["clients"] as? [[String: Any]]
        #expect(clients?.first?["lastSeenAt"] as? String == APITimestamp.format(f.clock.now))
    }

    // MARK: Never write a registry the next launch would refuse

    @Test func aRegistryTooLargeToReadIsNeverWritten() throws {
        let f = Fixture()
        _ = f.service.status
        let files = RegistryFiles(path: f.folder.path, fault: nil)
        var big = Registry()
        let at = Date(timeIntervalSince1970: 1_800_000_000)
        for i in 0..<20_000 {
            big.clients.append(
                StoredClient(
                    id: ClientID.generate(at: at), label: "c\(i)",
                    name: String(repeating: "n", count: 120), kind: .cli, scopes: [.read],
                    state: .revoked, setup: .manual, tokenSha256: nil, createdAt: at))
        }
        #expect(try big.encoded().count > Registry.maxFileBytes)
        #expect(throws: ServiceError.self) { try files.save(big) }
        #expect(try files.load() == Registry())
    }
}

@Suite struct HammerTests {
    /// authenticate, checkAccess, the commands, pairing and sessions all at once. Whatever the
    /// interleaving, nothing comes out wider than the registry allows, and once the last revoke
    /// and "off" have returned, nothing gets in.
    @Test func everythingAtOnce() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        var labels: [(String, String)] = []
        for i in 0..<4 {
            try await f.create("a\(i)", scopes: ["read"])
            try await f.create("c\(i)", kind: "cli", scopes: ["read"])
            labels += [("a\(i)", "agent"), ("c\(i)", "cli")]
        }
        let tokens = labels.map { f.token($0.0)! }
        let identities = try labels.map { try f.identity($0.0, kind: $0.1) }
        let service = f.service!
        let app = f.app
        @Sendable func call(_ command: String, _ params: [String: Any]) async -> Response {
            let body: [String: Any] = ["v": 1, "id": "h", "command": command, "params": params]
            return Response(
                await service.handle(try! JSONSerialization.data(withJSONObject: body), caller: app)
            )
        }
        @Sendable func checkWidth(_ identity: ClientIdentity) {
            #expect(identity.kind == .agent || identity.kind == .cli)
            #expect(Set(identity.scopes).isSubset(of: Grants.scopes(for: identity.kind)))
            #expect(identity.allowedCommands == nil)
        }
        let pairs = zip(labels, zip(tokens, identities)).map { ($0.0, $0.1, $1.0, $1.1) }
        await withTaskGroup(of: Void.self) { group in
            for round in 0..<600 {
                let (label, kind, token, identity) = pairs[round % pairs.count]
                group.addTask {
                    switch round % 7 {
                    case 0:
                        if case .welcome(let i) = service.authenticate(
                            ClientHello(kind: kind, label: label, token: token))
                        {
                            checkWidth(i)
                            #expect(i.label == label)
                        }
                    case 1:
                        if case .success(let i) = service.checkAccess(identity) { checkWidth(i) }
                    case 2:
                        _ = await call(
                            "clients.setAccess", ["agentsPaused": round % 2 == 0])
                    case 3:
                        _ = await call(
                            "clients.update",
                            [
                                "id": identity.id.rawValue,
                                "scopes": round % 2 == 0 ? ["read", "settings"] : ["read", "add"],
                            ])
                    case 4:
                        let t = service.sessionOpened(identity)
                        _ = service.checkAccess(identity)
                        service.sessionClosed(t)
                    case 5:
                        let l = "p\(round)"
                        if case .success(let ticket) = service.requestPairing(
                            hello: ClientHello(kind: "cli", label: l),
                            claim: PairingClaim(kind: "cli", label: l, name: l, scopes: ["read"]),
                            executablePath: nil)
                        {
                            _ = await call(
                                "clients.answerPairing",
                                ["requestId": ticket.requestId, "allow": round % 2 == 0])
                            _ = ticket.current
                        }
                    default:
                        _ = await call("clients.list", [:])
                    }
                }
            }
        }
        // Lock everything down; afterwards nobody may get in, whatever ran before.
        await f.setAccess(["agentAccess": false])
        for identity in identities where identity.kind == .cli {
            #expect((await f.call("clients.revoke", ["id": identity.id.rawValue])).ok)
        }
        for ((label, kind), (token, identity)) in zip(labels, zip(tokens, identities)) {
            if case .success = f.service.checkAccess(identity) {
                Issue.record("\(label) still has access")
            }
            if case .welcome = f.hello(label, kind: kind, token: token) {
                Issue.record("\(label) was still welcomed")
            }
        }
    }
}
