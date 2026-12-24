import Foundation
import SquurlModels
import Synchronization
import Testing

@testable import SquurlIPC

/// Opens a `FakeSession` per core session; `hold` keeps `openSession` waiting until opened.
final class FakeOpener: CoreSessionOpener {
    let hold: Gate?
    let entered = Probe()
    let opened = Mutex<[ClientIdentity]>([])
    let sessions = Mutex<[FakeSession]>([])

    init(hold: Gate? = nil) { self.hold = hold }

    func library() async -> SocketLibrary? {
        SocketLibrary(id: "lib_01JD3R5V8Q2W6Y9Z0A1B2C3D4E", name: "Main", root: "/tmp/Main")
    }

    func openSession(for client: ClientIdentity) async throws -> any SocketSession {
        opened.withLock { $0.append(client) }
        entered.hit()
        await hold?.wait()
        let session = FakeSession(label: client.label, gate: Gate())
        sessions.withLock { $0.append(session) }
        return session
    }
}

/// The real service behind a real socket server, through `ServiceJoin`.
struct JoinRig {
    let f: Fixture
    let place = Place()
    let lock: InstanceLock
    let server: SocketServer
    let join: ServiceJoin
    let opener: FakeOpener

    init(_ f: Fixture, opener: FakeOpener = FakeOpener(), timing: ServiceJoin.Timing = .init())
        throws
    {
        self.f = f
        self.opener = opener
        var timing = timing
        timing.poll = .milliseconds(20)
        let join = ServiceJoin(
            service: f.service, opener: opener, timing: timing, interface: { _ in })
        self.join = join
        lock = try InstanceLock.acquire(place.location)
        server = try SocketServer.start(
            location: place.location, lock: lock, authenticator: join, sessions: join,
            onChange: { join.connectionChanged($0) })
        join.attach(server)
        var hooks = f.recorder.hooks
        hooks.directive = { join.apply($0) }
        f.service.setHooks(hooks)
    }

    /// A raw connection that has sent `hello` and read the first answer.
    func connect(
        _ label: String, kind: API.ClientKind = .agent, token: String? = nil, origin: String? = nil,
        events: Set<String> = []
    ) async throws -> (RawSocket, [String: Any]) {
        let socket = try RawSocket(path: server.path)
        let hello = SocketHello(
            kind: kind, label: label, name: label, token: token, origin: origin, events: events)
        return (socket, try await socket.handshake(hello))
    }

    func paired(
        _ label: String, kind: API.ClientKind = .agent, origin: String? = nil,
        events: Set<String> = []
    ) async throws -> RawSocket {
        try await f.create(
            label, kind: kind.rawValue, setup: kind == .extension ? "extension" : "manual")
        let (socket, welcome) = try await connect(
            label, kind: kind, token: f.token(label), origin: origin, events: events)
        #expect(welcome["control"] as? String == "welcome", "\(welcome)")
        return socket
    }

    func finish() {
        server.stop()
        place.remove()
    }
}

func pairLine(_ label: String) -> Data {
    Control.serialize(["control": "pair", "kind": "agent", "label": label, "name": label])
}

/// Waits up to 20 seconds for `done`.
func until(_ done: () -> Bool) async throws {
    let deadline = ContinuousClock.now + .seconds(20)
    while !done() {
        try #require(ContinuousClock.now < deadline, "never happened")
        try await Task.sleep(for: .milliseconds(20))
    }
}

