import CoreGraphics
import Foundation
import ImageIO
import SquurlIngest
import SquurlModels
import SquurlStore
import Synchronization
import Testing
import UniformTypeIdentifiers

@testable import SquurlCore

/// Says that it reached a public address where it reached this Mac, so that a server of the test's own
/// can stand for a site.
private struct AsIfPublic: FetchTransport {
    let base: NetworkTransport
    func exchange(
        _ url: URL, for purpose: FetchPurpose, guarded: Bool, timeout: Duration, sink: BodySink
    ) async throws -> FetchExchange {
        var exchange = try await base.exchange(
            url, for: purpose, guarded: guarded, timeout: timeout, sink: sink)
        exchange.connectedAddresses = [publicAddress]
        return exchange
    }
}

/// Answers each address when it is let to, and counts how many it holds at once, in all and by host.
private final class HeldSites: FetchTransport {
    private struct State {
        var asked: [String] = []
        var now: [String: Int] = [:]
        var most = 0
        var mostOfAHost = 0
        var isOpen: Bool
        var waiting: [CheckedContinuation<Void, Never>] = []
    }
    private let state: Mutex<State>
    let answer: @Sendable (URL, BodySink) -> Int

    init(open: Bool = false, _ answer: @escaping @Sendable (URL, BodySink) -> Int = page) {
        state = Mutex(State(isOpen: open))
        self.answer = answer
    }

    static let page: @Sendable (URL, BodySink) -> Int = { url, sink in
        sink.append(
            url.path().hasSuffix(".png")
                ? FakeFetchTransport.cover
                : FakeFetchTransport.page("<title>T</title>", FakeFetchTransport.offers("/c.png")))
        return 200
    }

    var asked: [String] { state.withLock { $0.asked } }
    var most: (all: Int, ofAHost: Int) { state.withLock { ($0.most, $0.mostOfAHost) } }

    func open() {
        let waiting = state.withLock { s in
            s.isOpen = true
            defer { s.waiting = [] }
            return s.waiting
        }
        for one in waiting { one.resume() }
    }

    func exchange(
        _ url: URL, for purpose: FetchPurpose, guarded: Bool, timeout: Duration, sink: BodySink
    ) async throws -> FetchExchange {
        #expect(guarded)
        let host = url.host() ?? ""
        state.withLock { s in
            s.asked.append(url.absoluteString)
            s.now[host, default: 0] += 1
            s.most = max(s.most, s.now.values.reduce(0, +))
            s.mostOfAHost = max(s.mostOfAHost, s.now[host] ?? 0)
        }
        defer { state.withLock { $0.now[host, default: 1] -= 1 } }
        while !state.withLock({ $0.isOpen }) {
            try Task.checkCancellation()
            try await Task.sleep(for: .milliseconds(5))
        }
        let status = answer(url, sink)
        return FetchExchange(status: status, connectedAddresses: [publicAddress])
    }
}

/// What became of the picture of each link that was asked for.
private final class Answers: Sendable {
    private let given = Mutex<[String: String]>([:])
    var all: [String: String] { given.withLock { $0 } }
    func note(_ id: String, _ picture: String?) { given.withLock { $0[id] = picture } }
}

/// A page that answers and a picture that does not, and the time each request was given.
private final class SlowPicture: FetchTransport {
    let given = Mutex<[Duration]>([])
    func exchange(
        _ url: URL, for purpose: FetchPurpose, guarded: Bool, timeout: Duration, sink: BodySink
    ) async throws -> FetchExchange {
        given.withLock { $0.append(timeout) }
        if purpose == .picture { throw FetchFailure.timedOut }
        sink.append(
            FakeFetchTransport.page("<title>T</title>", FakeFetchTransport.offers("/c.png")))
        return FetchExchange(status: 200, connectedAddresses: [publicAddress])
    }
}

