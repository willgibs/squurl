import Foundation
import Network
import SquurlModels
import Synchronization
import Testing

@testable import SquurlCore

/// A transport that answers from a script and records every URL it was asked for.
final class ScriptedTransport: FetchTransport {
    typealias Answer = @Sendable (URL, BodySink) async throws -> FetchExchange
    let answer: Answer
    let asked = Mutex<[URL]>([])

    init(_ answer: @escaping Answer) { self.answer = answer }

    func exchange(_ url: URL, guarded: Bool, timeout: Duration, sink: BodySink) async throws
        -> FetchExchange
    {
        asked.withLock { $0.append(url) }
        return try await answer(url, sink)
    }

    var urls: [String] { asked.withLock { $0.map(\.absoluteString) } }
}

let publicAddress = FakeFetchTransport.publicAddress

/// Sends `body` with a 200 from a public address.
func serving(_ body: Data, from address: SquurlCore.IPAddress = publicAddress) -> ScriptedTransport
{
    ScriptedTransport { _, sink in
        guard sink.append(body) else { throw FetchFailure.tooLarge }
        return FetchExchange(status: 200, connectedAddresses: [address])
    }
}

func fetch(
    _ transport: some FetchTransport, _ url: String, guarded: Bool = true,
    limits: FetchLimits = FetchLimits(), in dir: TempDir
) async -> Result<FetchedMedia, FetchFailure> {
    await MediaFetcher(transport: transport, limits: limits).fetch(
        url, guarded: guarded, into: dir.url.appending(path: "tmp"))
}

/// What is left in the download folder.
func leftovers(_ dir: TempDir) -> [String] {
    (try? FileManager.default.contentsOfDirectory(atPath: dir.url.appending(path: "tmp").path))
        ?? []
}

@Suite struct AddressPolicyTests {
    @Test(arguments: [
        "127.0.0.1", "127.255.255.254", "2130706433", "0x7f000001", "0x7F.0.0.1", "0177.0.0.1",
        "017700000001", "127.1", "127.0.1", "0", "0.0.0.0", "10.0.0.1", "10.255.255.255",
        "172.16.0.1", "172.31.255.255", "192.168.0.1", "169.254.169.254", "100.64.0.1",
        "100.127.255.255", "192.0.0.1", "198.18.0.1", "224.0.0.1", "239.255.255.250",
        "255.255.255.255", "240.0.0.1", "localhost", "LOCALHOST", "localhost.", "a.localhost",
        "printer.local", "Printer.Local.", "local", "::1", "[::1]", "::", "::ffff:127.0.0.1",
        "::ffff:7f00:1", "::ffff:10.0.0.1", "::127.0.0.1", "::ffff:169.254.169.254",
        "64:ff9b::7f00:1", "64:ff9b::a00:1", "2002:7f00:1::1", "2002:c0a8:101::1", "fe80::1",
        "fe80::1%en0", "febf::1", "fc00::1", "fd12:3456::1", "fec0::1", "ff02::1", "ff05::2",
        "", "1:2:3", "[::1",
    ])
    func refused(_ host: String) {
        #expect(AddressPolicy.refuses(host: host), "\(host)")
    }

    @Test(arguments: [
        "example.com", "media.squurl.test", "8.8.8.8", "1.1.1.1", "93.184.216.34", "172.32.0.1",
        "172.15.255.255", "100.128.0.1", "192.169.0.1", "11.0.0.1", "203.0.113.10",
        "2606:4700:4700::1111", "[2001:db8::1]", "::ffff:8.8.8.8", "64:ff9b::808:808",
        "2002:808:808::1", "1.2.3.4.5", "0x7f000001.example", "local.example.com",
        "localhost.example.com",
    ])
    func allowed(_ host: String) {
        #expect(!AddressPolicy.refuses(host: host), "\(host)")
    }

