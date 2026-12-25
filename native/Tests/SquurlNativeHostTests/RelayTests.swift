import Darwin
import Foundation
import SquurlModels
import SquurlSpool
import Synchronization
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
        // Nobody is told that a library is missing which is only slow.
        #expect(reply["why"] == nil && status["why"] == nil)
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

    /// The library goes while the browser is connected. The capture is kept, and why is said; one that
    /// a busy library refuses is told as that, with nothing said of a library that is missing.
    @Test(arguments: ["disk_away", "not_there", "moving", ""])
    func aLibraryThatGoesIsNotABusyOne(_ reason: String) async throws {
        let place = Place()
        defer { place.remove() }
        place.writeToken()
        let app = try Running(place)
        defer { app.stop() }
        let host = place.host()
        let first = json(await host.handle(add("x-1", [["kind": "url", "url": "https://e.com/"]])))
        #expect(first["status"] as? String == "ok")
        app.app.session.locked.withLock { $0 = reason }
        let data = await host.handle(add("x-2", [["kind": "url", "url": "https://e.com/2"]]))
        if reason.isEmpty {
            #expect(failure(data).code == "LIBRARY_LOCKED")
            #expect(place.entries().isEmpty)
        } else {
            let reply = json(data)
            #expect(reply["host"] as? String == "queued" && reply["why"] as? String == reason)
            #expect(place.entries().count == 1)
        }
        await host.close()
    }

    /// The library is on its way to another place for longer than anything on this road waits. Each
    /// capture is kept the moment it comes, so nobody waits for the end, and none is given up.
    @Test func aLongMoveKeepsEveryCapture() async throws {
        let place = Place()
        defer { place.remove() }
        place.writeToken()
        let app = try Running(place)
        defer { app.stop() }
        app.app.session.locked.withLock { $0 = "moving" }
        var config = place.host().config
        config.handshakeTimeout = .milliseconds(300)
        let host = NativeHost(config: config)
        for n in 1...4 {
            let reply = json(
                await host.handle(add("x-\(n)", [["kind": "url", "url": "https://e.com/\(n)"]])))
            #expect(reply["host"] as? String == "queued" && reply["why"] as? String == "moving")
            #expect(place.entries().count == n)
            try await Task.sleep(for: .milliseconds(150))
        }
        // Asked once each: what is kept is the app's to bring in, and is not sent as well.
        #expect(app.app.session.seen.withLock { $0.count } == 4)
        app.app.session.locked.withLock { $0 = nil }
        let next = json(await host.handle(add("x-5", [["kind": "url", "url": "https://e.com/5"]])))
        #expect(next["status"] as? String == "ok")
        #expect(place.entries().count == 4)
        await host.close()
    }

    /// Where the app's answer can be held back, or its connection end, for one capture.
    enum Point: CaseIterable {
        /// It takes the connection and never answers `hello`.
        case beforeTheWelcome
        /// It answers `hello` once the host has gone.
        case welcomeTooLate
        /// It ends the connection in the place of an answer to `hello`.
        case insteadOfTheWelcome
        /// It ends it with half of the request read.
        case halfARequest
        /// It has the whole request, and ends it without an answer.
        case beforeTheAnswer
    }

    /// Wherever an answer stays out, a capture is either kept or may have been taken, and never both:
    /// what was not sent is in the Inbox once, and what was sent in part or whole is not kept.
    @Test(arguments: Point.allCases)
    func aCaptureIsNeverKeptAndSent(_ point: Point) async throws {
        let place = Place()
        defer { place.remove() }
        place.writeToken()
        mkdir(place.support + "/run", 0o700)
        let app = try HalfAnApp(at: try #require(place.location.candidates.first), point)
        defer { app.stop() }
        var config = place.host().config
        config.handshakeTimeout =
            [.beforeTheWelcome, .welcomeTooLate].contains(point) ? .milliseconds(300) : .seconds(20)
        let host = NativeHost(config: config, requestTimeout: .seconds(20))
        let picture = Data(repeating: 7, count: 300_000).base64EncodedString()
        let reply = await host.handle(
            add("x-1", [["kind": "data", "mime": "image/png", "base64": picture]]))
        await host.close()
        app.stop()
        let sent = app.taken
        switch point {
        case .beforeTheWelcome, .welcomeTooLate, .insteadOfTheWelcome:
            #expect(json(reply)["host"] as? String == "queued")
            #expect(place.entries().count == 1)
            #expect(sent == 0)
        case .halfARequest, .beforeTheAnswer:
            #expect(failure(reply).code == "APP_NOT_RUNNING")
            #expect(place.entries().isEmpty)
            #expect(sent > 0)
        }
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

/// The app's end of the socket up to one point, and then nothing more.
private final class HalfAnApp: Sendable {
    private let listener: Int32
    private let bytes = Mutex(0)
    private let isOver = Mutex(false)

    /// How much of requests came in.
    var taken: Int { bytes.withLock { $0 } }

    init(at path: String, _ point: RelayTests.Point) throws {
        listener = socket(AF_UNIX, SOCK_STREAM, 0)
        var address = sockaddr_un()
        address.sun_family = sa_family_t(AF_UNIX)
        withUnsafeMutableBytes(of: &address.sun_path) { $0.copyBytes(from: Array(path.utf8)) }
        let bound = withUnsafePointer(to: &address) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                bind(listener, $0, socklen_t(MemoryLayout<sockaddr_un>.size))
            }
        }
        guard bound == 0, listen(listener, 8) == 0 else { throw POSIXError(.EADDRNOTAVAIL) }
        Thread.detachNewThread { [self] in serve(point) }
    }

    func stop() {
        let isFirst = isOver.withLock { over -> Bool in
            defer { over = true }
            return !over
        }
        guard isFirst else { return }
        shutdown(listener, SHUT_RDWR)
        close(listener)
    }

    private func serve(_ point: RelayTests.Point) {
        let line = accept(listener, nil, nil)
        guard line >= 0 else { return }
        var one: Int32 = 1
        setsockopt(line, SOL_SOCKET, SO_NOSIGPIPE, &one, socklen_t(MemoryLayout<Int32>.size))
        defer { close(line) }
        // `hello`, whole.
        _ = read(line, upTo: .max)
        let welcome =
            #"{"control":"welcome","session":"s","client":{"id":"cli_ext","label":"extension","name":"E","kind":"extension","scopes":["read","add"]},"library":{"id":"lib_main","name":"Main"}}"#
            + "\n"
        switch point {
        case .beforeTheWelcome:
            while !isOver.withLock({ $0 }) { usleep(10_000) }
        case .welcomeTooLate:
            // Until the host has gone, which ends what it sends.
            while recv(line, &one, 1, 0) > 0 {}
            _ = welcome.withCString { send(line, $0, strlen($0), 0) }
        case .insteadOfTheWelcome: break
        case .halfARequest, .beforeTheAnswer:
            _ = welcome.withCString { send(line, $0, strlen($0), 0) }
            let count = read(line, upTo: point == .halfARequest ? 100_000 : .max)
            bytes.withLock { $0 += count }
        }
    }

    /// Reads to the end of a line, or so many bytes; how many it was.
    private func read(_ line: Int32, upTo most: Int) -> Int {
        var buffer = [UInt8](repeating: 0, count: 4096)
        var count = 0
        while count < most {
            let got = recv(line, &buffer, min(buffer.count, most - count), 0)
            guard got > 0 else { break }
            count += got
            if buffer[got - 1] == 0x0A { break }
        }
        return count
    }
}
