import Darwin
import Foundation
import SquurlModels
import Synchronization
import Testing

@testable import SquurlIPC

/// What the next phase builds on: the exchange before `welcome`, closing one client's
/// connections, presence, and the limits that keep one peer from holding the app.
@Suite(.serialized, .timeLimit(.minutes(5))) struct HostSeams {
    private let pairLine = Data(
        #"{"control":"pair","kind":"agent","label":"tool","name":"Tool","scopes":["read"]}"#.utf8)

    private func unpaired(_ label: String) -> SocketHello {
        SocketHello(kind: .agent, label: label, name: "Tool")
    }

    @Test func pairingRunsInsideTheHandshake() async throws {
        let rig = try Rig()
        defer { rig.finish() }
        let pairLine = self.pairLine
        let hello = unpaired("tool")
        let location = rig.place.location
        let connecting = Task {
            try await SocketClient.connect(location: location, hello: hello, pair: pairLine)
        }
        try await rig.authenticator.asked.wait(for: 1, "the pairing prompt")
        rig.authenticator.decision.open()
        let client = try await value(connecting, "welcome after pairing")
        defer { client.close() }
        #expect(client.welcome.client.label == "tool")
        #expect(try await answer(client, request("r-1"))["id"] as? String == "r-1")
    }

    @Test func withoutAPairLineTheClientLearnsItIsUnpaired() async throws {
        let rig = try Rig()
        defer { rig.finish() }
        do {
            _ = try await SocketClient.connect(location: rig.place.location, hello: unpaired("x"))
            Issue.record("connected")
        } catch {
            #expect(error == .unpaired(canRequest: true))
            #expect(error.code == .accessDenied)
            #expect(error.reason == "not_paired")
        }
    }

    @Test func aDeclinedPairingIsRefused() async throws {
        let rig = try Rig()
        defer { rig.finish() }
        rig.authenticator.decision.open()
        do {
            _ = try await SocketClient.connect(
                location: rig.place.location, hello: unpaired("cursor"), pair: pairLine)
            Issue.record("connected")
        } catch {
            #expect(error == .refused(SocketRefusal(reason: "denied", message: "Not allowed.")))
        }
    }

    @Test func aLongLineDuringPairingEndsTheConnection() async throws {
        let rig = try Rig()
        defer { rig.finish() }
        let socket = try RawSocket(path: rig.server.path)
        let first = try await socket.handshake(unpaired("tool"))
        #expect(first["control"] as? String == "unpaired")
        try await socket.writeLine(Data(repeating: 0x20, count: 65 * 1024))
        let bye = json(try #require(try await socket.readLine()))
        #expect(bye["reason"] as? String == "frame_too_large")
        #expect(try await socket.readLine() == nil)
    }

    @Test func stoppingDuringTheHandshakeCancelsTheAuthenticator() async throws {
        let rig = try Rig()
        defer { rig.place.remove() }
        let socket = try RawSocket(path: rig.server.path)
        var hello = rig.hello()
        hello.token = "slow"
        try await socket.writeLine(hello.encoded())
        try await rig.authenticator.asked.wait(for: 1, "the authenticator")
        rig.server.stop()
        #expect(json(try #require(try await socket.readLine()))["reason"] as? String == "quitting")
        #expect(try await socket.readLine() == nil)
        try await rig.authenticator.cancelled.wait(for: 1, "the authenticator cancelled")
        rig.authenticator.decision.open()
    }

    @Test func closingOneClientLeavesTheOthers() async throws {
        let rig = try Rig()
        defer { rig.finish() }
        let first = try await rig.connect("a")
        let second = try await rig.connect("a")
        let other = try await rig.connect("b")
        defer { other.close() }
        rig.server.closeConnections(ofClient: "cli_a", reason: "revoked", message: "Turned off.")
        for client in [first, second] {
            do {
                _ = try await answer(client, request("r-1"))
                Issue.record("answered")
            } catch let error as SocketClientError {
                #expect(error == .closed(reason: "revoked", message: "Turned off."))
            }
        }
        #expect(try await answer(other, request("r-2"))["id"] as? String == "r-2")
    }

    @Test func aCloseDuringTheHandshakeRefusesIt() async throws {
        let rig = try Rig()
        defer { rig.finish() }
        let socket = try RawSocket(path: rig.server.path)
        var hello = rig.hello("a")
        hello.token = "slow"
        try await socket.writeLine(hello.encoded())
        try await rig.authenticator.asked.wait(for: 1, "the authenticator")
        rig.server.closeConnections(ofClient: "cli_a", reason: "revoked", message: "Turned off.")
        rig.authenticator.decision.open()
        let answer = json(try #require(try await socket.readLine()))
        #expect(answer["control"] as? String == "refused")
        #expect(answer["reason"] as? String == "revoked")
        #expect(try await socket.readLine() == nil)
        // A handshake that starts after the close is not affected.
        let later = try await rig.connect("a")
        later.close()
    }

    @Test func aByeWhileTheSessionOpensClosesItOnce() async throws {
        let rig = try Rig(sessions: FakeSessions(holdOpening: true))
        defer { rig.place.remove() }
        let socket = try RawSocket(path: rig.server.path)
        try await socket.writeLine(rig.hello().encoded())
        try await rig.sessions.opened.wait(for: 1, "the session opening")
        rig.server.stop()
        #expect(json(try #require(try await socket.readLine()))["reason"] as? String == "quitting")
        rig.sessions.openingGate.open()
        let session = try #require(rig.sessions.sessions.first)
        try await session.closed.wait(for: 1, "the session closed")
        #expect(try await socket.readLine() == nil)
        #expect(session.closed.count == 1)
        #expect(rig.changes.all.isEmpty)
    }

    @Test func closedIsReportedOnlyAfterOpened() async throws {
        let rig = try Rig()
        defer { rig.finish() }
        let client = try await rig.connect()
        client.close()
        try await rig.closedConnections.wait(for: 1, "the close")
        var hello = rig.hello()
        hello.token = "revoked"
        let refused = try RawSocket(path: rig.server.path)
        #expect(try await refused.handshake(hello)["control"] as? String == "refused")
        #expect(try await refused.readLine() == nil)
        #expect(rig.changes.all == ["opened tool", "closed tool"])
    }

    @Test func aHalfClosedPeerThatNeverReadsIsDropped() async throws {
        var configuration = SocketServer.Configuration()
        configuration.closeGrace = .milliseconds(300)
        let rig = try Rig(configuration: configuration)
        defer { rig.finish() }
        let socket = try RawSocket(path: rig.server.path)
        _ = try await socket.handshake(rig.hello())
        let connection = try #require(rig.server.connections.first)
        // An answer far bigger than the socket buffers, to a peer that has stopped reading.
        try await socket.writeLine(request("r-1", size: 8_000_000))
        socket.shutdownWrite()
        try await rig.sessions.sessions.first!.closed.wait(for: 1, "the session closed")
        try await within("the stalled connection dropped") {
            while !connection.isClosed { try await Task.sleep(for: .milliseconds(50)) }
        }
    }

    @Test func connectionsPastTheLimitAreTurnedAway() async throws {
        var configuration = SocketServer.Configuration()
        configuration.maxConnections = 1
        let rig = try Rig(configuration: configuration)
        defer { rig.finish() }
        let first = try RawSocket(path: rig.server.path)
        #expect(try await first.handshake(rig.hello())["control"] as? String == "welcome")
        let second = try RawSocket(path: rig.server.path)
        let bye = json(try #require(try await second.readLine()))
        #expect(bye["reason"] as? String == "too_many_connections")
        #expect(try await second.readLine() == nil)
    }

    @Test func requestBytesInFlightAreBounded() async throws {
        var configuration = SocketServer.Configuration()
        configuration.maxInFlightBytes = 1000
        let rig = try Rig(configuration: configuration)
        defer { rig.finish() }
        let client = try await rig.connect()
        defer { client.close() }
        func padded(_ id: String) -> Data {
            try! JSONSerialization.data(withJSONObject: [
                "v": 1, "id": id, "command": "test.block",
                "params": ["pad": String(repeating: "p", count: 600)],
            ])
        }
        let first = Task { try await client.request(padded("r-1")) }
        try await rig.sessions.sessions.first!.entered.wait(for: 1, "the first request")
        let busy = try await answer(client, padded("r-2"))
        #expect((busy["error"] as? [String: Any])?["code"] as? String == "LIBRARY_LOCKED")
        rig.sessions.gate.open()
        _ = try await value(first, "the first answer")
        #expect(try await answer(client, padded("r-3"))["status"] as? String == "ok")
    }

    @Test func mediaReadyMayBeAskedFor() async throws {
        let rig = try Rig()
        defer { rig.finish() }
        let client = try await rig.connect(events: ["media.ready", "client.presence"])
        defer { client.close() }
        let session = try #require(rig.sessions.sessions.first)
        session.eventSink?.yield(Data(#"{"event":"client.presence","at":"x"}"#.utf8))
        session.eventSink?.yield(Data(#"{"event":"media.ready","at":"x"}"#.utf8))
        let event = try #require(try await next(client.events))
        #expect(json(event)["event"] as? String == "media.ready")
    }

    @Test func anUnknownControlLineIsInvalidAndTheConnectionStays() async throws {
        let rig = try Rig()
        defer { rig.finish() }
        let socket = try RawSocket(path: rig.server.path)
        _ = try await socket.handshake(rig.hello())
        try await socket.writeLine(Data(#"{"control":"pair"}"#.utf8))
        let answer = json(try #require(try await socket.readLine()))
        #expect((answer["error"] as? [String: Any])?["code"] as? String == "INVALID")
        #expect(answer["id"] is NSNull)
        try await socket.writeLine(request("r-1"))
        #expect(json(try #require(try await socket.readLine()))["id"] as? String == "r-1")
    }

    @Test func hostControlLinesWaitForWelcome() async throws {
        let rig = try Rig(sessions: FakeSessions(holdOpening: true))
        defer { rig.finish() }
        let socket = try RawSocket(path: rig.server.path)
        try await socket.writeLine(rig.hello().encoded())
        try await rig.sessions.opened.wait(for: 1, "the session opening")
        // Not yet welcomed: not listed, and a control line cannot slip in before welcome.
        #expect(rig.server.connections.isEmpty)
        rig.sessions.openingGate.open()
        #expect(json(try #require(try await socket.readLine()))["control"] as? String == "welcome")
        let connection = try #require(rig.server.connections.first)
        #expect(connection.send(control: Data(#"{"control":"state","state":"paused"}"#.utf8)))
        #expect(json(try #require(try await socket.readLine()))["state"] as? String == "paused")
    }
}