    @Test func numericHostsAreReadAsAResolverReadsThem() {
        #expect(AddressPolicy.atonIPv4("2130706433") == 0x7F00_0001)
        #expect(AddressPolicy.atonIPv4("0x7f.1") == 0x7F00_0001)
        #expect(AddressPolicy.atonIPv4("0300.0250.1.1") == 0xC0A8_0101)
        #expect(AddressPolicy.atonIPv4("1.2.3.256") == nil)
        #expect(AddressPolicy.atonIPv4("4294967296") == nil)
        #expect(AddressPolicy.atonIPv4("08.1.1.1") == nil)  // not octal
        #expect(AddressPolicy.atonIPv4("+1.1.1.1") == nil)
        #expect(AddressPolicy.atonIPv4("1..1") == nil)
    }
}

@Suite struct MediaFetcherTests {
    @Test func theTypeComesFromTheBytesNotTheName() async throws {
        let dir = try TempDir()
        let result = await fetch(
            serving(FakeFetchTransport.png), "https://cdn.example/photo.jpg?x=1", in: dir)
        let media = try result.get()
        #expect(media.mime == "image/png")
        #expect(media.file.pathExtension == "png")
        #expect(Handlers.fileName(media.finalURL) == "photo.jpg")
        let attributes = try FileManager.default.attributesOfItem(atPath: media.file.path)
        #expect((attributes[.posixPermissions] as? NSNumber)?.intValue == 0o600)
    }

    @Test(arguments: [
        Data("<!doctype html><p>hi</p>".utf8),
        Data("%PDF-1.4\n%âãÏÓ\n".utf8),
        Data(#"<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>"#.utf8),
        Data("GIF89a".utf8),  // a signature and nothing more
        Data(),
    ])
    func anythingButAnImageOrVideoIsNotMedia(_ body: Data) async throws {
        let dir = try TempDir()
        #expect(
            await fetch(serving(body), "https://cdn.example/x.png", in: dir) == .failure(.notMedia))
        #expect(leftovers(dir).isEmpty)
    }