func line(_ socket: RawSocket) async throws -> [String: Any] {
    json(try #require(try await socket.readLine()))
}

@Suite struct JoinTests {
    @Test func requestsRunAsTheClientWithItsCurrentScopes() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        let rig = try JoinRig(f)
        defer { rig.finish() }
        let socket = try await rig.paired("cursor")
        try await socket.writeLine(request("r-1"))
        #expect((try await line(socket))["status"] as? String == "ok")
        let id = try #require(rig.opener.opened.withLock { $0.first?.id.rawValue })
        let r = await f.call("clients.update", ["id": id, "scopes": ["read"]])
        #expect(r.ok, "\(r.json)")
        #expect((try await line(socket))["scopes"] as? [String] == ["read"])
        try await socket.writeLine(request("r-2"))
        #expect((try await line(socket))["status"] as? String == "ok")
        // A second core session, opened with the new scopes; the identity is the same client.
        let opened = rig.opener.opened.withLock { $0 }
        #expect(opened.map(\.scopes) == [[.read, .add, .organize], [.read]])
        #expect(Set(opened.map(\.id.rawValue)) == [id])
        // A settings command is the service's, and refused for an agent.
        try await socket.writeLine(request("r-3", "clients.list"))
        #expect(Response(try #require(try await socket.readLine())).code == "SCOPE_DENIED")
    }

    @Test func aPauseDuringTheHandshakeIsSentAfterWelcome() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        let hold = Gate()
        let rig = try JoinRig(f, opener: FakeOpener(hold: hold))
        defer { rig.finish() }
        try await f.create("cursor")
        let socket = try RawSocket(path: rig.server.path)
        try await socket.writeLine(
            SocketHello(kind: .agent, label: "cursor", name: "c", token: f.token("cursor"))
                .encoded())
        try await rig.opener.entered.wait()
        await f.setAccess(["agentsPaused": true])
        hold.open()
        let welcome = try await line(socket)
        #expect(welcome["state"] as? String == "active")
        #expect((try await line(socket))["state"] as? String == "paused")
        try await socket.writeLine(request("r-1"))
        #expect(Response(try #require(try await socket.readLine())).reason == "paused")
        await f.setAccess(["agentsPaused": false])
        #expect((try await line(socket))["state"] as? String == "active")
    }

    @Test func pausingOneClientIsToldToItsConnectionsAlone() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        let rig = try JoinRig(f)
        defer { rig.finish() }
        let cursor = try await rig.paired("cursor")
        let other = try await rig.paired("other")
        let id = try #require(
            ((await f.call("clients.list")).result?["clients"] as? [[String: Any]])?
                .first { $0["label"] as? String == "cursor" }?["id"] as? String)
        #expect((await f.call("clients.setPaused", ["id": id, "paused": true])).ok)
        #expect((try await line(cursor))["state"] as? String == "paused")
        try await cursor.writeLine(request("r-1"))
        #expect(Response(try #require(try await cursor.readLine())).reason == "paused")
        try await other.writeLine(request("r-2"))
        #expect((try await line(other))["status"] as? String == "ok")
        #expect((await f.call("clients.setPaused", ["id": id, "paused": false])).ok)
        #expect((try await line(cursor))["state"] as? String == "active")
    }

    /// Pushes one `changes` event marked `n` into the core session of `label`.
    func change(_ rig: JoinRig, _ label: String, _ n: Int) throws {
        let session = try #require(rig.opener.sessions.withLock { $0.first { $0.label == label } })
        session.eventSink?.yield(Control.serialize(["event": "changes", "data": ["n": n]]))
    }

    func held(_ rig: JoinRig, _ label: String) -> Int {
        rig.server.connections.first { $0.client?.label == label }?.heldEvents ?? -1
    }

    func heard(_ socket: RawSocket) async throws -> Int? {
        let event = try await line(socket)
        #expect(event["event"] as? String == "changes", "\(event)")
        return (event["data"] as? [String: Any])?["n"] as? Int
    }

    @Test func aPausedConnectionIsSentNoEventAndNothingIsReplayed() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        let rig = try JoinRig(f)
        defer { rig.finish() }
        let cursor = try await rig.paired("cursor", events: ["changes"])
        let other = try await rig.paired("other", events: ["changes"])
        // The extension is not pausable: it hears every change, even paused alone.
        let browser = try await rig.paired(
            "extension", kind: .extension, origin: try #require(f.origins.first),
            events: ["changes"])
        let clients = (await f.call("clients.list")).result?["clients"] as? [[String: Any]]
        let ids = Dictionary(
            uniqueKeysWithValues: (clients ?? []).compactMap { c in
                (c["label"] as? String).flatMap { l in (c["id"] as? String).map { (l, $0) } }
            })
        // Paused alone while connected: the other agent still hears every change.
        let id = try #require(ids["cursor"])
        let extensionId = try #require(ids["extension"])
        #expect((await f.call("clients.setPaused", ["id": id, "paused": true])).ok)
        #expect((await f.call("clients.setPaused", ["id": extensionId, "paused": true])).ok)
        #expect((try await line(cursor))["state"] as? String == "paused")
        try change(rig, "cursor", 1)
        try change(rig, "other", 1)
        try change(rig, "extension", 1)
        #expect(try await heard(other) == 1)
        #expect(try await heard(browser) == 1)
        try await until { held(rig, "cursor") == 1 }
        #expect((await f.call("clients.setPaused", ["id": extensionId, "paused": false])).ok)
        #expect((await f.call("clients.setPaused", ["id": id, "paused": false])).ok)
        #expect((try await line(cursor))["state"] as? String == "active")
        try change(rig, "cursor", 2)
        #expect(try await heard(cursor) == 2)
        // Every agent paused while connected.
        await f.setAccess(["agentsPaused": true])
        #expect((try await line(cursor))["state"] as? String == "paused")
        #expect((try await line(other))["state"] as? String == "paused")
        try change(rig, "cursor", 3)
        try change(rig, "other", 3)
        try change(rig, "extension", 3)
        #expect(try await heard(browser) == 3)
        try await until { held(rig, "cursor") == 2 && held(rig, "other") == 1 }
        #expect(held(rig, "extension") == 0)
        // Paused at `hello`.
        let late = try await rig.paired("late", events: ["changes"])
        try change(rig, "late", 4)
        try await until { held(rig, "late") == 1 }
        await f.setAccess(["agentsPaused": false])
        for socket in [cursor, other, late] {
            #expect((try await line(socket))["state"] as? String == "active")
        }
        for label in ["cursor", "other", "late"] { try change(rig, label, 5) }
        for socket in [cursor, other, late] { #expect(try await heard(socket) == 5) }
    }

    @Test func revokeAndAgentAccessOffCloseLiveConnections() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        let rig = try JoinRig(f)
        defer { rig.finish() }
        let a = try await rig.paired("first")
        let b = try await rig.paired("second")
        let cli = try await rig.paired("tool", kind: .cli)
        let id = try #require(rig.opener.opened.withLock { $0.first?.id.rawValue })
        #expect((await f.call("clients.revoke", ["id": id])).ok)
        let bye = try await line(a)
        #expect(bye["reason"] as? String == "revoked")
        await f.setAccess(["agentAccess": false])
        #expect((try await line(b))["reason"] as? String == "agents_off")
        // The CLI is not an agent: it stays.
        try await cli.writeLine(request("r-1"))
        #expect((try await line(cli))["status"] as? String == "ok")
    }

    @Test func pairingInsideTheHandshake() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        let rig = try JoinRig(f)
        defer { rig.finish() }
        let (socket, unpaired) = try await rig.connect("cursor")
        #expect(unpaired["canRequest"] as? Bool == true)
        try await socket.writeLine(request("r-0", "library.info"))
        #expect(Response(try #require(try await socket.readLine())).reason == "not_paired")
        try await socket.writeLine(
            Control.serialize([
                "control": "pair", "kind": "agent", "label": "cursor", "name": "Cursor",
                "scopes": ["read"],
            ]))
        #expect((try await line(socket))["state"] as? String == "pending")
        let pending = (await f.call("clients.list")).result?["pending"] as? [[String: Any]]
        let requestId = try #require(pending?.first?["requestId"] as? String)
        let r = await f.call("clients.answerPairing", ["requestId": requestId, "allow": true])
        // The waiting connection counts as the client's session at once.
        #expect((r.result?["client"] as? [String: Any])?["sessions"] as? Int == 1)
        #expect((try await line(socket))["control"] as? String == "paired")
        let welcome = try await line(socket)
        #expect((welcome["client"] as? [String: Any])?["name"] as? String == "Cursor")
    }

    @Test func aTimedOutPairingStaysPendingAndADroppedOneIsWithdrawn() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        var timing = ServiceJoin.Timing()
        timing.pairingWait = .milliseconds(300)
        let rig = try JoinRig(f, timing: timing)
        defer { rig.finish() }
        // The hooks call back into the service and the join: a withdrawal holds neither lock.
        var hooks = f.recorder.hooks
        let recorded = hooks.pairing
        hooks.pairing = { [service = f.service!, join = rig.join] event in
            service.sweep()
            join.browserManifestsRewritten()
            recorded(event)
        }
        hooks.directive = { [join = rig.join] in join.apply($0) }
        f.service.setHooks(hooks)
        // Timed out: refused, the request stays for the person to answer later.
        let (slow, _) = try await rig.connect("slow")
        try await slow.writeLine(pairLine("slow"))
        _ = try await line(slow)
        #expect((try await line(slow))["reason"] as? String == "pairing_timeout")
        // Dropped: the program that asked has gone, so its request is withdrawn.
        let (gone, _) = try await rig.connect("gone")
        try await gone.writeLine(pairLine("gone"))
        _ = try await line(gone)
        let requestId = try #require(
            f.service.state.withLock { s in s.pending.last?.request.requestId })
        gone.shutdownWrite()
        try await until { resolutions(f).contains("\(requestId) cancelled") }
        let pending = (await f.call("clients.list")).result?["pending"] as? [[String: Any]]
        #expect(pending?.compactMap { $0["label"] as? String } == ["slow"])
        let r = await f.call("clients.answerPairing", ["requestId": requestId, "allow": true])
        #expect(r.code == "NOT_FOUND")
        #expect(f.token("gone") == nil)
        #expect(resolutions(f) == ["\(requestId) cancelled"])
    }

    @Test func stoppingTheServerWithdrawsEachPendingRequestOnce() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        let rig = try JoinRig(f)
        let (socket, _) = try await rig.connect("asker")
        try await socket.writeLine(pairLine("asker"))
        _ = try await line(socket)
        let requestId = try #require(
            f.service.state.withLock { s in s.pending.last?.request.requestId })
        // Quitting closes every connection at once, the asking one mid-handshake.
        rig.finish()
        while try await socket.readLine("the end of the connection") != nil {}
        try await until { !resolutions(f).isEmpty }
        #expect(resolutions(f) == ["\(requestId) cancelled"])
        #expect(f.service.state.withLock { s in s.pending.isEmpty })
    }

    @Test func aCloseRacingAnAnswerEndsWithOneOutcome() async throws {
        let f = Fixture()
        f.limits.maxNewPerWindow = 100
        f.relaunch()
        await f.setAccess(["agentAccess": true])
        let rig = try JoinRig(f)
        defer { rig.finish() }
        for (n, allow) in [true, false, true, false].enumerated() {
            let label = "racer\(n)"
            let (socket, _) = try await rig.connect(label)
            try await socket.writeLine(pairLine(label))
            _ = try await line(socket)
            let requestId = try #require(
                f.service.state.withLock { s in s.pending.last?.request.requestId })
            async let answer = f.call(
                "clients.answerPairing", ["requestId": requestId, "allow": allow])
            socket.shutdownWrite()
            let r = await answer
            // The server closes its side only after the join has returned, so by end of file
            // any withdrawal has run, hooks and all, whichever side won.
            while try await socket.readLine("the end of the connection") != nil {}
            #expect(f.service.state.withLock { s in s.pending.isEmpty })
            let ended = resolutions(f).filter { $0.hasPrefix("\(requestId) ") }
            #expect(ended.count == 1, "\(ended)")
            if ended == ["\(requestId) cancelled"] {
                #expect(r.code == "NOT_FOUND", "\(r.json)")
                #expect(f.token(label) == nil)
            } else {
                #expect(r.ok, "\(r.json)")
                #expect(ended == ["\(requestId) \(allow ? "approved" : "denied")"])
                #expect((f.token(label) != nil) == allow)
            }
        }
    }

    @Test func aFailedClosedRegistryRefusesEveryToken() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        try await f.create("cursor")
        let token = f.token("cursor")
        try Data("{not json".utf8).write(to: URL(fileURLWithPath: f.registryPath))
        f.relaunch()
        let rig = try JoinRig(f)
        defer { rig.finish() }
        let (socket, answer) = try await rig.connect("cursor", token: token)
        #expect(answer["control"] as? String == "unpaired")
        #expect(answer["canRequest"] as? Bool == false)
        #expect(try await socket.readLine() == nil)
    }

    @Test func aRestrictionThatCannotBeSavedStillReachesConnections() async throws {
        let f = Fixture()
        final class Flag: Sendable { let on = Mutex(false) }
        let failing = Flag()
        f.relaunch(fault: { file, step in
            struct DiskFull: Error {}
            if failing.on.withLock({ $0 }), file == "clients.json", step == .written {
                throw DiskFull()
            }
        })
        await f.setAccess(["agentAccess": true])
        let rig = try JoinRig(f)
        defer { rig.finish() }
        let socket = try await rig.paired("cursor")
        failing.on.withLock { $0 = true }
        let r = await f.call("clients.setAccess", ["agentsPaused": true])
        #expect(r.code == "INTERNAL")
        #expect(r.reason == "not_saved")
        #expect((try await line(socket))["state"] as? String == "paused")
    }

    @Test func rewrittenManifestsCloseExtensionSessions() async throws {
        let f = Fixture()
        let rig = try JoinRig(f)
        defer { rig.finish() }
        let origin = try #require(f.origins.first)
        let socket = try await rig.paired("extension", kind: .extension, origin: origin)
        rig.join.browserManifestsRewritten()
        #expect((try await line(socket))["reason"] as? String == "origins_changed")
    }
}

