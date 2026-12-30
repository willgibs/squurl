import CoreGraphics
import Darwin
import Foundation
import GRDB
import ImageIO
import SquurlModels
import Synchronization
import Testing
import UniformTypeIdentifiers

@testable import SquurlCore
@testable import SquurlIngest
@testable import SquurlStore

/// Shut until it is opened. Whoever comes before waits at it, a thread or a task.
private final class Gate: Sendable {
    private let isOpen = Mutex(false)
    private let came = Mutex(0)

    var count: Int { came.withLock { $0 } }
    func open() { isOpen.withLock { $0 = true } }
    private var stands: Bool { isOpen.withLock { $0 } }

    func block() {
        came.withLock { $0 += 1 }
        while !stands { usleep(2_000) }
    }
    func pass() async throws {
        came.withLock { $0 += 1 }
        while !stands { try await Task.sleep(for: .milliseconds(5)) }
    }
}

/// Has every reader of the library, so that nothing can be looked up until it lets go.
private struct HeldReaders {
    private let gate = Gate()
    private let holding: [Task<Void, any Error>]

    init(_ pool: DatabasePool) async throws {
        let (gate, count) = (gate, pool.configuration.maximumReaderCount)
        holding = (0..<count).map { _ in Task { try await pool.read { _ in gate.block() } } }
        while gate.count < count { try await Task.sleep(for: .milliseconds(5)) }
    }

    func letGo() async throws {
        gate.open()
        for one in holding { try await one.value }
    }
}

