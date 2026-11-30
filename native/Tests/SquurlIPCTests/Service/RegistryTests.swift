import Foundation
import SquurlModels
import Synchronization
import Testing

@testable import SquurlIPC

@Suite struct RegistryTests {
    func write(_ text: String, to path: String, mode: mode_t = 0o600) throws {
        try Data(text.utf8).write(to: URL(fileURLWithPath: path))
        chmod(path, mode)
    }

    func problem(_ f: Fixture) -> RegistryProblem? {
        if case .failedClosed(let p) = f.service.status { return p }
        return nil
    }

    @Test func aMissingRegistryIsNoClientsAndAgentsOff() async throws {
        let f = Fixture()
        #expect(f.service.status == .ready)
        let list = try #require((await f.call("clients.list")).result)
        #expect((list["clients"] as? [Any])?.isEmpty == true)
        #expect(list["agentAccess"] as? Bool == false)
        // Folders exist with their modes; nothing else was written.
        #expect(mode(f.folder.path) == 0o700)
        #expect(mode(f.folder.appendingPathComponent("credentials").path) == 0o700)
        #expect(!exists(f.registryPath))
    }

    @Test func filesHaveTheirModesAndHoldNoSecrets() async throws {
        let f = Fixture()
        try await f.create("cursor")
        let token = try #require(f.token("cursor"))
        #expect(mode(f.registryPath) == 0o600)
        #expect(mode(f.tokenPath("cursor")) == 0o600)
        let text = try String(contentsOfFile: f.registryPath, encoding: .utf8)
        #expect(!text.contains(token))
        #expect(!text.contains(String(token.dropFirst(4))))
        #expect(text.contains(ClientToken(token)!.sha256Hex))
        #expect(text.contains("\"version\":1"))
        #expect(text.contains("\"setup\":\"manual\""))
    }

    @Test func wrongModesAreReset() async throws {
        let f = Fixture()
        try await f.create("cli", kind: "cli")
        chmod(f.folder.path, 0o755)
        chmod(f.folder.appendingPathComponent("credentials").path, 0o777)
        chmod(f.registryPath, 0o644)
        f.relaunch()
        #expect(f.service.status == .ready)
        #expect(mode(f.folder.path) == 0o700)
        #expect(mode(f.folder.appendingPathComponent("credentials").path) == 0o700)
        #expect(mode(f.registryPath) == 0o600)
        _ = try f.identity("cli", kind: "cli")
    }

    @Test func aRegistryOthersCouldChangeFailsClosed() async throws {
        let f = Fixture()
        try await f.create("cli", kind: "cli")
        chmod(f.registryPath, 0o666)
        f.relaunch()
        guard case .unreadable = problem(f) else {
            Issue.record("not failed closed: \(f.service.status)")
            return
        }
        #expect(f.hello("cli", kind: "cli", token: f.token("cli")) == .unpaired(canRequest: false))
    }