/// A request naming `batchId` (or not), for the batch tests.
func write(_ id: String, batch: String? = nil, _ command: String = "items.update") -> Data {
    var envelope: [String: Any] = ["v": 1, "id": id, "command": command, "params": [:]]
    if let batch { envelope["batchId"] = batch }
    return try! JSONSerialization.data(withJSONObject: envelope)
}

/// The `batchId` the core session was given, from `FakeSession`'s echo.
func filedBatch(_ response: [String: Any]) -> String? {
    (response["result"] as? [String: Any])?["batchId"] as? String
}

@Suite struct JoinBatchTests {
    @Test func anAgentsWritesShareABatchThatSurvivesReconnects() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        // The batches' clock is the test's: no step races the real one.
        let clock = StepClock()
        var timing = clock.timing()
        timing.batchIdle = .milliseconds(600)
        let rig = try JoinRig(f, timing: timing)
        defer { rig.finish() }
        let a = try await rig.paired("cursor")
        try await a.writeLine(write("r-1"))
        let minted = try await line(a)
        #expect(minted["control"] as? String == "batch", "\(minted)")
        let batch = try #require(minted["batchId"] as? String)
        #expect(batch.hasPrefix("bat_"))
        #expect(filedBatch(try await line(a)) == batch)
        // A read is filed in no batch and mints nothing.
        try await a.writeLine(write("r-2", "items.get"))
        let read = try await line(a)
        #expect(read["status"] as? String == "ok" && filedBatch(read) == nil, "\(read)")
        try await a.writeLine(write("r-3"))
        #expect(filedBatch(try await line(a)) == batch)
        // Another connection of the same client is told the batch in `welcome` and writes in it.
        let (b, welcome) = try await rig.connect("cursor", token: f.token("cursor"))
        #expect(welcome["batchId"] as? String == batch, "\(welcome)")
        try await b.writeLine(write("r-4"))
        #expect(filedBatch(try await line(b)) == batch)
        // After the idle time a write starts a new batch.
        clock.advance(.milliseconds(700))
        try await b.writeLine(write("r-5"))
        let next = try await line(b)
        #expect(next["control"] as? String == "batch")
        #expect((next["batchId"] as? String).map { $0 != batch } == true)
    }

    @Test func aNamedBatchGoesToTheCoreAndACLIHasOnePerConnection() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        let rig = try JoinRig(f)
        defer { rig.finish() }
        // A batch the client names is the core's to check (`not_own_batch`): passed unchanged,
        // and nothing is minted.
        let b = try await rig.paired("second")
        let named = "bat_01JD3T0000000000000000000"
        try await b.writeLine(write("r-1", batch: named))
        #expect(filedBatch(try await line(b)) == named)
        // A CLI invocation gets one batch for its connection, a new one for the next.
        let cli = try await rig.paired("tool", kind: .cli)
        try await cli.writeLine(write("r-6"))
        let first = try #require((try await line(cli))["batchId"] as? String)
        #expect(filedBatch(try await line(cli)) == first)
        try await cli.writeLine(write("r-7"))
        #expect(filedBatch(try await line(cli)) == first)
        let (again, _) = try await rig.connect("tool", kind: .cli, token: f.token("tool"))
        try await again.writeLine(write("r-8"))
        let second = try #require((try await line(again))["batchId"] as? String)
        #expect(second != first)
    }
}