    @Test func aRefusedConnectedAddressDiscardsTheResponse() async throws {
        let dir = try TempDir()
        let rebinding = serving(FakeFetchTransport.png, from: .v4(0x0A00_0001))
        #expect(
            await fetch(rebinding, "https://cdn.example/a.png", in: dir)
                == .failure(.blockedAddress))
        #expect(leftovers(dir).isEmpty)
        // The app is not guarded.
        #expect(
            (try? await fetch(rebinding, "https://cdn.example/a.png", guarded: false, in: dir).get())
                != nil)
    }

    @Test func anUnknownConnectedAddressIsRefusedWhenGuarded() async throws {
        let dir = try TempDir()
        let silent = ScriptedTransport { _, sink in
            sink.append(FakeFetchTransport.png)
            return FetchExchange(status: 200, connectedAddresses: [])
        }
        #expect(
            await fetch(silent, "https://cdn.example/a.png", in: dir) == .failure(.blockedAddress))
    }

    @Test func refusedHostsAndCredentialsNeverReachTheTransport() async throws {
        let dir = try TempDir()
        let transport = serving(FakeFetchTransport.png)
        for url in [
            "http://127.0.0.1/a.png", "http://0x7f000001/a.png", "http://[::ffff:10.0.0.1]/a.png",
            "http://router.local/a.png", "https://user:pw@cdn.example/a.png",
            "https://user@cdn.example/a.png",
        ] {
            #expect(await fetch(transport, url, in: dir) == .failure(.blockedAddress), "\(url)")
        }
        #expect(
            await fetch(transport, "https://u:p@cdn.example/a.png", guarded: false, in: dir)
                == .failure(.blockedAddress))
        #expect(transport.urls.isEmpty)
    }

    @Test func everyRedirectIsCheckedAgain() async throws {
        let dir = try TempDir()
        let targets = [
            "http://192.168.1.1/a.png", "/../a.png?then=http://10.0.0.1", "ftp://cdn.example/a.png",
            "file:///etc/passwd", "data:image/png;base64,AAAA", "http://cdn.example/a.png",
            "javascript:alert(1)",
        ]
        for target in targets {
            let transport = ScriptedTransport { url, sink in
                if url.path == "/start" {
                    return FetchExchange(
                        status: 302, location: target, connectedAddresses: [publicAddress])
                }
                sink.append(FakeFetchTransport.png)
                return FetchExchange(status: 200, connectedAddresses: [publicAddress])
            }
            let result = await fetch(transport, "https://cdn.example/start", in: dir)
            if target.hasPrefix("/") {
                #expect((try? result.get()) != nil, "\(target)")
            } else {
                #expect(result == .failure(.blockedAddress), "\(target)")
                #expect(transport.urls == ["https://cdn.example/start"], "\(target)")
            }
        }
        #expect(leftovers(dir).allSatisfy { $0.hasSuffix(".png") })  // the one success
    }

    @Test func aRedirectFromARefusedAddressIsNotFollowed() async throws {
        let dir = try TempDir()
        let transport = ScriptedTransport { _, _ in
            FetchExchange(
                status: 302, location: "https://cdn.example/next",
                connectedAddresses: [.v4(0x7F00_0001)])
        }
        #expect(
            await fetch(transport, "https://cdn.example/start", in: dir)
                == .failure(.blockedAddress))
        #expect(transport.urls.count == 1)
    }

    @Test func fiveRedirectsAreFollowedAndTheSixthFails() async throws {
        let dir = try TempDir()
        let fake = FakeFetchTransport()
        #expect(
            (try? await fetch(fake, "https://media.squurl.test/redirect/5", in: dir).get()) != nil)
        #expect(
            await fetch(fake, "https://media.squurl.test/redirect/6", in: dir)
                == .failure(.tooManyRedirects))
        let small = FetchLimits(maxRedirects: 0)
        #expect(
            await fetch(fake, "https://media.squurl.test/redirect/1", limits: small, in: dir)
                == .failure(.tooManyRedirects))
    }

    @Test func theBodyLimitIsCountedWhileReading() async throws {
        let dir = try TempDir()
        let limits = FetchLimits(maxBytes: 100)
        // A server that keeps sending in small chunks, whatever length it declared.
        let endless = ScriptedTransport { _, sink in
            while sink.append(Data(repeating: 0x41, count: 30)) { try Task.checkCancellation() }
            throw FetchFailure.tooLarge
        }
        #expect(
            await fetch(endless, "https://cdn.example/a.png", limits: limits, in: dir)
                == .failure(.tooLarge))
        let exact = serving(Data(FakeFetchTransport.png), from: publicAddress)
        #expect(
            (try? await fetch(
                exact, "https://cdn.example/a.png",
                limits: FetchLimits(maxBytes: FakeFetchTransport.png.count), in: dir
            ).get()) != nil)
        #expect(
            await fetch(
                exact, "https://cdn.example/a.png",
                limits: FetchLimits(maxBytes: FakeFetchTransport.png.count - 1), in: dir)
                == .failure(.tooLarge))
        #expect(
            await fetch(FakeFetchTransport(), "https://media.squurl.test/huge", in: dir)
                == .failure(.tooLarge))
        #expect(leftovers(dir).filter { !$0.hasSuffix(".png") }.isEmpty)
    }

    @Test(arguments: [404, 500, 304, 302, 101, 199, 300])
    func statusesOutside200sFail(_ status: Int) async throws {
        let dir = try TempDir()
        let transport = ScriptedTransport { _, sink in
            sink.append(FakeFetchTransport.png)
            return FetchExchange(status: status, connectedAddresses: [publicAddress])
        }
        let result = await fetch(transport, "https://cdn.example/a.png", in: dir)
        #expect(result == .failure(.httpStatus(status)))
        if case .failure(let failure) = result {
            #expect(failure.apiError.code == .fetchFailed)
            #expect(failure.apiError.details?["status"] == .number(Double(status)))
            #expect(failure.apiError.retryable == (status >= 500 ? true : nil))
        }
        #expect(leftovers(dir).isEmpty)
    }

    @Test func theDeadlineCancelsAStalledDownloadAndCleansUp() async throws {
        let dir = try TempDir()
        let cancelled = Mutex(false)
        let stalled = ScriptedTransport { _, sink in
            sink.append(Data(repeating: 1, count: 10))
            do {
                try await Task.sleep(for: .seconds(3600))
            } catch {
                cancelled.withLock { $0 = true }
                throw error
            }
            return FetchExchange(status: 200, connectedAddresses: [publicAddress])
        }
        let limits = FetchLimits(timeout: .milliseconds(100))
        #expect(
            await fetch(stalled, "https://cdn.example/a.png", limits: limits, in: dir)
                == .failure(.timedOut))
        #expect(cancelled.withLock { $0 })
        #expect(leftovers(dir).isEmpty)
    }

    @Test func cancellingTheCommandLeavesNothingBehind() async throws {
        let dir = try TempDir()
        let started = AsyncStream<Void>.makeStream()
        let stalled = ScriptedTransport { _, sink in
            sink.append(Data(repeating: 1, count: 10))
            started.continuation.yield()
            try await Task.sleep(for: .seconds(3600))
            return FetchExchange(status: 200, connectedAddresses: [publicAddress])
        }
        let task = Task { await fetch(stalled, "https://cdn.example/a.png", in: dir) }
        for await _ in started.stream { break }
        task.cancel()
        _ = await task.value
        #expect(leftovers(dir).isEmpty)
    }

    @Test func concurrentDownloadsWaitForASlot() async throws {
        let dir = try TempDir()
        let open = Mutex(false)
        let running = Mutex(0)
        let most = Mutex(0)
        let transport = ScriptedTransport { _, sink in
            running.withLock { n in
                n += 1
                most.withLock { $0 = max($0, n) }
            }
            while !open.withLock({ $0 }) { try await Task.sleep(for: .milliseconds(1)) }
            running.withLock { $0 -= 1 }
            sink.append(FakeFetchTransport.png)
            return FetchExchange(status: 200, connectedAddresses: [publicAddress])
        }
        let fetcher = MediaFetcher(transport: transport, concurrency: 2)
        let into = dir.url.appending(path: "tmp")
        let all = Task {
            await withTaskGroup(of: Bool.self) { group in
                for _ in 0..<5 {
                    group.addTask {
                        (try? await fetcher.fetch(
                            "https://cdn.example/a.png", guarded: true, into: into
                        ).get()) != nil
                    }
                }
                var ok = 0
                for await success in group where success { ok += 1 }
                return ok
            }
        }
        // Wait (without a time limit) until two run and three wait, then let them through.
        while await fetcher.slots.load != (2, 3) || transport.urls.count < 2 {
            try await Task.sleep(for: .milliseconds(1))
        }
        #expect(transport.urls.count == 2)
        open.withLock { $0 = true }
        #expect(await all.value == 5)
        #expect(most.withLock { $0 } == 2)
        #expect(await fetcher.slots.load == (0, 0))
    }
}