    @Test func corruptRegistriesFailClosedAndAreKept() async throws {
        let cases: [(String, (RegistryProblem) -> Bool)] = [
            ("", { if case .corrupt = $0 { true } else { false } }),
            (
                "{\"version\":1,\"agentAccess\":tr",
                { if case .corrupt = $0 { true } else { false } }
            ),
            ("not json", { if case .corrupt = $0 { true } else { false } }),
            ("{\"version\":1}", { if case .corrupt = $0 { true } else { false } }),
            (
                "{\"version\":0,\"agentAccess\":true,\"agentsPaused\":false,\"declined\":[],\"clients\":[]}",
                { if case .corrupt = $0 { true } else { false } }
            ),
            (
                "{\"version\":2,\"agentAccess\":true,\"agentsPaused\":false,\"declined\":[],\"clients\":[]}",
                { $0 == .newerFormat(2) }
            ),
            (
                "{\"version\":1,\"agentAccess\":true,\"agentsPaused\":false,\"declined\":[\"Bad\"],\"clients\":[]}",
                { if case .corrupt = $0 { true } else { false } }
            ),
        ]
        for (text, matches) in cases {
            let f = Fixture()
            await f.setAccess(["agentAccess": true])
            try await f.create("cursor")
            let token = f.token("cursor")
            try write(text, to: f.registryPath)
            f.relaunch()
            let p = try #require(problem(f), "\(text) was accepted")
            #expect(matches(p), "\(text): \(p)")
            // Nobody is trusted, nothing can change, nothing was reset.
            #expect(f.hello("cursor", token: token) == .unpaired(canRequest: false))
            #expect(f.hello("cli", kind: "cli") == .unpaired(canRequest: false))
            #expect(f.pair("cli", kind: "cli").failure?.reason == .pairingBusy)
            let list = try #require((await f.call("clients.list")).result)
            #expect(list["registryUnavailable"] as? Bool == true)
            #expect((list["clients"] as? [Any])?.isEmpty == true)
            let write = await f.call("clients.setAccess", ["agentAccess": false])
            #expect(write.code == "CONFLICT")
            #expect(write.reason == "registry_unavailable")
            #expect(try String(contentsOfFile: f.registryPath, encoding: .utf8) == text)
            #expect(exists(f.tokenPath("cursor")))
            // Still failed closed after another launch.
            f.relaunch()
            #expect(problem(f) != nil)
        }
    }

    @Test func duplicateRecordsAreCorrupt() async throws {
        let f = Fixture()
        try await f.create("cursor")
        var text = try String(contentsOfFile: f.registryPath, encoding: .utf8)
        // Two active records with one label.
        let start = try #require(text.range(of: "[{"))
        let end = try #require(text.range(of: "}]", options: .backwards))
        let record = String(text[text.index(after: start.lowerBound)...end.lowerBound])
        text.insert(contentsOf: record + ",", at: text.index(after: start.lowerBound))
        try write(text, to: f.registryPath)
        f.relaunch()
        #expect(problem(f) != nil)
    }

