import Darwin
import Foundation
import SquurlModels
import Synchronization
import Testing

@testable import SquurlIPC

@Suite(.serialized) struct Handshake {
    @Test func welcomeCarriesTheIdentityLibraryAndLimits() async throws {
        let rig = try Rig()
        defer { rig.finish() }
        let client = try await rig.connect("claude-code")
        defer { client.close() }
        let welcome = client.welcome
        #expect(welcome.client.id == "cli_claude-code")
        #expect(welcome.client.kind == .agent)
        #expect(welcome.client.scopes == [.read, .add])
        #expect(welcome.client.state == .active)
        #expect(welcome.library == SocketLibrary(id: "lib_main", name: "Main", root: "/r"))
        #expect(welcome.maxFrameBytes == 33_554_432)
        #expect(welcome.maxInFlight == 64)
        #expect(welcome.session.hasPrefix("s-"))
        let raw = json(welcome.raw)
        #expect(raw["batchId"] is NSNull)
        #expect(raw["protocol"] as? Int == 1)
        #expect(rig.server.connections.count == 1)
    }

    @Test func theExtensionDoesNotLearnTheLibraryRoot() async throws {
        let rig = try Rig()
        defer { rig.finish() }
        let socket = try RawSocket(path: rig.server.path)
        let answer = try await socket.handshake(rig.hello("extension", kind: .extension))
        let library = try #require(answer["library"] as? [String: Any])
        #expect(answer["control"] as? String == "welcome")
        #expect(library["root"] == nil)
    }

    @Test func anotherProtocolVersionIsRefused() async throws {
        let rig = try Rig()
        defer { rig.finish() }
        var hello = rig.hello()
        hello.protocolVersion = 2
        do {
            _ = try await SocketClient.connect(location: rig.place.location, hello: hello)
            Issue.record("connected")
        } catch .refused(let refusal) {
            #expect(refusal.reason == "protocol_unsupported")
            #expect(refusal.supported == [1])
        }
    }

    @Test func appAndPhoneKindsAreRefused() async throws {
        let rig = try Rig()
        defer { rig.finish() }
        for kind in [API.ClientKind.app, .phone] {
            let socket = try RawSocket(path: rig.server.path)
            let answer = try await socket.handshake(rig.hello(kind: kind))
            #expect(answer["control"] as? String == "refused")
            #expect(answer["reason"] as? String == "kind_not_allowed")
            #expect(try await socket.readLine() == nil)
        }
    }

