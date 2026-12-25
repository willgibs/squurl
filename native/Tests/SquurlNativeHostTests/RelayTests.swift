import Foundation
import SquurlModels
import SquurlSpool
import Testing

@testable import SquurlNativeHost

@Suite struct RelayTests {
    @Test func relaysToTheRunningAppAsTheExtension() async throws {
        let place = Place()
        defer { place.remove() }
        place.writeToken()
        let app = try Running(place)
        defer { app.stop() }
        let host = place.host()
        let status = json(await host.handle(Data(#"{"host":"status"}"#.utf8)))
        #expect(status["app"] as? String == "running")
        #expect(status["paired"] as? Bool == true)
        #expect((status["library"] as? [String: Any])?["name"] as? String == "Main")

        // Pipelined: all in flight at once, each answered under its own id.
        let ids = (0..<8).map { "x-\($0)" }
        let raw = await withTaskGroup(of: Data.self) { group in
            for id in ids {
                group.addTask {
                    await host.handle(add(id, [["kind": "url", "url": "https://e.com/"]]))
                }
            }
            return await group.reduce(into: [Data]()) { $0.append($1) }
        }
        let replies = raw.map(json)
        #expect(Set(replies.compactMap { $0["id"] as? String }) == Set(ids))
        #expect(replies.allSatisfy { $0["status"] as? String == "ok" })
        #expect(place.entries().isEmpty)
        let hellos = app.app.hellos.withLock { $0 }
        #expect(hellos.count == 1)
        #expect(hellos.first?.kind == .extension)
        #expect(hellos.first?.label == "extension")
        #expect(hellos.first?.origin == Place.origin)
        await host.close()
    }

    @Test func whenTheAppQuitsCapturesGoToTheSpool() async throws {
        let place = Place()
        defer { place.remove() }
        place.writeToken()
        let app = try Running(place)
        let host = place.host()
        let first = json(await host.handle(add("x-1", [["kind": "url", "url": "https://e.com/"]])))
        #expect(first["status"] as? String == "ok")
        app.stop()
        // The drop is noticed and the next request reconnects, finds nothing, and queues.
        var queued: [String: Any] = [:]
        for attempt in 0..<50 {
            queued = json(
                await host.handle(add("y-\(attempt)", [["kind": "url", "url": "https://e.com/"]])))
            if queued["host"] as? String == "queued" { break }
            try await Task.sleep(for: .milliseconds(100))
        }
        #expect(queued["host"] as? String == "queued")
        #expect(place.entries().count == 1)
    }

    @Test func aLibraryClosedAppCountsAsClosed() async throws {
        let place = Place()
        defer { place.remove() }
        place.writeToken()
        let app = try Running(place)
        defer { app.stop() }
        app.app.refuse.withLock { $0 = "library_closed" }
        let host = place.host()
        let reply = json(await host.handle(add("x-1", [["kind": "url", "url": "https://e.com/"]])))
        #expect(reply["host"] as? String == "queued")
        let status = json(await host.handle(Data(#"{"host":"status"}"#.utf8)))
        #expect(status["app"] as? String == "closed")
    }

    @Test(arguments: [
        ("revoked", "revoked"), ("origin_not_allowed", "not_paired"),
        ("client_mismatch", "not_paired"), ("unpaired", "not_paired"),
    ])
    func refusalsMapToAccessDenied(refusal: String, reason: String) async throws {
        let place = Place()
        defer { place.remove() }
        place.writeToken()
        let app = try Running(place)
        defer { app.stop() }
        app.app.refuse.withLock { $0 = refusal }
        let host = place.host()
        let reply = json(await host.handle(add("x-1", [["kind": "url", "url": "https://e.com/"]])))
        let error = reply["error"] as? [String: Any]
        #expect(error?["code"] as? String == "ACCESS_DENIED")
        #expect((error?["details"] as? [String: Any])?["reason"] as? String == reason)
        #expect(error?["message"] as? String == Reply.notPairedMessage)
        #expect(place.entries().isEmpty)
        let status = json(await host.handle(Data(#"{"host":"status"}"#.utf8)))
        #expect(status["app"] as? String == "running")
        #expect(status["paired"] as? Bool == false)
    }

    /// Squurl is open and the Mac gives it no time to answer `hello`. The request goes out only after
    /// that answer, so the capture is kept without the risk of a second one, and nobody is told that
    /// Squurl is closed.
    @Test func aCaptureIsKeptWhileTheAppIsTooBusyToAnswer() async throws {
        let place = Place()
        defer { place.remove() }
        place.writeToken()
        let app = try Running(place)
        defer { app.stop() }
        app.app.silent.withLock { $0 = true }
        defer { app.app.silent.withLock { $0 = false } }
        var config = place.host().config
        config.handshakeTimeout = .milliseconds(300)
        let host = NativeHost(config: config)
        let reply = json(await host.handle(add("x-1", [["kind": "url", "url": "https://e.com/"]])))
        #expect(reply["host"] as? String == "queued")
        #expect(reply["id"] as? String == "x-1")
        #expect(place.entries().count == 1)
        let status = json(await host.handle(Data(#"{"host":"status"}"#.utf8)))
        #expect(status["app"] as? String == "running")
        #expect(status["paired"] as? Bool == true)
        let other = failure(
            await host.handle(bytes(["v": 1, "id": "x-2", "command": "tags.list", "params": [:]])))
        #expect(other.code == "LIBRARY_LOCKED" && other.id as? String == "x-2")

        // Once it has time the next one goes to it, and the one that was kept is not sent as well.
        app.app.silent.withLock { $0 = false }
        config.handshakeTimeout = .seconds(20)
        let later = NativeHost(config: config)
        let next = json(
            await later.handle(add("x-3", [["kind": "url", "url": "https://e.com/3"]])))
        #expect(next["status"] as? String == "ok")
        #expect(app.app.session.seen.withLock { $0 } == ["items.add"])
        #expect(place.entries().count == 1)
        await host.close()
        await later.close()
    }

    @Test func aFullSpoolBesideABusyAppIsNoClosedApp() async throws {
        let place = Place()
        defer { place.remove() }
        place.writeToken()
        let app = try Running(place)
        defer { app.stop() }
        app.app.silent.withLock { $0 = true }
        defer { app.app.silent.withLock { $0 = false } }
        var limits = Spool.Limits()
        limits.spoolBytes = 10
        var config = place.host(limits: limits).config
        config.handshakeTimeout = .milliseconds(300)
        let host = NativeHost(config: config)
        let reply = failure(
            await host.handle(add("x-1", [["kind": "url", "url": "https://e.com/"]])))
        #expect(reply.code == "LIBRARY_LOCKED")
        await host.close()
    }

    @Test func statusWithoutATokenStillSeesTheApp() async throws {
        let place = Place()
        defer { place.remove() }
        let app = try Running(place)
        defer { app.stop() }
        let status = json(await place.host().handle(Data(#"{"host":"status"}"#.utf8)))
        #expect(status["app"] as? String == "running")
        #expect(status["paired"] as? Bool == false)
        #expect(app.app.hellos.withLock { $0 }.isEmpty)
    }

    @Test func anAppThatDiesMidRequestIsNotRetriedOrQueued() async throws {
        let place = Place()
        defer { place.remove() }
        place.writeToken()
        let app = try Running(place)
        app.app.session.stall.withLock { $0 = true }
        let host = place.host()
        let started = ContinuousClock.now
        async let reply = host.handle(add("x-1", [["kind": "url", "url": "https://e.com/"]]))
        try await Task.sleep(for: .milliseconds(300))
        app.stop()
        let answer = json(await reply)
        app.app.session.stall.withLock { $0 = false }
        let error = answer["error"] as? [String: Any]
        #expect(answer["id"] as? String == "x-1")
        #expect(error?["code"] as? String == "APP_NOT_RUNNING")
        #expect(error?["retryable"] as? Bool == true)
        #expect(ContinuousClock.now - started < .seconds(5))
        #expect(place.entries().isEmpty, "a request that may have run is never queued")
        #expect(app.app.session.seen.withLock { $0 } == ["items.add"], "and never re-sent")
    }

    /// An app that takes the request and does not answer: after the time limit the browser gets
    /// INTERNAL `timeout` with the request's id, the app is told to cancel, its late answer is
    /// dropped, and the next request on the same connection gets its own answer.
    @Test func aRequestTheAppNeverAnswersTimesOutAndFreesTheHost() async throws {
        let place = Place()
        defer { place.remove() }
        place.writeToken()
        let app = try Running(place)
        defer { app.stop() }
        let host = NativeHost(config: place.host().config, requestTimeout: .milliseconds(300))
        #expect(json(await host.handle(add("x-0", [])))["status"] as? String == "ok")
        app.app.session.stall.withLock { $0 = true }
        let started = ContinuousClock.now
        let reply = failure(await host.handle(add("x-1", [])))
        #expect(ContinuousClock.now - started < .seconds(5))
        #expect(
            reply.code == "INTERNAL" && reply.reason == "timeout" && reply.id as? String == "x-1")
        let deadline = ContinuousClock.now + .seconds(5)
        while app.app.session.cancelled.withLock({ $0 }) != ["x-1"], ContinuousClock.now < deadline
        {
            try await Task.sleep(for: .milliseconds(20))
        }
        #expect(app.app.session.cancelled.withLock { $0 } == ["x-1"])
        // The app now answers x-1, late; the next request must get its own answer, not that one.
        app.app.session.stall.withLock { $0 = false }
        let next = json(await host.handle(add("x-2", [])))
        #expect(next["id"] as? String == "x-2" && next["status"] as? String == "ok")
        await host.relay.close()
    }
}
