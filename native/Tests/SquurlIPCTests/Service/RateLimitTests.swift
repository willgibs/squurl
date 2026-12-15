import Foundation
import SquurlModels
import Synchronization
import Testing

@testable import SquurlIPC

/// A clock the test moves itself, for `ServiceJoin.Timing.now`.
final class StepClock: Sendable {
    private let instant = Mutex(ContinuousClock.now)
    var now: ContinuousClock.Instant { instant.withLock { $0 } }
    func advance(_ by: Duration) { instant.withLock { $0 += by } }

    /// Timing whose clock is this one.
    func timing() -> ServiceJoin.Timing {
        var timing = ServiceJoin.Timing()
        timing.now = { [self] in now }
        return timing
    }
}

/// The app-level service's rate limit: one bucket per agent or command-line client record.
@Suite struct ServiceRateLimitTests {
    /// Sends `count` requests one after another and returns their responses.
    func send(_ socket: RawSocket, _ count: Int, _ command: String = "test.echo") async throws
        -> [Response]
    {
        var out: [Response] = []
        for n in 0..<count {
            try await socket.writeLine(request("r-\(n)", command))
            out.append(Response(try #require(try await socket.readLine())))
        }
        return out
    }

    func handled(_ rig: JoinRig) -> Int {
        rig.opener.sessions.withLock { $0.reduce(0) { $0 + $1.handled.count } }
    }

    @Test(arguments: [API.ClientKind.agent, .cli])
    func theRequestOverTheBurstIsRefusedAndRunsNothing(kind: API.ClientKind) async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        let clock = StepClock()
        let rig = try JoinRig(f, timing: clock.timing())
        defer { rig.finish() }
        let socket = try await rig.paired("runner", kind: kind)
        #expect(try await send(socket, 120).allSatisfy(\.ok))
        #expect(handled(rig) == 120)
        let refused = try #require(try await send(socket, 1).first)
        #expect(refused.code == "RATE_LIMITED")
        #expect(refused.error?["retryable"] as? Bool == true)
        #expect(refused.error?["details"] as? [String: Int] == ["retryAfterMs": 100])
        #expect(refused.error?["message"] as? String == "Too many requests; wait 100 ms.")
        #expect(refused.json["id"] as? String == "r-0")
        // A service-layer command counts and is refused the same way.
        #expect(try await send(socket, 1, "clients.list").first?.code == "RATE_LIMITED")
        // It ran nothing: the core never saw it.
        #expect(handled(rig) == 120)
        // Time refills the bucket: 100 ms is one request.
        clock.advance(.milliseconds(100))
        #expect(try await send(socket, 2).map(\.ok) == [true, false])
        #expect(handled(rig) == 121)
    }

    @Test func twoConnectionsOfOneClientShareTheBucket() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        let clock = StepClock()
        let rig = try JoinRig(f, timing: clock.timing())
        defer { rig.finish() }
        let a = try await rig.paired("cursor")
        let (b, welcome) = try await rig.connect("cursor", token: f.token("cursor"))
        #expect(welcome["control"] as? String == "welcome")
        let other = try await rig.paired("claude")
        #expect(try await send(a, 100).allSatisfy(\.ok))
        #expect(try await send(b, 21).map(\.ok) == Array(repeating: true, count: 20) + [false])
        #expect(try await send(a, 1).first?.code == "RATE_LIMITED")
        // Another client has its own bucket.
        #expect(try await send(other, 1).first?.ok == true)
    }

    /// A refused client's requests are answered before the bucket, so nothing slows them: they must
    /// leave nothing behind either. A thousand from a paused agent, and fifty hellos with a
    /// revoked token, reach no core session, write no log line and change no file.
    @Test func refusedRequestsLeaveNoTraceHoweverMany() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        let clock = StepClock()
        let rig = try JoinRig(f, timing: clock.timing())
        defer { rig.finish() }
        let socket = try await rig.paired("cursor")
        let id = try #require(rig.opener.opened.withLock { $0.first?.id.rawValue })
        #expect((await f.call("clients.setPaused", ["id": id, "paused": true])).ok)
        #expect((try await line(socket))["state"] as? String == "paused")
        let before = try files(in: f.folder)
        #expect(!before.isEmpty)
        #expect(try await send(socket, 1000).allSatisfy { $0.reason == "paused" })
        #expect(try files(in: f.folder) == before)

        let token = f.token("cursor")
        #expect((await f.call("clients.revoke", ["id": id])).ok)
        let revoked = try files(in: f.folder)
        for _ in 0..<50 {
            let (_, answer) = try await rig.connect("cursor", token: token)
            #expect(answer["reason"] as? String == "revoked", "\(answer)")
        }
        #expect(try files(in: f.folder) == revoked)
        #expect(handled(rig) == 0)
        #expect(f.recorder.logged.withLock { $0 } == [])
    }

    /// Every file under `folder` by its path, with its bytes.
    func files(in folder: URL) throws -> [String: Data] {
        var out: [String: Data] = [:]
        for path in try FileManager.default.subpathsOfDirectory(atPath: folder.path) {
            let file = folder.appendingPathComponent(path)
            if try file.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile == true {
                out[path] = try Data(contentsOf: file)
            }
        }
        return out
    }

    @Test func theExtensionIsNeverLimited() async throws {
        let f = Fixture()
        let clock = StepClock()
        let rig = try JoinRig(f, timing: clock.timing())
        defer { rig.finish() }
        let origin = try #require(f.origins.first)
        let socket = try await rig.paired("extension", kind: .extension, origin: origin)
        #expect(try await send(socket, 200).allSatisfy(\.ok))
    }

    @Test func theAppAndAPhoneAreNeverLimited() {
        let clock = StepClock()
        let budgets = RequestBudgets(now: { clock.now })
        for kind in [API.ClientKind.app, .phone, .extension] {
            let identity = ClientIdentity(
                id: ClientID.generate(), label: "x", name: "x", kind: kind, scopes: [.read])
            for _ in 0..<500 { #expect(budgets.take(for: identity) == nil) }
        }
        let agent = ClientIdentity(
            id: ClientID.generate(), label: "a", name: "a", kind: .agent, scopes: [.read])
        for _ in 0..<120 { #expect(budgets.take(for: agent) == nil) }
        #expect(budgets.take(for: agent)?.error.code == .rateLimited)
    }
}