    @Test func theFirstLineMustBeHello() async throws {
        let rig = try Rig()
        defer { rig.finish() }
        for first in [request("r-1"), Data("not json".utf8), Data(#"{"control":"hello"}"#.utf8)] {
            let socket = try RawSocket(path: rig.server.path)
            try await socket.writeLine(first)
            let answer = json(try #require(try await socket.readLine()))
            #expect(answer["control"] as? String == "bye")
            #expect(answer["reason"] as? String == "hello_expected")
            #expect(try await socket.readLine() == nil)
        }
        #expect(rig.sessions.sessions.isEmpty)
    }

    @Test func noHelloInTimeIsAnswered() async throws {
        var configuration = SocketServer.Configuration()
        configuration.helloTimeout = .milliseconds(200)
        let rig = try Rig(configuration: configuration)
        defer { rig.finish() }
        let socket = try RawSocket(path: rig.server.path)
        let answer = json(try #require(try await socket.readLine()))
        #expect(answer["reason"] as? String == "hello_expected")
        #expect(try await socket.readLine() == nil)
    }

    @Test func refusalsFromTheHostReachTheClient() async throws {
        let rig = try Rig()
        defer { rig.finish() }
        var hello = rig.hello()
        hello.token = "revoked"
        do {
            _ = try await SocketClient.connect(location: rig.place.location, hello: hello)
            Issue.record("connected")
        } catch .refused(let refusal) {
            #expect(refusal.reason == "revoked")
            #expect(refusal.message == "Access for this tool was turned off.")
        }
        hello.token = "sqt_test"
        hello.library = "lib_other"
        do {
            _ = try await SocketClient.connect(location: rig.place.location, hello: hello)
            Issue.record("connected")
        } catch .refused(let refusal) {
            #expect(refusal.reason == "library_mismatch")
        }
    }

    @Test func theAppNotRunningIsToldApartFromARefusal() async throws {
        let place = Place()
        defer { place.remove() }
        do {
            _ = try await SocketClient.connect(
                location: place.location, hello: SocketHello(kind: .cli, label: "cli", name: "CLI"))
            Issue.record("connected")
        } catch {
            #expect(error == .appNotRunning)
            #expect(error.code == .appNotRunning)
            #expect(error.retryable)
        }
    }

    @Test func thePeerIsThisUserAndNamed() async throws {
        let rig = try Rig()
        defer { rig.finish() }
        let client = try await rig.connect()
        defer { client.close() }
        let connection = try #require(rig.server.connections.first)
        #expect(connection.peer.userID == geteuid())
        #expect(connection.peer.processID == getpid())
        #expect(connection.peer.executablePath?.isEmpty == false)
    }
}

@Suite(.serialized) struct Sockets {
    @Test func aStaleSocketFileIsReplaced() async throws {
        let place = Place()
        defer { place.remove() }
        try FileManager.default.createDirectory(
            atPath: place.location.runFolder, withIntermediateDirectories: true)
        // A socket left by a crashed app: bound, never listened to again.
        let stale = try Posix.streamSocket()
        _ = try Posix.withAddress(place.location.primarySocket) { bind(stale, $0, $1) }
        close(stale)
        do {
            _ = try await SocketClient.connect(
                location: place.location, hello: SocketHello(kind: .cli, label: "c", name: "C"))
            Issue.record("connected to a stale socket")
        } catch {
            #expect(error == .appNotRunning)
        }
        let rig = try Rig(place: place)
        defer { rig.server.stop() }
        #expect(rig.server.path == place.location.primarySocket)
        let client = try await rig.connect()
        client.close()
    }

    @Test func aLongPrimaryPathFallsBack() async throws {
        let long = String(repeating: "l", count: 90)
        let rig = try Rig(place: Place(supportFolder: long))
        defer { rig.finish() }
        #expect(rig.place.location.primarySocket.utf8.count > 103)
        #expect(rig.server.path == rig.place.location.fallbackSocket)
        let fallback = try #require(Posix.lstatus(rig.place.location.fallbackFolder!))
        #expect(Posix.permissions(fallback) == 0o700)
        let client = try await rig.connect()
        #expect(client.path == rig.place.location.fallbackSocket)
        client.close()
    }

    @Test func aPrimaryPathThatCannotBeBoundFallsBack() async throws {
        let place = Place()
        // A directory where the socket belongs: rename cannot replace it.
        try FileManager.default.createDirectory(
            atPath: place.location.primarySocket + "/inside", withIntermediateDirectories: true)
        let rig = try Rig(place: place)
        defer { rig.finish() }
        #expect(rig.server.path == place.location.fallbackSocket)
        let client = try await rig.connect()
        #expect(client.path == place.location.fallbackSocket)
        client.close()
    }

    @Test func stoppingSaysQuittingAndRemovesTheSocket() async throws {
        let rig = try Rig()
        defer { rig.place.remove() }
        let client = try await rig.connect()
        let pending = Task { try await client.request(request("r-1", "test.block")) }
        try await rig.sessions.sessions.first!.entered.wait()
        rig.server.stop()
        do {
            _ = try await value(pending, "the pending request")
            Issue.record("answered")
        } catch let error as SocketClientError {
            #expect(error == .closed(reason: "quitting", message: nil))
            #expect(error.code == .appNotRunning)
            #expect(error.retryable)
        }
        #expect(Posix.lstatus(rig.place.location.primarySocket) == nil)
        rig.sessions.gate.open()
        try await rig.sessions.sessions.first!.closed.wait()
    }
}

@Suite(.serialized) struct Traffic {
    @Test func requestsAndFilteredEvents() async throws {
        let rig = try Rig()
        defer { rig.finish() }
        let client = try await rig.connect(events: ["changes", "agent.activity"])
        defer { client.close() }
        let response = try await answer(client, request("r-1"))
        #expect(response["id"] as? String == "r-1")
        #expect((response["result"] as? [String: Any])?["client"] as? String == "tool")
        let session = try #require(rig.sessions.sessions.first)
        // agent.activity is for the interface only; job.progress was not asked for.
        for name in ["agent.activity", "job.progress", "changes"] {
            session.eventSink?.yield(Data(#"{"event":"\#(name)","at":"x"}"#.utf8))
        }
        let first = try #require(try await next(client.events))
        #expect(json(first)["event"] as? String == "changes")
    }

    @Test func aLineThatIsNotAnObjectIsInvalidAndTheConnectionStays() async throws {
        let rig = try Rig()
        defer { rig.finish() }
        let socket = try RawSocket(path: rig.server.path)
        _ = try await socket.handshake(rig.hello())
        for line in ["[1,2]", "nope", ""] {
            try await socket.writeLine(Data(line.utf8))
            let answer = json(try #require(try await socket.readLine()))
            #expect((answer["error"] as? [String: Any])?["code"] as? String == "INVALID")
            #expect(answer["id"] is NSNull)
        }
        try await socket.writeLine(request("r-2"))
        #expect(json(try #require(try await socket.readLine()))["id"] as? String == "r-2")
    }

    @Test func anOversizedLineIsRefusedAndTheConnectionStays() async throws {
        let rig = try Rig()
        defer { rig.finish() }
        let socket = try RawSocket(path: rig.server.path)
        _ = try await socket.handshake(rig.hello())
        try await socket.writeLine(Data(repeating: 0x20, count: 33_554_433))
        let answer = json(try #require(try await socket.readLine()))
        let error = try #require(answer["error"] as? [String: Any])
        #expect(answer["id"] is NSNull)
        #expect(error["code"] as? String == "INVALID")
        #expect((error["details"] as? [String: Any])?["reason"] as? String == "too_large")
        #expect((error["issues"] as? [[String: Any]])?.first?["path"] as? String == "$")
        try await socket.writeLine(request("r-2"))
        #expect(json(try #require(try await socket.readLine()))["id"] as? String == "r-2")
        #expect(rig.sessions.sessions.first?.handled.count == 1)
    }

    @Test func aLineUnfinishedAt64MiBClosesTheConnection() async throws {
        let rig = try Rig()
        defer { rig.finish() }
        let socket = try RawSocket(path: rig.server.path)
        _ = try await socket.handshake(rig.hello())
        // No newline: the app stops reading at 64 MiB and says why.
        let writer = Task {
            try? await socket.write(Data(repeating: 0x20, count: 64 * 1024 * 1024 + 4096))
        }
        let answer = json(try #require(try await socket.readLine()))
        #expect(answer["control"] as? String == "bye")
        #expect(answer["reason"] as? String == "frame_too_large")
        #expect(try await socket.readLine() == nil)
        _ = try await within("the writer") { await writer.value }
        try await rig.sessions.sessions.first!.closed.wait()
    }

    @Test func aHalfWrittenLineIsHeldUntilItEnds() async throws {
        let rig = try Rig()
        defer { rig.finish() }
        let socket = try RawSocket(path: rig.server.path)
        _ = try await socket.handshake(rig.hello())
        let line = request("r-1")
        try await socket.write(line.prefix(10))
        try await socket.write(line.dropFirst(10) + Data([0x0A]))
        #expect(
            json(try #require(try await socket.readLine("the answer to r-1")))["id"] as? String
                == "r-1")
        // A half line followed by a close never reaches the session.
        try await socket.write(request("r-2").prefix(12))
        socket.shutdownWrite()
        #expect(try await socket.readLine("the end after a half line") == nil)
        let session = try #require(rig.sessions.sessions.first)
        try await session.closed.wait()
        #expect(session.handled.count == 1)
    }

    @Test func aClientThatVanishesMidRequest() async throws {
        let rig = try Rig()
        defer { rig.finish() }
        let first = try await rig.connect("gone")
        let pending = Task { try? await first.request(request("r-1", "test.block")) }
        let session = try #require(rig.sessions.sessions.first)
        try await session.entered.wait()
        first.close()
        _ = try await within("the pending request") { await pending.value }
        // The request is still running; the session stays open until it ends.
        #expect(session.closed.count == 0)
        rig.sessions.gate.open()
        try await session.closed.wait()
        try await rig.closedConnections.wait()
        // The server goes on serving.
        let second = try await rig.connect("next")
        #expect(try await answer(second, request("r-2"))["id"] as? String == "r-2")
        second.close()
    }

    @Test func twoClientsAtOnce() async throws {
        let rig = try Rig()
        defer { rig.finish() }
        let one = try await rig.connect("one", events: ["changes"])
        let two = try await rig.connect("two", events: ["changes"])
        defer {
            one.close()
            two.close()
        }
        try await within("80 answers") {
            try await withThrowingTaskGroup(of: Void.self) { group in
                for (client, label) in [(one, "one"), (two, "two")] {
                    for index in 0..<40 {
                        group.addTask {
                            let line = try await client.request(
                                request("\(label)-\(index)", size: 5000))
                            let answer = json(line)
                            #expect(answer["id"] as? String == "\(label)-\(index)")
                            #expect(
                                (answer["result"] as? [String: Any])?["client"] as? String == label)
                        }
                    }
                }
                try await group.waitForAll()
            }
        }
        for session in rig.sessions.sessions {
            session.eventSink?.yield(Data(#"{"event":"changes","for":"\#(session.label)"}"#.utf8))
        }
        for (client, label) in [(one, "one"), (two, "two")] {
            #expect(json(try #require(try await next(client.events)))["for"] as? String == label)
        }
    }

    @Test func moreThan64InFlightAreBusy() async throws {
        let rig = try Rig()
        defer { rig.finish() }
        let client = try await rig.connect()
        defer { client.close() }
        let waiting = (0..<64).map { index in
            Task { try await client.request(request("r-\(index)", "test.block")) }
        }
        let session = try #require(rig.sessions.sessions.first)
        try await session.entered.wait(for: 64, "64 requests running")
        let busy = try await answer(client, request("r-64"))
        let error = try #require(busy["error"] as? [String: Any])
        #expect(busy["id"] as? String == "r-64")
        #expect(error["code"] as? String == "LIBRARY_LOCKED")
        #expect(error["retryable"] as? Bool == true)
        #expect((error["details"] as? [String: Any])?["reason"] as? String == "busy")
        rig.sessions.gate.open()
        for task in waiting { _ = try await value(task) }
        #expect(try await answer(client, request("r-65"))["status"] as? String == "ok")
    }

    @Test func cancelReachesTheRunningRequest() async throws {
        let rig = try Rig()
        defer { rig.finish() }
        let client = try await rig.connect()
        defer { client.close() }
        let pending = Task { try await client.request(request("r-1", "test.cancel")) }
        let session = try #require(rig.sessions.sessions.first)
        try await session.entered.wait()
        pending.cancel()
        try await session.cancelled.wait()
        do {
            _ = try await value(pending, "the pending request")
            Issue.record("answered")
        } catch let error as SocketClientError {
            #expect(error == .cancelled)
        }
        rig.sessions.gate.open()
        // The late answer is ignored; the connection still works.
        #expect(try await answer(client, request("r-2"))["id"] as? String == "r-2")
    }

    @Test func aByeFailsUnansweredRequests() async throws {
        let rig = try Rig()
        defer { rig.finish() }
        let client = try await rig.connect()
        let pending = Task { try await client.request(request("r-1", "test.block")) }
        let session = try #require(rig.sessions.sessions.first)
        try await session.entered.wait()
        let connection = try #require(rig.server.connections.first)
        connection.send(control: Data(#"{"control":"state","state":"paused"}"#.utf8))
        connection.bye(reason: "revoked", message: "Turned off in Squurl.")
        do {
            _ = try await value(pending, "the pending request")
            Issue.record("answered")
        } catch let error as SocketClientError {
            #expect(error == .closed(reason: "revoked", message: "Turned off in Squurl."))
            #expect(error.code == .accessDenied)
            #expect(!error.retryable)
        }
        #expect(json(try #require(try await next(client.notices)))["control"] as? String == "state")
        #expect(
            json(try #require(try await next(client.notices)))["reason"] as? String == "revoked")
        rig.sessions.gate.open()
        try await session.closed.wait()
    }
}

/// Events pulled one at a time, counting each pull, so a test sees when the server stops
/// pulling.
final class CountingEvents: Sendable {
    let pulled = Mutex(0)
    let total: Int
    let size: Int

    init(total: Int, size: Int) {
        self.total = total
        self.size = size
    }

    func stream() -> AsyncStream<Data> {
        AsyncStream(unfolding: { [self] in
            let index = self.pulled.withLock { pulled -> Int in
                pulled += 1
                return pulled
            }
            guard index <= self.total else { return nil }
            let padding = String(repeating: "p", count: self.size)
            return Data(#"{"event":"changes","n":\#(index),"pad":"\#(padding)"}"#.utf8)
        })
    }
}

@Suite(.serialized) struct BackPressure {
    @Test func aSlowReaderStopsTheServerPullingInsteadOfGrowingMemory() async throws {
        let source = CountingEvents(total: 4000, size: 4000)
        var configuration = SocketServer.Configuration()
        configuration.highWaterBytes = 256 * 1024
        configuration.lowWaterBytes = 64 * 1024
        let rig = try Rig(
            configuration: configuration,
            sessions: FakeSessions(events: { source.stream() }))
        defer { rig.finish() }
        let socket = try RawSocket(path: rig.server.path)
        _ = try await socket.handshake(rig.hello(events: ["changes"]))
        let connection = try #require(rig.server.connections.first)
        let highWater = configuration.highWaterBytes
        // Wait for the pump to stall: the count stops moving once it is blocked on capacity.
        try await within("the event pump to stall") {
            var last = -1
            while true {
                let now = source.pulled.withLock { $0 }
                if now == last && connection.peakPendingBytes > highWater {
                    return
                }
                last = now
                try await Task.sleep(for: .milliseconds(200))
            }
        }
        #expect(source.pulled.withLock { $0 } < source.total)
        #expect(connection.peakPendingBytes <= configuration.highWaterBytes + 4100)
        // Reading again lets every event through, whole and in order.
        for expected in 1...source.total {
            let line = try #require(try await socket.readLine())
            #expect(json(line)["n"] as? Int == expected)
        }
        #expect(connection.peakPendingBytes <= configuration.highWaterBytes + 4100)
    }

    @Test func aBigResponseIsWrittenWholeAmongEvents() async throws {
        let rig = try Rig()
        defer { rig.finish() }
        let client = try await rig.connect(events: ["changes"])
        defer { client.close() }
        let session = try #require(rig.sessions.sessions.first)
        let feeder = Task {
            for index in 0..<2000 {
                session.eventSink?.yield(Data(#"{"event":"changes","n":\#(index)}"#.utf8))
                await Task.yield()
            }
        }
        let line = try await within("the big answer") {
            try await client.request(request("big", size: 20_000_000))
        }
        let blob = (json(line)["result"] as? [String: Any])?["blob"] as? String
        #expect(blob?.utf8.count == 20_000_000)
        _ = try await within("the feeder") { await feeder.value }
        for index in 0..<2000 {
            #expect(json(try #require(try await next(client.events)))["n"] as? Int == index)
        }
    }
}