/// What a site, a link's address or a person's timing can do to a visit: whom it asks, whom it leaves
/// alone, and what it may write.
@Suite(.timeLimit(.minutes(5))) struct LinkVisitReviewTests {
    private func harness(_ transport: some FetchTransport) throws -> Harness {
        try Harness(
            fetcher: MediaFetcher(transport: transport),
            visitor: LinkVisitor(
                transport: transport,
                limits: VisitLimits(timeout: .seconds(600), rest: .seconds(3600))))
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

    private func visit(_ app: Session, _ id: String) async throws -> (String?, Int?) {
        let result = try await app.send("items.fetchPicture", ["id": id]).result
        let details = (result["error"] as? [String: Any])?["details"] as? [String: Any]
        return (result["picture"] as? String, details?["status"] as? Int)
    }

    private static func answer(_ status: Int, to location: String? = nil) -> FetchExchange {
        FetchExchange(status: status, location: location, connectedAddresses: [publicAddress])
    }

    /// A page called T with a picture, or that picture.
    private static func page(_ url: URL, _ sink: BodySink) -> FetchExchange {
        sink.append(
            url.path().hasSuffix(".png")
                ? FakeFetchTransport.cover
                : FakeFetchTransport.page("<title>T</title>", FakeFetchTransport.offers("/c.png")))
        return answer(200)
    }

    // MARK: Whom it asks

    /// This Mac, written in every way a page could try.
    @Test(arguments: [
        "https://[::ffff:127.0.0.1]:PORT/", "https://[::ffff:7f00:1]:PORT/",
        "https://[64:ff9b::7f00:1]:PORT/", "https://[2002:7f00:1::]:PORT/",
        "https://[::1%25lo0]:PORT/", "https://[fe80::1%25lo0]:PORT/", "https://[::]:PORT/",
        "https://0x7f.1:PORT/", "https://0177.0.0.1:PORT/", "https://127.1:PORT/",
        "https://0:PORT/", "https://0.0.0.0:PORT/", "https://127.0.0.1.:PORT/",
        "https://LOCALHOST.:PORT/", "https://a.localhost:PORT/",
        "https://%6c%6f%63alhost:PORT/", "https://%31%32%37.0.0.1:PORT/",
        "https://127\u{3002}0\u{3002}0\u{3002}1:PORT/", "https://\u{24DB}ocalhost:PORT/",
        "https://\u{FF11}\u{FF12}\u{FF17}.0.0.1:PORT/", "https://127.0.0.1:PORT\\@site.example/",
        "https://site.example@127.0.0.1:PORT/", "https://:word@site.example/",
    ])
    func noSpellingOfThisMacIsAsked(_ address: String) async throws {
        let server = try await LoopbackServer(response: LoopbackServer.png)
        let address = address.replacingOccurrences(of: "PORT", with: "\(server.port)")
        // Whatever is still a name after all the checks of names leads here.
        let real = NetworkTransport(resolve: { _ in [loopback] })
        guard case .failed(let failure) = await LinkVisitor(transport: real).visit(address) else {
            Issue.record("\(address) was visited")
            return
        }
        #expect(failure.reason == "blocked_address")
        let sends = ScriptedTransport { url, sink in
            if url.host() != "site.example" || url.user() != nil || url.password() != nil {
                return try await real.exchange(
                    url, for: .page, guarded: true, timeout: .seconds(5), sink: sink)
            }
            if url.path() == "/sends" { return Self.answer(302, to: address) }
            sink.append(FakeFetchTransport.page(FakeFetchTransport.offers(address)))
            return Self.answer(200)
        }
        let through = LinkVisitor(transport: sends)
        if case .page = await through.visit("https://site.example/sends") {
            Issue.record("a redirect to \(address) was followed")
        }
        if case .page(_, .bytes) = await through.visit("https://site.example/") {
            Issue.record("a picture at \(address) was asked for")
        }
        #expect(server.connections == 0)
    }

    @Test(arguments: [API.ClientKind.agent, .cli, .extension, .phone])
    func noOtherClientCanAsk(_ kind: API.ClientKind) async throws {
        let sites = ScriptedTransport { url, sink in Self.page(url, sink) }
        let h = try harness(sites)
        let app = try await h.session()
        let id = try await links(app, ["https://site.example/"])[0]
        let other = try await h.session(kind, scopes: [.read, .add, .organize, .canvas])
        let reply = try await other.send("items.fetchPicture", ["id": id])
        #expect(reply.code == "SCOPE_DENIED" && reply.reason == "app_only")
        #expect(sites.urls.isEmpty)
    }

    // MARK: Whom it leaves alone

    /// A short link leads to a site that is asked too much. That site is left alone, whichever way
    /// one comes to it, and the one that sent there is not.
    @Test(arguments: [429, 503])
    func theSiteThatIsAskedTooMuchIsTheOneLeftAlone(_ status: Int) async throws {
        let sites = ScriptedTransport { url, sink in
            switch (url.host(), url.path()) {
            case ("busy.example", _): Self.answer(status)
            case ("short.example", "/busy"): Self.answer(302, to: "https://busy.example/")
            case ("short.example", "/calm"): Self.answer(302, to: "https://calm.example/")
            default: Self.page(url, sink)
            }
        }
        let h = try harness(sites)
        let app = try await h.session()
        let ids = try await links(
            app,
            [
                "https://short.example/busy", "https://short.example/calm",
                "https://busy.example/other", "https://short.example/busy?again",
            ])
        #expect(try await visit(app, ids[0]) == ("failed", status))
        #expect(try await visit(app, ids[1]) == ("added", nil))
        #expect(try await visit(app, ids[2]) == ("failed", status))
        #expect(try await visit(app, ids[3]) == ("failed", status))
        #expect(sites.urls.filter { $0.contains("busy.example") } == ["https://busy.example/"])
    }

    /// The same of a site that holds the pictures of others.
    @Test func aSiteOfPicturesThatIsAskedTooMuchIsLeftAlone() async throws {
        let sites = ScriptedTransport { url, sink in
            if url.host() == "pictures.example" { return Self.answer(429) }
            sink.append(
                FakeFetchTransport.page(
                    "<title>T</title>", FakeFetchTransport.offers("https://pictures.example/c.png"))
            )
            return Self.answer(200)
        }
        let h = try harness(sites)
        let app = try await h.session()
        for id in try await links(app, (0..<3).map { "https://s\($0).example/" }) {
            #expect(try await visit(app, id) == ("unusable", 429))
            // Its page is read all the same.
            #expect(try await item(app, id)["title"] as? String == "T")
        }
        #expect(sites.urls.filter { $0.contains("pictures") }.count == 1)
    }

    // MARK: Stopping

    /// The library is busy, and Stop comes before the link was looked up: nobody is asked.
    @Test func aStopFindsAVisitThatIsStillLookingItsLinkUp() async throws {
        let sites = ScriptedTransport { url, sink in Self.page(url, sink) }
        let h = try harness(sites)
        let app = try await h.session()
        let id = try await links(app, ["https://site.example/"])[0]
        let readers = try await HeldReaders(h.core.store.pool)
        let batch = BatchID.generate()
        async let asked = app.send("items.fetchPicture", ["id": id], batch: batch)
        let end = ContinuousClock.now + .seconds(5)
        while h.core.visits.count == 0, ContinuousClock.now < end {
            try await Task.sleep(for: .milliseconds(5))
        }
        let stop = try await app.send("items.stopPictures", ["batchId": batch.rawValue])
        try await readers.letGo()
        #expect(stop.result["stopped"] as? Int == 1)
        #expect(try await asked.result["picture"] as? String == "stopped")
        #expect(sites.urls.isEmpty)
        #expect(h.core.visits.count == 0)
        #expect(await h.core.visitor.places.load == (0, 0))
    }

    /// Stop comes when a visit has its place and has asked nobody yet: nobody is asked, and the place is
    /// there for the next.
    @Test func aStopBetweenThePlaceAndTheRequestAsksNobody() async throws {
        let gate = Gate()
        let sites = ScriptedTransport { url, sink in
            if url.path() == "/first" {
                try await gate.pass()
                return Self.answer(404)
            }
            return Self.page(url, sink)
        }
        let h = try harness(sites)
        let app = try await h.session()
        let ids = try await links(
            app, ["first", "second"].map { "https://site.example/\($0)" })
        let places = h.core.visitor.places
        async let first = app.send("items.fetchPicture", ["id": ids[0]])
        while gate.count == 0 { try await Task.sleep(for: .milliseconds(5)) }
        let batch = BatchID.generate()
        async let second = app.send("items.fetchPicture", ["id": ids[1]], batch: batch)
        while await places.load != (1, 1) { try await Task.sleep(for: .milliseconds(5)) }
        // The first gives its place to the second, which cannot look its link up.
        let readers = try await HeldReaders(h.core.store.pool)
        gate.open()
        #expect(try await first.result["picture"] as? String == "failed")
        while await places.load != (1, 0) { try await Task.sleep(for: .milliseconds(5)) }
        let stop = try await app.send("items.stopPictures", ["batchId": batch.rawValue])
        try await readers.letGo()
        #expect(stop.result["stopped"] as? Int == 1)
        #expect(try await second.result["picture"] as? String == "stopped")
        #expect(sites.urls == ["https://site.example/first"])
        #expect(await places.load == (0, 0))
        #expect(try await visit(app, ids[1]) == ("added", nil))
    }

    /// A page that sends on, or offers a picture, just as Stop is pressed: nobody else is asked.
    @Test func whatWasStoppedAsksNobodyAnyMore() async throws {
        let sites = ScriptedTransport { url, sink in Self.page(url, sink) }
        let visitor = LinkVisitor(transport: sites)
        let visited = await Task {
            withUnsafeCurrentTask { $0?.cancel() }
            return await visitor.visit("https://site.example/")
        }.value
        #expect(visited == .failed(.timedOut))
        #expect(sites.urls.isEmpty)
    }

    /// Stop comes at the last moment there is: the picture is drawn, its file lies in its place and the
    /// rows are written. Nothing of it is kept, and the link can be visited again.
    @Test(arguments: [true, false])
    func whatWasStoppedIsNotKept(_ picture: Bool) async throws {
        let sites = ScriptedTransport { url, sink in
            if picture { return Self.page(url, sink) }
            sink.append(FakeFetchTransport.page("<title>T</title>"))
            return Self.answer(200)
        }
        let h = try harness(sites)
        let app = try await h.session()
        let id = try await links(app, ["https://site.example/"])[0]
        let batch = BatchID.generate()
        let (stopped, token, store) = (Sent<Int>(), app.token, h.core.store)
        store.atAddStep.withLock {
            $0 = { [weak core = h.core] step in
                guard step == .inserted, let core else { return }
                stopped.add(core.visits.stop(session: token, batch: batch))
            }
        }
        let result = try await app.send("items.fetchPicture", ["id": id], batch: batch).result
        store.atAddStep.withLock { $0 = nil }
        #expect(stopped.take() == [1])
        #expect(result["picture"] as? String == "stopped" && result["titled"] as? Bool == false)
        let left = try await item(app, id)
        #expect(left["width"] as? Int == 0 && left["title"] == nil)
        let files = FileManager.default.enumerator(atPath: store.package.originalsURL.path)
        #expect((files?.allObjects as? [String] ?? []).allSatisfy { !$0.contains(".") })
        #expect(try await store.activity(limit: 5).map(\.kind) == ["items.add"])
        let noted = try await store.pool.read {
            try Int.fetchOne($0, sql: "SELECT COUNT(*) FROM incoming")
        }
        #expect(noted == 0)
        #expect(await h.core.visitor.places.load == (0, 0) && h.core.visits.count == 0)
        #expect(try await visit(app, id) == (picture ? "added" : "none", nil))
        #expect(try await item(app, id)["title"] as? String == "T")
    }

    // MARK: What a person did meanwhile

    /// A link that a person threw away while it waited its turn is not visited.
    @Test func aLinkThrownAwayWhileItWaitsIsNotVisited() async throws {
        let gate = Gate()
        let sites = ScriptedTransport { url, sink in
            try await gate.pass()
            return Self.page(url, sink)
        }
        let h = try harness(sites)
        let app = try await h.session()
        let ids = try await links(
            app, ["first", "trashed", "deleted"].map { "https://site.example/\($0)" })
        async let first = app.send("items.fetchPicture", ["id": ids[0]])
        while gate.count == 0 { try await Task.sleep(for: .milliseconds(5)) }
        async let trashed = app.send("items.fetchPicture", ["id": ids[1]])
        async let deleted = app.send("items.fetchPicture", ["id": ids[2]])
        while await h.core.visitor.places.load != (1, 2) {
            try await Task.sleep(for: .milliseconds(5))
        }
        #expect(try await app.send("items.trash", ["ids": [ids[1], ids[2]]]).ok)
        #expect(try await app.send("items.deleteForever", ["ids": [ids[2]]]).ok)
        gate.open()
        #expect(try await first.result["picture"] as? String == "added")
        #expect(try await trashed.result["picture"] as? String == "stopped")
        #expect(try await deleted.code == "NOT_FOUND")
        #expect(sites.urls == ["https://site.example/first", "https://site.example/c.png"])
        #expect(await h.core.visitor.places.load == (0, 0))
        #expect(h.core.visits.count == 0)
    }

    /// Undone, and then given a picture or a name by the person: doing it again takes neither away.
    @Test(arguments: [true, false])
    func aRedoNeverTakesWhatAPersonGave(_ picture: Bool) async throws {
        let h = try harness(ScriptedTransport { url, sink in Self.page(url, sink) })
        let app = try await h.session()
        let id = try await links(app, ["https://site.example/"])[0]
        let visited = try await app.send("items.fetchPicture", ["id": id])
        let activity = try #require(visited.result["activityId"] as? String)
        let undone = try await app.send(
            "history.undo", ["target": ["kind": "activity", "id": activity]])
        let undo = try #require((undone.result["activityIds"] as? [String])?.first)
        if picture {
            let own = Pictures.png(width: 300, height: 200, bands: [(0x2050C0, 1)])
            _ = try await app.send(
                "items.add",
                [
                    "inputs": [
                        [
                            "kind": "url", "url": "https://site.example/",
                            "picture": ["base64": own.base64EncodedString()],
                        ]
                    ]
                ])
        } else {
            _ = try await app.send("items.update", ["id": id, "title": "Mine"])
        }
        let redo = try await app.send(
            "history.undo", ["target": ["kind": "activity", "id": undo]])
        #expect(redo.code == "CONFLICT", "\(redo.json)")
        let now = try await item(app, id)
        #expect(now["width"] as? Int == (picture ? 300 : 0))
        #expect(now["title"] as? String == (picture ? nil : "Mine"))
    }

    /// Renamed after the visit: an undo of the visit does not take the person's name away.
    @Test func anUndoNeverTakesAPersonsName() async throws {
        let h = try harness(ScriptedTransport { url, sink in Self.page(url, sink) })
        let app = try await h.session()
        let id = try await links(app, ["https://site.example/"])[0]
        let visited = try await app.send("items.fetchPicture", ["id": id])
        #expect(visited.result["titled"] as? Bool == true)
        let activity = try #require(visited.result["activityId"] as? String)
        _ = try await app.send("items.update", ["id": id, "title": "Mine"])
        let undo = try await app.send(
            "history.undo", ["target": ["kind": "activity", "id": activity]])
        #expect(undo.code == "CONFLICT")
        #expect(try await item(app, id)["title"] as? String == "Mine")
    }

    // MARK: What a page offers

    /// A title of nothing but characters that cannot be seen is none, and the next one counts.
    @Test(arguments: [
        "&zwj;", "&zwnj;&zwj; &zwj;", "&#x3164;", "&#xFE0F;&#x34F;", "\u{115F}\u{1160}",
    ])
    func aTitleNobodyCanSeeIsNone(_ text: String) {
        func title(_ head: String) -> String? {
            var reader = PageReader(limit: 1 << 20)
            _ = reader.take(Data("<html><head>\(head)</head>".utf8))
            return reader.offer(contentType: nil).title
        }
        #expect(title("<title>\(text)</title>") == nil)
        #expect(
            title("<meta property=og:title content=\"\(text)\"><title>Faces</title>") == "Faces")
    }

    /// A page's picture is drawn up to the size of a large photograph.
    @Test func aPictureOfVeryManyPixelsIsNotDrawn() async throws {
        let (width, height) = (8_001, 8_000)
        let context = try #require(
            CGContext(
                data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width,
                space: CGColorSpaceCreateDeviceGray(), bitmapInfo: 0))
        let data = NSMutableData()
        let to = try #require(
            CGImageDestinationCreateWithData(data, UTType.png.identifier as CFString, 1, nil))
        CGImageDestinationAddImage(to, try #require(context.makeImage()), nil)
        #expect(CGImageDestinationFinalize(to))
        let h = try Harness()
        guard case .unreadable = await h.core.ingest.offeredPicture(data as Data) else {
            Issue.record("it was drawn")
            return
        }
    }

    /// What is no picture is none, whatever the page calls it.
    @Test func aProgramIsNoPicture() async throws {
        let h = try Harness()
        for bytes in [
            Data([0xCF, 0xFA, 0xED, 0xFE]) + Data(count: 400), Data("#!/bin/sh\nexit\n".utf8),
            Data([0x50, 0x4B, 3, 4]) + Data(count: 400), Data("<html><script>1</script>".utf8),
            Data("GIF89a".utf8) + Data(count: 400), Data([0, 0, 1, 0, 1, 0]) + Data(count: 400),
        ] {
            let offered = await h.core.ingest.offeredPicture(bytes)
            if case .picture = offered { Issue.record("\(bytes.prefix(8) as NSData) was kept") }
        }
    }

    // MARK: Where its file came from

    /// Whether macOS's note that it came from elsewhere is on the link's picture.
    private func isNoted(_ h: Harness, _ id: String) async throws -> Bool {
        let item = try #require(ItemID(id))
        let file = try #require(try await h.core.store.originalFileURL(for: item))
        return getxattr(file.path, "com.apple.quarantine", nil, 0, 0, XATTR_NOFOLLOW) > 0
    }

    /// The picture a page offered came from elsewhere just as one that the extension sends with a
    /// link, so macOS's note is on both or on neither.
    @Test func aVisitedPictureIsNotedAsOneThatWasSent() async throws {
        let h = try harness(ScriptedTransport { url, sink in Self.page(url, sink) })
        let app = try await h.session()
        let ext = try await h.session(.extension, scopes: [.add])
        let sent = try await ext.send(
            "items.add",
            [
                "inputs": [
                    [
                        "kind": "url", "url": "https://sent.example/",
                        "picture": ["base64": FakeFetchTransport.cover.base64EncodedString()],
                    ]
                ]
            ])
        let first = try #require(
            (sent.result["outcomes"] as? [[String: Any]])?.first?["id"] as? String)
        let second = try await links(app, ["https://site.example/"])[0]
        #expect(try await visit(app, second) == ("added", nil))
        let isSentNoted = try await isNoted(h, first)
        #expect(try await isNoted(h, second) == isSentNoted)
    }
}