    @Test func resetIsTheExplicitWayOut() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        try await f.create("cursor")
        try write("garbage", to: f.registryPath)
        f.relaunch()
        #expect(problem(f) != nil)
        let kept = try #require(try f.service.resetRegistry())
        #expect(kept.hasPrefix("clients.json.unusable-"))
        #expect(
            try String(contentsOfFile: f.folder.appendingPathComponent(kept).path, encoding: .utf8)
                == "garbage")
        #expect(f.service.status == .ready)
        let list = try #require((await f.call("clients.list")).result)
        #expect((list["clients"] as? [Any])?.isEmpty == true)
        #expect(list["agentAccess"] as? Bool == false)
        // Old credentials are gone with the registry that vouched for them.
        #expect(!exists(f.tokenPath("cursor")))
        #expect(f.recorder.changes.contains(.clients))
        // With nothing to keep aside, a reset still starts afresh.
        #expect(try f.service.resetRegistry() == nil)
    }

    @Test func linksAreNeverFollowed() async throws {
        let f = Fixture()
        try await f.create("cli", kind: "cli")
        let outside = f.root.appendingPathComponent("outside.json").path
        try write("{}", to: outside)

        // The registry replaced by a link: failed closed, the target untouched.
        try FileManager.default.removeItem(atPath: f.registryPath)
        symlink(outside, f.registryPath)
        f.relaunch()
        guard case .unreadable = problem(f) else {
            Issue.record("followed a link: \(f.service.status)")
            return
        }
        #expect(try String(contentsOfFile: outside, encoding: .utf8) == "{}")
        // Reset moves the link itself aside; its target is never touched.
        #expect(try f.service.resetRegistry() != nil)
        #expect(try String(contentsOfFile: outside, encoding: .utf8) == "{}")
        #expect(f.service.status == .ready)
    }

    @Test func aLinkedFolderFailsClosedAndCannotBeReset() async throws {
        let f = Fixture()
        try await f.create("cli", kind: "cli")
        let elsewhere = f.root.appendingPathComponent("elsewhere")
        let credentials = f.folder.appendingPathComponent("credentials")
        try FileManager.default.moveItem(at: credentials, to: elsewhere)
        symlink(elsewhere.path, credentials.path)
        f.relaunch()
        guard case .unsafeFolder = problem(f) else {
            Issue.record("accepted a linked folder: \(f.service.status)")
            return
        }
        #expect(throws: RegistryProblem.self) { try f.service.resetRegistry() }

        // The support folder itself as a link.
        let g = Fixture()
        try FileManager.default.createDirectory(at: g.root, withIntermediateDirectories: true)
        try? FileManager.default.removeItem(at: g.folder)
        try FileManager.default.createDirectory(at: elsewhere, withIntermediateDirectories: true)
        symlink(elsewhere.path, g.folder.path)
        g.relaunch()
        guard case .unsafeFolder = problem(g) else {
            Issue.record("accepted a linked support folder: \(g.service.status)")
            return
        }
    }

    @Test func aPlantedLinkAtATokenPathIsReplacedNotWrittenThrough() async throws {
        let f = Fixture()
        _ = f.service.status
        let outside = f.root.appendingPathComponent("victim").path
        try write("precious", to: outside)
        symlink(outside, f.tokenPath("cli"))
        try await f.create("cli", kind: "cli")
        #expect(try String(contentsOfFile: outside, encoding: .utf8) == "precious")
        var st = stat()
        lstat(f.tokenPath("cli"), &st)
        #expect((st.st_mode & S_IFMT) == S_IFREG)
        _ = try f.identity("cli", kind: "cli")
    }

    @Test func leftoversAreCleanedAtLaunch() async throws {
        let f = Fixture()
        try await f.create("cli", kind: "cli")
        let creds = f.folder.appendingPathComponent("credentials").path
        try write("x", to: "\(creds)/.cli.token.0011223344556677.tmp")
        try write("x", to: "\(f.folder.path)/.clients.json.0011223344556677.tmp")
        try write("sqt_orphan\n", to: f.tokenPath("orphan"))
        try write("keep", to: "\(creds)/notes.txt")
        f.relaunch()
        #expect(!exists("\(creds)/.cli.token.0011223344556677.tmp"))
        #expect(!exists("\(f.folder.path)/.clients.json.0011223344556677.tmp"))
        #expect(!exists(f.tokenPath("orphan")))
        #expect(exists("\(creds)/notes.txt"))
        _ = try f.identity("cli", kind: "cli")
    }

    @Test func grantsReadFromDiskAreNarrowedNeverWidened() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        try await f.create("cursor", scopes: ["read"])
        let text = try String(contentsOfFile: f.registryPath, encoding: .utf8)
            .replacingOccurrences(
                of: "\"scopes\":[\"read\"]", with: "\"scopes\":[\"read\",\"settings\",\"destroy\"]")
        try write(text, to: f.registryPath)
        f.relaunch()
        #expect(try f.identity("cursor").scopes == [.read])
    }
}

@Suite struct CrashTests {
    /// A fault hook that "crashes" the first time `file` reaches `step`.
    func crash(at file: String, _ step: FileStep) -> FaultHook {
        let armed = Mutex(true)
        return { name, s in
            guard name == file, s == step,
                armed.withLock({
                    let was = $0
                    $0 = false
                    return was
                })
            else { return }
            throw SimulatedCrash()
        }
    }

    func noTemporaryFiles(_ f: Fixture) {
        let names =
            ((try? FileManager.default.contentsOfDirectory(atPath: f.folder.path)) ?? [])
            + ((try? FileManager.default.contentsOfDirectory(
                atPath: f.folder.appendingPathComponent("credentials").path)) ?? [])
        #expect(!names.contains { $0.hasSuffix(".tmp") }, "\(names)")
    }