@Suite struct URLSessionTransportTests {
    @Test func sessionsKeepNothingAndUseNoProxy() {
        let c = URLSessionTransport.configuration(timeout: 30)
        #expect(c.httpCookieStorage == nil)
        #expect(c.httpShouldSetCookies == false)
        #expect(c.urlCredentialStorage == nil)
        #expect(c.urlCache == nil)
        #expect(c.connectionProxyDictionary?.isEmpty == true)
        #expect(c.requestCachePolicy == .reloadIgnoringLocalAndRemoteCacheData)
        #expect(URLSessionTransport.userAgent == "Squurl")
    }

    @Test func aNameThatResolvesInwardIsRefusedBeforeConnecting() async throws {
        // `localhost` resolves from /etc/hosts, so this needs no network; the request is
        // refused before any connection (the listener sees nothing).
        let server = try await LoopbackServer(response: LoopbackServer.png)
        let dir = try TempDir()
        let (_, handle) = try MediaFetcher.createPrivateFile(in: dir.url)
        let sink = BodySink(handle: handle, limit: 1000)
        await #expect(throws: FetchFailure.blockedAddress) {
            _ = try await URLSessionTransport().exchange(
                URL(string: "http://localhost:\(server.port)/a.png")!, guarded: true,
                timeout: .seconds(30), sink: sink)
        }
        #expect(server.requests.isEmpty)
    }

    @Test func theTransportReportsTheAddressItConnectedTo() async throws {
        let server = try await LoopbackServer(response: LoopbackServer.png)
        let dir = try TempDir()
        let (_, handle) = try MediaFetcher.createPrivateFile(in: dir.url)
        let sink = BodySink(handle: handle, limit: 1000)
        let exchange = try await URLSessionTransport().exchange(
            URL(string: "http://127.0.0.1:\(server.port)/a.png")!, guarded: false,
            timeout: .seconds(60), sink: sink)
        #expect(exchange.status == 200)
        #expect(exchange.connectedAddresses == [.v4(0x7F00_0001)])
        #expect(sink.count == FakeFetchTransport.png.count)
        let request = server.requests.first ?? ""
        #expect(request.contains("User-Agent: Squurl\r\n"))
        #expect(!request.lowercased().contains("cookie"))
        #expect(!request.lowercased().contains("authorization"))
        // So a guarded download of the same address would be discarded.
        #expect(exchange.connectedAddresses.allSatisfy(AddressPolicy.refuses))
    }

    @Test func redirectsComeBackUnfollowed() async throws {
        let server = try await LoopbackServer(
            response: Data(
                "HTTP/1.1 302 Found\r\nLocation: http://10.0.0.1/x\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                    .utf8))
        let dir = try TempDir()
        let (_, handle) = try MediaFetcher.createPrivateFile(in: dir.url)
        let exchange = try await URLSessionTransport().exchange(
            URL(string: "http://127.0.0.1:\(server.port)/")!, guarded: false,
            timeout: .seconds(60), sink: BodySink(handle: handle, limit: 1000))
        #expect(exchange.status == 302)
        #expect(exchange.location == "http://10.0.0.1/x")
        #expect(server.requests.count == 1)
    }

    @Test func aBodyPastTheLimitIsCutOffWhateverItsDeclaredLength() async throws {
        var body = Data("HTTP/1.1 200 OK\r\nContent-Length: 10\r\nConnection: close\r\n\r\n".utf8)
        body.append(Data(repeating: 0x41, count: 10))
        let server = try await LoopbackServer(response: body)
        let dir = try TempDir()
        let (_, handle) = try MediaFetcher.createPrivateFile(in: dir.url)
        await #expect(throws: FetchFailure.tooLarge) {
            _ = try await URLSessionTransport().exchange(
                URL(string: "http://127.0.0.1:\(server.port)/")!, guarded: false,
                timeout: .seconds(60), sink: BodySink(handle: handle, limit: 5))
        }
    }
}