@Suite(.timeLimit(.minutes(5))) struct LinkVisitTests {
    /// A visit held up by a busy Mac is no visit that took too long.
    private static let unhurried = VisitLimits(timeout: .seconds(600))

    private func harness(
        _ transport: some FetchTransport, _ limits: VisitLimits = LinkVisitTests.unhurried
    )
        throws -> Harness
    {
        try Harness(
            fetcher: MediaFetcher(transport: transport),
            visitor: LinkVisitor(transport: transport, limits: limits))
    }

    private func links(_ app: Session, _ urls: [String]) async throws -> [String] {
        let reply = try await app.send(
            "items.add", ["inputs": urls.map { ["kind": "url", "url": $0] }])
        let outcomes = try #require(reply.result["outcomes"] as? [[String: Any]], "\(reply.json)")
        return outcomes.compactMap { $0["id"] as? String }
    }

    private func item(_ app: Session, _ id: String) async throws -> [String: Any] {
        let reply = try await app.send("items.get", ["ids": [id]])
        return try #require((reply.result["items"] as? [[String: Any]])?.first)
    }

    private func originals(_ h: Harness) -> [String] {
        let all = FileManager.default.enumerator(atPath: h.core.store.package.originalsURL.path)
        return (all?.allObjects as? [String] ?? []).filter { $0.contains(".") }
    }

    private func reason(_ reply: Reply) -> String? {
        let error = reply.result["error"] as? [String: Any]
        return (error?["details"] as? [String: Any])?["reason"] as? String
    }

    // MARK: What goes over the wire

    /// The whole of what one press sends, byte for byte. A change here changes what Squurl says of
    /// itself in docs/privacy-facts.md and on its privacy page.
    @Test func oneVisitIsTheseTwoRequestsAndNothingElse() async throws {
        let identity = try TestIdentity()
        let server = try await LoopbackServer(
            tls: identity.identity,
            answers: { request in
                let isPicture = request.hasPrefix("GET /cover%20one.png?v=2&w=3 ")
                let body =
                    isPicture
                    ? FakeFetchTransport.cover
                    : FakeFetchTransport.page(
                        "<title>Faces</title>",
                        FakeFetchTransport.offers("/cover%20one.png?v=2&amp;w=3#top"))
                return Data(
                    "HTTP/1.1 200 OK\r\nSet-Cookie: who=you\r\nContent-Type: text/html\r\nContent-Length: \(body.count)\r\n\r\n"
                        .utf8) + body
            })
        let transport = AsIfPublic(
            base: NetworkTransport(
                resolve: { _ in [.v4(0x7F00_0001)] }, refuses: { _ in false },
                anchors: [identity.certificate]))
        let h = try harness(transport)
        let app = try await h.session()
        let site = "trusted.example:\(server.port)"
        let id = try await links(app, ["https://\(site)/faces/m%C3%B6llen?ref=me#weights"])[0]

        let reply = try await app.send("items.fetchPicture", ["id": id])
        #expect(reply.result["picture"] as? String == "added", "\(reply.json)")
        func request(_ path: String, _ accept: String) -> String {
            [
                "GET \(path) HTTP/1.1", "Host: \(site)", "User-Agent: Squurl", "Accept: \(accept)",
                "Accept-Encoding: identity", "Connection: close", "", "",
            ].joined(separator: "\r\n")
        }
        #expect(
            server.requests == [
                request(
                    "/faces/m%C3%B6llen?ref=me",
                    "text/html, application/xhtml+xml;q=0.9, */*;q=0.1"),
                request(
                    "/cover%20one.png?v=2&w=3",
                    "image/jpeg, image/png, image/webp, image/*;q=0.5"),
            ])
        #expect(server.connections == 2)
        #expect(try await item(app, id)["title"] as? String == "Faces")
    }

    /// The connection is closed at the head's end, though the page says that much more is to come.
    @Test func aPageIsLeftAtTheEndOfItsHead() async throws {
        let identity = try TestIdentity()
        let server = try await LoopbackServer(
            response: Data(
                "HTTP/1.1 200 OK\r\nContent-Length: 90000000\r\n\r\n<html><head><title>T</title></head><body>"
                    .utf8), keepOpen: true, tls: identity.identity)
        let visitor = LinkVisitor(
            transport: AsIfPublic(
                base: NetworkTransport(
                    resolve: { _ in [.v4(0x7F00_0001)] }, refuses: { _ in false },
                    anchors: [identity.certificate])),
            limits: VisitLimits(timeout: .seconds(120)))
        let visited = await visitor.visit("https://trusted.example:\(server.port)/")
        #expect(visited == .page(title: "T", picture: .none))
    }

    /// No address on this Mac or its network is asked, for the app either: as the link, by a name that
    /// leads there, after a redirect and as the picture.
    @Test(arguments: [
        "https://127.0.0.1:PORT/", "https://localhost:PORT/", "https://[::1]:PORT/",
        "https://2130706433:PORT/", "https://router.local:PORT/", "https://inside.example:PORT/",
        "http://127.0.0.1:PORT/", "http://127.0.0.1/", "https://192.168.1.1/",
        "https://user:word@site.example/",
    ])
    func anAddressOnThisMacIsNeverAsked(_ address: String) async throws {
        let server = try await LoopbackServer(response: LoopbackServer.png)
        let address = address.replacingOccurrences(of: "PORT", with: "\(server.port)")
        let real = NetworkTransport(resolve: { _ in [.v4(0x7F00_0001)] })
        let visitor = LinkVisitor(transport: real)
        guard case .failed(let failure) = await visitor.visit(address) else {
            Issue.record("\(address) was visited")
            return
        }
        #expect(failure.reason == "blocked_address")

        // A public site that sends there, and one that names a picture there.
        let sends = ScriptedTransport { url, sink in
            if url.host() != "site.example" {
                return try await real.exchange(
                    url, for: .page, guarded: true, timeout: .seconds(5), sink: sink)
            }
            if url.path() == "/sends" {
                return FetchExchange(
                    status: 302, location: address, connectedAddresses: [publicAddress])
            }
            sink.append(
                FakeFetchTransport.page("<title>T</title>", FakeFetchTransport.offers(address)))
            return FetchExchange(status: 200, connectedAddresses: [publicAddress])
        }
        let through = LinkVisitor(transport: sends)
        if case .failed(let failure) = await through.visit("https://site.example/sends") {
            #expect(failure.reason == "blocked_address")
        } else {
            Issue.record("a redirect to \(address) was followed")
        }
        if case .page(let title, .failed(let failure)) = await through.visit(
            "https://site.example/")
        {
            #expect(title == "T" && failure.reason == "blocked_address")
        } else {
            Issue.record("a picture at \(address) was asked for")
        }
        #expect(server.connections == 0)
    }

    /// The person hears whose doing a refusal is: a site they know is no address on their Mac.
    @Test(arguments: [
        ("https://192.168.1.1/", "local"), ("http://localhost/", "local"),
        ("https://inside.example/", "private"), ("http://inside.example/", "private"),
        ("http://inside.example:8080/", nil),
    ])
    func aRefusedAddressSaysWhatKindItIs(_ address: String, _ kind: String?) async throws {
        let h = try harness(NetworkTransport(resolve: { _ in [.v4(0x0A00_0001)] }))
        let app = try await h.session()
        let id = try await links(app, [address])[0]
        let reply = try await app.send("items.fetchPicture", ["id": id])
        #expect(reply.result["picture"] as? String == "failed")
        #expect(reason(reply) == "blocked_address")
        let details = (reply.result["error"] as? [String: Any])?["details"] as? [String: Any]
        #expect(details?["address"] as? String == kind)
    }

    @Test func httpIsAskedForOverHTTPSThroughout() async throws {
        let sites = ScriptedTransport { url, sink in
            switch url.path() {
            case "/old":
                return FetchExchange(
                    status: 301, location: "http://www.site.example/new",
                    connectedAddresses: [publicAddress])
            case "/new":
                sink.append(
                    FakeFetchTransport.page(
                        "<title>T</title>",
                        FakeFetchTransport.offers("http://pictures.example/c.png")))
            default: sink.append(FakeFetchTransport.cover)
            }
            return FetchExchange(status: 200, connectedAddresses: [publicAddress])
        }
        let visited = await LinkVisitor(transport: sites).visit("http://site.example/old")
        #expect(visited == .page(title: "T", picture: .bytes(FakeFetchTransport.cover)))
        #expect(
            sites.urls == [
                "https://site.example/old", "https://www.site.example/new",
                "https://pictures.example/c.png",
            ])
    }

    // MARK: Bounds

    @Test func aPageAndAPictureHaveALimit() async throws {
        let endless = ScriptedTransport { url, sink in
            if url.path() == "/c.png" {
                while sink.append(FakeFetchTransport.cover) {}
                throw FetchFailure.tooLarge
            }
            sink.append(
                Data("<html><head><title>T</title>\(FakeFetchTransport.offers("/c.png"))".utf8))
            while sink.append(Data("<meta name=\"a\" content=\"b\">".utf8)) {}
            #expect(sink.count < 6_000)
            return FetchExchange(status: 200, connectedAddresses: [publicAddress])
        }
        let limits = VisitLimits(pageBytes: 5_000, pictureBytes: 20_000, timeout: .seconds(600))
        #expect(
            await LinkVisitor(transport: endless, limits: limits).visit("https://site.example/")
                == .page(title: "T", picture: .failed(.tooLarge)))
    }

    /// One time for all of it: a picture has what its page left of it, and a site that never answers
    /// ends with it. What was read before counts.
    @Test func aVisitHasOneTimeForAllOfIt() async throws {
        let sites = SlowPicture()
        let limits = VisitLimits(timeout: .seconds(600))
        #expect(
            await LinkVisitor(transport: sites, limits: limits).visit("https://site.example/")
                == .page(title: "T", picture: .failed(.timedOut)))
        let given = sites.given.withLock { $0 }
        #expect(given.count == 2 && given[0] <= .seconds(600) && given[1] < given[0])

        let silent = ScriptedTransport { _, _ in
            try await Task.sleep(for: .seconds(600))
            throw FetchFailure.unreachable
        }
        let short = LinkVisitor(transport: silent, limits: VisitLimits(timeout: .seconds(1)))
        #expect(await short.visit("https://site.example/") == .failed(.timedOut))
    }

    @Test func aCompressedPageIsNotGuessedAt() async throws {
        let sites = ScriptedTransport { _, sink in
            sink.append(Data([0x1F, 0x8B, 8, 0, 0, 0, 0, 0, 0, 3, 1, 2, 3, 4, 5]))
            return FetchExchange(
                status: 200, connectedAddresses: [publicAddress], isEncoded: true)
        }
        #expect(
            await LinkVisitor(transport: sites).visit("https://site.example/")
                == .failed(.notMedia))
        let head = try HTTPResponseReader<Chunks>.parse(
            Data(
                "HTTP/1.1 200 OK\r\nContent-Encoding: gzip\r\nContent-Type: text/html; charset=euc-jp"
                    .utf8))
        #expect(head.isEncoded && head.contentType == "text/html; charset=euc-jp")
    }

    @Test func manyVisitsWaitTheirTurn() async throws {
        let sites = HeldSites(open: true)
        let h = try harness(sites)
        let app = try await h.session()
        // Forty links at one site, and forty at as many.
        let ids = try await links(
            app,
            (0..<40).map { "https://one.example/\($0)" }
                + (0..<40).map { "https://s\($0).example/" })
        let answers = try await withThrowingTaskGroup(of: String?.self) { group in
            for id in ids {
                group.addTask {
                    try await app.send("items.fetchPicture", ["id": id]).result["picture"]
                        as? String
                }
            }
            return try await group.reduce(into: [String?]()) { $0.append($1) }
        }
        #expect(answers.allSatisfy { $0 == "added" } && answers.count == 80)
        #expect(sites.asked.count == 160)
        #expect(sites.most.all <= 4 && sites.most.ofAHost == 1)
        #expect(await h.core.visitor.places.load == (0, 0))
        #expect(h.core.visits.count == 0)
        await h.core.stop()
    }

    @Test(arguments: [429, 503])
    func aHostThatIsAskedTooMuchIsLeftAlone(_ status: Int) async throws {
        let sites = HeldSites { url, sink in
            url.host() == "busy.example" ? status : HeldSites.page(url, sink)
        }
        let h = try harness(sites, VisitLimits(timeout: .seconds(600), rest: .seconds(3600)))
        let app = try await h.session()
        let ids = try await links(
            app, (0..<9).map { "https://busy.example/\($0)" } + ["https://calm.example/"])
        async let answers = withThrowingTaskGroup(of: (String?, Int?).self) { group in
            for id in ids.prefix(9) {
                group.addTask {
                    let result = try await app.send("items.fetchPicture", ["id": id]).result
                    let details = (result["error"] as? [String: Any])?["details"] as? [String: Any]
                    return (result["picture"] as? String, details?["status"] as? Int)
                }
            }
            return try await group.reduce(into: [(String?, Int?)]()) { $0.append($1) }
        }
        while await h.core.visitor.places.load.waiting < 8 {
            try await Task.sleep(for: .milliseconds(5))
        }
        sites.open()
        #expect(try await answers.allSatisfy { $0 == ("failed", status) })
        #expect(sites.asked.count == 1)
        // One that comes later is not asked for either, and another site is.
        let calm = try await app.send("items.fetchPicture", ["id": ids[9]])
        #expect(calm.result["picture"] as? String == "added")
        _ = try await app.send("items.fetchPicture", ["id": ids[0]])
        #expect(sites.asked.filter { $0.contains("busy") }.count == 1)
    }

    // MARK: Stopping

    @Test func stopEndsTheVisitsOfItsBatchAndNoOther() async throws {
        let sites = HeldSites()
        let h = try harness(sites)
        let app = try await h.session()
        let ids = try await links(app, (0..<7).map { "https://s\($0).example/" })
        let (batch, other) = (BatchID.generate(), BatchID.generate())
        let answers = Answers()
        @Sendable func press(_ ids: some Sequence<String> & Sendable, _ batch: BatchID) async {
            await withTaskGroup(of: Void.self) { group in
                for id in ids {
                    group.addTask {
                        let reply = try? await app.send(
                            "items.fetchPicture", ["id": id], batch: batch)
                        let picture = reply?.result["picture"] as? String
                        answers.note(id, picture)
                    }
                }
            }
        }
        async let kept: Void = press([ids[6]], other)
        while sites.asked.count < 1 { try await Task.sleep(for: .milliseconds(5)) }
        async let stopped: Void = press(ids.prefix(6), batch)
        // Three run beside the other, and three wait. One that has its place looks its link up before it
        // asks, and a stop in between keeps it from asking at all.
        while await h.core.visitor.places.load != (4, 3) || sites.asked.count < 4 {
            try await Task.sleep(for: .milliseconds(5))
        }
        let reply = try await app.send("items.stopPictures", ["batchId": batch.rawValue])
        #expect(reply.result["stopped"] as? Int == 6)
        await stopped
        #expect(answers.all.values.allSatisfy { $0 == "stopped" } && answers.all.count == 6)
        #expect(sites.asked.count == 4 && Set(sites.asked).count == 4, "\(sites.asked)")
        sites.open()
        await kept
        #expect(answers.all[ids[6]] == "added")
        for id in ids.prefix(6) {
            let left = try await item(app, id)
            #expect(left["width"] as? Int == 0 && left["title"] == nil)
        }
        let again = try await app.send("items.stopPictures", ["batchId": batch.rawValue])
        #expect(again.result["stopped"] as? Int == 0)
        // A place that was given back is there for the next.
        let next = try await app.send("items.fetchPicture", ["id": ids[0]], batch: batch)
        #expect(next.result["picture"] as? String == "added")
    }

    @Test(arguments: [true, false])
    func noVisitOutlivesItsSessionOrTheCore(_ session: Bool) async throws {
        let sites = HeldSites()
        let h = try harness(sites)
        let app = try await h.session()
        let ids = try await links(app, (0..<6).map { "https://s\($0).example/" })
        async let answers = withThrowingTaskGroup(of: String?.self) { group in
            for id in ids {
                group.addTask {
                    try await app.send("items.fetchPicture", ["id": id]).result["picture"]
                        as? String
                }
            }
            return try await group.reduce(into: [String?]()) { $0.append($1) }
        }
        while await h.core.visitor.places.load != (4, 2) || sites.asked.count < 4 {
            try await Task.sleep(for: .milliseconds(5))
        }
        if session { app.close() } else { await h.core.stop() }
        #expect(try await answers.allSatisfy { $0 == "stopped" })
        let later = try await app.send("items.fetchPicture", ["id": ids[0]])
        #expect(later.result["picture"] as? String == "stopped" || !later.ok)
        #expect(sites.asked.count == 4 && Set(sites.asked).count == 4, "\(sites.asked)")
    }

    // MARK: What changed meanwhile

    @Test func aLinkAskedForTwiceIsVisitedOnce() async throws {
        let sites = HeldSites()
        let h = try harness(sites)
        let app = try await h.session()
        let id = try await links(app, ["https://site.example/"])[0]
        async let first = app.send("items.fetchPicture", ["id": id])
        async let second = app.send("items.fetchPicture", ["id": id])
        while await h.core.visitor.places.load != (1, 1) {
            try await Task.sleep(for: .milliseconds(5))
        }
        sites.open()
        let both = try await [first, second].compactMap { $0.result["picture"] as? String }
        #expect(both.sorted() == ["added", "kept"])
        #expect(sites.asked.count == 2)
        #expect(originals(h).count == 1)
    }

    @Test func whatAPersonDidMeanwhileStays() async throws {
        let sites = HeldSites()
        let h = try harness(sites)
        let app = try await h.session()
        let ids = try await links(
            app, ["https://a.example/", "https://b.example/", "https://c.example/"])
        async let named = app.send("items.fetchPicture", ["id": ids[0]])
        async let given = app.send("items.fetchPicture", ["id": ids[1]])
        async let gone = app.send("items.fetchPicture", ["id": ids[2]])
        while sites.asked.count < 3 { try await Task.sleep(for: .milliseconds(5)) }
        _ = try await app.send("items.update", ["id": ids[0], "title": "Mine"])
        let picture = Pictures.png(width: 300, height: 200, bands: [(0x2050C0, 1)])
        _ = try await app.send(
            "items.add",
            [
                "inputs": [
                    [
                        "kind": "url", "url": "https://b.example/",
                        "picture": ["base64": picture.base64EncodedString()],
                    ]
                ]
            ])
        _ = try await app.send("items.trash", ["ids": [ids[2]]])
        #expect(try await app.send("items.deleteForever", ["ids": [ids[2]]]).ok)
        sites.open()

        let first = try await named
        #expect(first.result["picture"] as? String == "added")
        #expect(first.result["titled"] as? Bool == false)
        #expect(try await item(app, ids[0])["title"] as? String == "Mine")
        // Its picture is the browser's, and the title is one it did not have.
        let second = try await given
        #expect(second.result["picture"] as? String == "kept")
        #expect(second.result["titled"] as? Bool == true)
        #expect(try await item(app, ids[1])["width"] as? Int == 300)
        #expect(try await gone.code == "NOT_FOUND")
        // No picture that nobody took is left on the disk.
        #expect(originals(h).count == 2)
    }

    @Test func oneUndoTakesAWholePressBack() async throws {
        let h = try harness(HeldSites(open: true))
        let app = try await h.session()
        let ids = try await links(app, (0..<5).map { "https://s\($0).example/" })
        let batch = BatchID.generate()
        for id in ids { _ = try await app.send("items.fetchPicture", ["id": id], batch: batch) }
        let undone = try await app.send(
            "history.undo", ["target": ["kind": "batch", "id": batch.rawValue]])
        #expect(undone.ok, "\(undone.json)")
        for id in ids {
            let left = try await item(app, id)
            #expect(left["width"] as? Int == 0 && left["title"] == nil)
        }
    }

    // MARK: Pictures

    private static func picture(_ type: UTType, _ width: Int, _ height: Int, clear: Bool = false)
        -> Data
    {
        let context = CGContext(
            data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
            space: CGColorSpace(name: CGColorSpace.sRGB)!,
            bitmapInfo: (clear ? CGImageAlphaInfo.premultipliedLast : .noneSkipLast).rawValue)!
        context.setFillColor(CGColor(srgbRed: 0.2, green: 0.4, blue: 0.7, alpha: 1))
        context.fill(CGRect(x: 0, y: 0, width: width / 2, height: height))
        let data = NSMutableData()
        let to = CGImageDestinationCreateWithData(data, type.identifier as CFString, 1, nil)!
        CGImageDestinationAddImage(to, context.makeImage()!, nil)
        CGImageDestinationFinalize(to)
        return data as Data
    }

    @Test func aPictureIsCarriedAsItCameOrDrawnAnew() async throws {
        let h = try Harness()
        let ingest = h.core.ingest
        func offered(_ bytes: Data) async -> (same: Bool, facts: LinkPictureFacts)? {
            guard case .picture(let data, let facts) = await ingest.offeredPicture(bytes) else {
                return nil
            }
            return (data == bytes, facts)
        }
        for type in [UTType.png, .jpeg] {
            let kept = try #require(await offered(Self.picture(type, 1200, 630)))
            #expect(kept.same && kept.facts.width == 1200 && kept.facts.height == 630)
        }
        // One larger than a link carries, and kinds it does not.
        let large = try #require(await offered(Self.picture(.jpeg, 5000, 2500)))
        #expect(!large.same && large.facts.mime == "image/jpeg")
        #expect(large.facts.width == 2048 && large.facts.height == 1024)
        let drawn = try #require(await offered(Self.picture(.gif, 400, 300)))
        #expect(!drawn.same && drawn.facts.width == 400)
        // Kinds that a person may save, and no page shows.
        for type in [UTType.tiff, .bmp] {
            #expect(await offered(Self.picture(type, 400, 300)) == nil, "\(type)")
        }
        let clear = try #require(await offered(Self.picture(.png, 5000, 300, clear: true)))
        #expect(clear.facts.mime == "image/png")
        // An icon, and what is no picture.
        for bytes in [
            Self.picture(.png, 199, 199), Self.picture(.gif, 64, 64), Data(),
            Data("%PDF-1.7\n".utf8),
            Data("<svg xmlns='http://www.w3.org/2000/svg' width='900' height='900'/>".utf8),
            Self.picture(.jpeg, 900, 900).prefix(100),
        ] {
            #expect(await offered(bytes) == nil)
        }
        #expect(await offered(Self.picture(.png, 200, 20)) != nil)
    }

    /// A few bytes can say that they are an enormous picture: it is not drawn.
    @Test func aPictureThatSaysItIsEnormousIsNone() async throws {
        var bytes = [UInt8](Self.picture(.png, 300, 300))
        for (at, size) in [(16, 60_000), (20, 60_000)] as [(Int, UInt32)] {
            withUnsafeBytes(of: size.bigEndian) { bytes.replaceSubrange(at..<(at + 4), with: $0) }
        }
        let h = try Harness()
        guard case .unreadable = await h.core.ingest.offeredPicture(Data(bytes)) else {
            Issue.record("it was drawn")
            return
        }
    }

    // MARK: Titles

    @Test(arguments: [
        ("https://a.example/", "https://a.example/", false),
        ("https://a.example/x", "https://www.a.example/x/", false),
        ("https://www.a.example/", "https://a.example/en", false),
        ("https://A.example./", "https://a.example/en", false),
        ("https://a.example/", "https://b.example/", true),
        ("https://a.example/", "https://accounts.a.example/", true),
        ("https://a.example/doc", "https://a.example/login", true),
        ("https://a.example/doc", "https://a.example/account/Sign-In?next=%2F", true),
        ("https://a.example/doc", "https://a.example/sso/start", true),
        ("https://a.example/doc", "https://a.example/login.php", true),
        // What the person saved is not elsewhere, and neither is a page about it.
        ("https://a.example/login", "https://a.example/login", false),
        ("https://a.example/doc", "https://a.example/login-forms-we-like", false),
    ])
    func aTitleIsTheLinksOwn(_ from: String, _ to: String, _ isElsewhere: Bool) throws {
        let (from, to) = (try #require(URL(string: from)), try #require(URL(string: to)))
        #expect(LinkVisitor.isElsewhere(from: from, to) == isElsewhere)
    }
}