    @Test(
        arguments: ["cursor.token", "clients.json"], FileStep.allCases.filter { $0 != .unlinked })
    func createIsAllOrNothing(file: String, step: FileStep) async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        f.relaunch(fault: crash(at: file, step))
        _ = await f.call(
            "clients.create",
            [
                "kind": "agent", "label": "cursor", "name": "Cursor", "scopes": ["read"],
                "setup": "manual",
            ])
        f.relaunch()
        #expect(f.service.status == .ready)
        let list = try #require((await f.call("clients.list")).result)
        #expect(list["agentAccess"] as? Bool == true)
        let clients = list["clients"] as? [[String: Any]] ?? []
        if clients.isEmpty {
            #expect(!exists(f.tokenPath("cursor")), "a credential file with no client")
            #expect(f.hello("cursor") == .unpaired(canRequest: true))
        } else {
            #expect(clients.count == 1)
            _ = try f.identity("cursor")
        }
        // A crash after the registry landed must keep the client.
        if file == "clients.json", step == .folderSynced { #expect(clients.count == 1) }
        noTemporaryFiles(f)
    }

    @Test(arguments: [
        ("clients.json", FileStep.tempCreated), ("clients.json", .written),
        ("clients.json", .synced),
        ("clients.json", .renamed), ("clients.json", .folderSynced), ("cursor.token", .unlinked),
    ])
    func revokeIsAllOrNothing(file: String, step: FileStep) async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        let id = try #require((try await f.create("cursor"))["id"] as? String)
        let token = try #require(f.token("cursor"))
        f.relaunch(fault: crash(at: file, step))
        _ = await f.call("clients.revoke", ["id": id])
        f.relaunch()
        let clients = (await f.call("clients.list")).result?["clients"] as? [[String: Any]] ?? []
        let state = clients.first?["state"] as? String
        switch state {
        case "active":
            _ = try f.identity("cursor")
        case "revoked":
            #expect(!exists(f.tokenPath("cursor")), "the next launch removes a revoked file")
            #expect(
                f.hello("cursor", token: token)
                    == .refused(Refusal(.revoked, Messages.revoked("cursor"))))
        default:
            Issue.record("lost the client: \(clients)")
        }
        if step == .folderSynced || step == .unlinked { #expect(state == "revoked") }
        noTemporaryFiles(f)
    }

    @Test(arguments: FileStep.allCases.filter { $0 != .unlinked })
    func setAccessIsOldOrNew(step: FileStep) async throws {
        let f = Fixture()
        await f.setAccess(["agentsPaused": true])
        f.relaunch(fault: crash(at: "clients.json", step))
        _ = await f.call("clients.setAccess", ["agentAccess": true, "agentsPaused": false])
        f.relaunch()
        let list = try #require((await f.call("clients.list")).result)
        let pair = (list["agentAccess"] as? Bool, list["agentsPaused"] as? Bool)
        #expect(pair == (false, true) || pair == (true, false), "\(pair)")
        noTemporaryFiles(f)
    }

    @Test(arguments: ["cli.token", "clients.json"], [FileStep.written, .renamed, .folderSynced])
    func allowingAPairingIsAllOrNothing(file: String, step: FileStep) async throws {
        let f = Fixture()
        f.relaunch(fault: crash(at: file, step))
        let ticket = try f.pair("cli", kind: "cli").get()
        _ = await f.call("clients.answerPairing", ["requestId": ticket.requestId, "allow": true])
        f.relaunch()
        let clients = (await f.call("clients.list")).result?["clients"] as? [[String: Any]] ?? []
        if clients.isEmpty {
            #expect(!exists(f.tokenPath("cli")))
        } else {
            _ = try f.identity("cli", kind: "cli")
        }
        noTemporaryFiles(f)
    }

    @Test func aFailedWriteChangesNothingInMemory() async throws {
        let f = Fixture()
        struct DiskFull: Error {}
        f.relaunch(fault: { name, step in
            if name == "clients.json", step == .synced { throw DiskFull() }
        })
        let r = await f.call("clients.setAccess", ["agentAccess": true])
        #expect(r.code == "INTERNAL")
        let create = await f.call(
            "clients.create",
            ["kind": "cli", "label": "cli", "name": "CLI", "scopes": [], "setup": "manual"])
        #expect(create.code == "INTERNAL")
        // The credential file written first was taken back.
        #expect(!exists(f.tokenPath("cli")))
        #expect(f.hello("cli", kind: "cli") == .unpaired(canRequest: true))
        let list = try #require((await f.call("clients.list")).result)
        #expect(list["agentAccess"] as? Bool == false)
        #expect((list["clients"] as? [Any])?.isEmpty == true)
        noTemporaryFiles(f)
    }
}