/// A one-response HTTP server on 127.0.0.1 for the transport tests (loopback only).
final class LoopbackServer: Sendable {
    static let png: Data = {
        var d = Data(
            "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nSet-Cookie: a=b\r\nContent-Length: \(FakeFetchTransport.png.count)\r\nConnection: close\r\n\r\n"
                .utf8)
        d.append(FakeFetchTransport.png)
        return d
    }()

    let listener: NWListener
    let port: UInt16
    final class Received: Sendable { let list = Mutex<[String]>([]) }
    private let received = Received()
    var requests: [String] { received.list.withLock { $0 } }

    init(response: Data) async throws {
        let parameters = NWParameters.tcp
        parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
        listener = try NWListener(using: parameters)
        let received = self.received
        listener.newConnectionHandler = { connection in
            connection.start(queue: .global())
            connection.receive(minimumIncompleteLength: 1, maximumLength: 65536) { data, _, _, _ in
                received.list.withLock {
                    $0.append(String(decoding: data ?? Data(), as: UTF8.self))
                }
                connection.send(
                    content: response,
                    completion: .contentProcessed { _ in connection.cancel() })
            }
        }
        let ready = AsyncStream<UInt16?>.makeStream()
        let listener = self.listener
        listener.stateUpdateHandler = { state in
            switch state {
            case .ready: ready.continuation.yield(listener.port?.rawValue)
            case .failed, .cancelled: ready.continuation.yield(nil)
            default: break
            }
        }
        listener.start(queue: .global())
        var port: UInt16?
        for await value in ready.stream {
            port = value
            break
        }
        guard let port else { throw CocoaError(.fileReadUnknown) }
        self.port = port
    }

    deinit { listener.cancel() }
}