@Suite struct ConcurrencyTests {
    @Test func concurrentCreatesAllLand() async throws {
        let f = Fixture()
        let service = f.service!
        let app = f.app
        await withTaskGroup(of: Void.self) { group in
            for i in 0..<40 {
                group.addTask {
                    let body: [String: Any] = [
                        "v": 1, "id": "r\(i)", "command": "clients.create",
                        "params": [
                            "kind": "cli", "label": "c\(i)", "name": "C\(i)", "scopes": ["read"],
                            "setup": "manual",
                        ],
                    ]
                    _ = await service.handle(
                        try! JSONSerialization.data(withJSONObject: body), caller: app)
                }
            }
        }
        f.relaunch()
        let clients = (await f.call("clients.list")).result?["clients"] as? [[String: Any]] ?? []
        #expect(clients.count == 40)
        for i in 0..<40 { _ = try f.identity("c\(i)", kind: "cli") }
    }

    @Test func oneLabelOneWinner() async throws {
        let f = Fixture()
        let service = f.service!
        let app = f.app
        let codes = await withTaskGroup(of: String.self) { group in
            for i in 0..<20 {
                group.addTask {
                    let body: [String: Any] = [
                        "v": 1, "id": "r\(i)", "command": "clients.create",
                        "params": [
                            "kind": "cli", "label": "same", "name": "S", "scopes": [],
                            "setup": "manual",
                        ],
                    ]
                    let r = Response(
                        await service.handle(
                            try! JSONSerialization.data(withJSONObject: body), caller: app))
                    return r.ok ? "ok" : r.code ?? "?"
                }
            }
            return await group.reduce(into: [String]()) { $0.append($1) }
        }
        #expect(codes.filter { $0 == "ok" }.count == 1)
        #expect(codes.filter { $0 == "CONFLICT" }.count == 19)
    }

    @Test func concurrentPairingRespectsTheLimits() async throws {
        let f = Fixture()
        let service = f.service!
        let accepted = await withTaskGroup(of: Bool.self) { group in
            for i in 0..<30 {
                group.addTask {
                    let label = "p\(i)"
                    let r = service.requestPairing(
                        hello: ClientHello(kind: "cli", label: label),
                        claim: PairingClaim(kind: "cli", label: label, name: label, scopes: []),
                        executablePath: nil)
                    if case .success = r { return true }
                    return false
                }
            }
            return await group.reduce(into: 0) { if $1 { $0 += 1 } }
        }
        #expect(accepted == PairingLimits().maxNewPerWindow)
    }

    @Test func sessionCountsSurviveConcurrency() async throws {
        let f = Fixture()
        try await f.create("cli", kind: "cli")
        let identity = try f.identity("cli", kind: "cli")
        let service = f.service!
        await withTaskGroup(of: Void.self) { group in
            for _ in 0..<50 {
                group.addTask {
                    let t = service.sessionOpened(identity)
                    service.sessionClosed(t)
                    service.sessionClosed(t)
                }
            }
        }
        let clients = (await f.call("clients.list")).result?["clients"] as? [[String: Any]]
        #expect(clients?.first?["sessions"] as? Int == 0)
        #expect(f.recorder.presence.count == 100)
        #expect(f.recorder.presence.filter { !$0.connected }.isEmpty == false)
    }
}