@Suite struct ItemsAddFetchTests {
    func fetchFolder(_ h: Harness) -> [String] {
        (try? FileManager.default.contentsOfDirectory(atPath: h.core.fetchDirectory.path)) ?? []
    }

    @Test func aDownloadIsStoredAsItsBytesAndLeavesNoTemporaryFile() async throws {
        let h = try Harness()
        let ext = try await h.session(.extension, scopes: [.read, .add])
        let added = try await ext.send(
            "items.add",
            [
                "inputs": [
                    [
                        "kind": "url", "url": "https://media.squurl.test/image.png",
                        "expect": "media",
                    ],
                    [
                        "kind": "url", "url": "https://media.squurl.test/page.html",
                        "expect": "media",
                    ],
                ]
            ])
        let outcomes = added.result["outcomes"] as? [[String: Any]] ?? []
        #expect(outcomes.first?["status"] as? String == "added")
        let failed = outcomes.last?["error"] as? [String: Any]
        #expect(failed?["code"] as? String == "FETCH_FAILED")
        let id = try #require(outcomes.first?["id"] as? String)
        let app = try await h.session()
        let got = try await app.send("items.get", ["ids": [id]])
        let item = (got.result["items"] as? [[String: Any]])?.first ?? [:]
        #expect(item["mime"] as? String == "image/png")
        #expect(item["kind"] as? String == "image")
        #expect(item["sourceUrl"] as? String == "https://media.squurl.test/image.png")
        #expect(fetchFolder(h).isEmpty)
        // Ingest runs on it like any added file.
        try await h.core.start()
        #expect(await h.core.waitUntilIngestIdle(timeout: .seconds(600)))
        let media = try await app.send("items.media", ["ids": [id], "variant": "thumbnail"])
        #expect((media.result["media"] as? [[String: Any]])?.count == 1)
        await h.core.stop()
    }

    @Test func aDownloadNeverHoldsUpAnotherSession() async throws {
        let open = Mutex(false)
        let stalled = ScriptedTransport { _, sink in
            while !open.withLock({ $0 }) { try await Task.sleep(for: .milliseconds(1)) }
            sink.append(FakeFetchTransport.png)
            return FetchExchange(status: 200, connectedAddresses: [publicAddress])
        }
        let h = try Harness(fetcher: MediaFetcher(transport: stalled))
        let ext = try await h.session(.extension, scopes: [.read, .add])
        let app = try await h.session()
        let download = Task {
            let reply = try await ext.send(
                "items.add",
                ["inputs": [["kind": "url", "url": "https://cdn.example/a", "expect": "media"]]])
            return (reply.result["outcomes"] as? [[String: Any]])?.first?["status"] as? String
        }
        while stalled.urls.isEmpty { try await Task.sleep(for: .milliseconds(1)) }
        // While the download waits, other sessions' reads and writes go through.
        #expect(try await app.notes(["meanwhile"]).count == 1)
        #expect(try await app.send("library.info").ok)
        open.withLock { $0 = true }
        #expect(try await download.value == "added")
        #expect(fetchFolder(h).isEmpty)
    }

    @Test func syncUpsertNeverFetches() async throws {
        let transport = serving(FakeFetchTransport.png)
        let h = try Harness(fetcher: MediaFetcher(transport: transport))
        let app = try await h.session()
        let input: [String: Any] = [
            "kind": "url", "url": "https://cdn.example/a.png", "expect": "media",
        ]
        let reply = try await app.send(
            "sync.upsert",
            ["system": "bookmarks", "records": [["externalId": "1", "input": input]]])
        let outcome = (reply.result["outcomes"] as? [[String: Any]])?.first
        #expect((outcome?["error"] as? [String: Any])?["code"] as? String == "INVALID")
        #expect(transport.urls.isEmpty)
    }

    @Test func aLeftoverDownloadIsRemovedWhenTheCoreStarts() async throws {
        let h = try Harness()
        let (stale, handle) = try MediaFetcher.createPrivateFile(in: h.core.fetchDirectory)
        try handle.close()
        try await h.core.start()
        #expect(!FileManager.default.fileExists(atPath: stale.path))
        await h.core.stop()
    }
}
