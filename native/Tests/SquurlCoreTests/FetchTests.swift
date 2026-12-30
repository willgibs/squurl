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

    func exchange(
        _ url: URL, for purpose: FetchPurpose, guarded: Bool, timeout: Duration, sink: BodySink
    ) async throws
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
        "", "1:2:3", "[::1", "localhost..", "127.0.0.1.", "127.0.0.1..", "::ffff:0:7f00:1",
        "::ffff:0:a00:1", "::8.8.8.8", "::808:808", "64:ff9b:1::808:808", "100::1",
        "[fe80::1%25en0]", "0x0a.0x0.0x0.0x01", "012.0.0.1", "167772161",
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

@Suite(.timeLimit(.minutes(5))) struct MediaFetcherTests {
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
        // One that begins as a picture is taken where there was no time to look further.
        let limits = FetchLimits(probeTimeout: .seconds(300))
        #expect(
            await fetch(serving(body), "https://cdn.example/x.png", limits: limits, in: dir)
                == .failure(.notMedia))
        #expect(leftovers(dir).isEmpty)
    }

    @Test func aRefusedConnectedAddressDiscardsTheResponse() async throws {
        let dir = try TempDir()
        let rebinding = serving(FakeFetchTransport.png, from: .v4(0x0A00_0001))
        #expect(
            await fetch(rebinding, "https://cdn.example/a.png", in: dir)
                == .failure(.privateAddress))
        #expect(leftovers(dir).isEmpty)
        // The app is not guarded.
        #expect(
            (try? await fetch(rebinding, "https://cdn.example/a.png", guarded: false, in: dir).get())
                != nil)
    }

    /// What stands in this network is not told: an agent hears the same of a name that leads there as
    /// of an address that is written out.
    @Test func aPrivateAnswerLooksLikeAnyRefusedAddress() {
        #expect(FetchFailure.privateAddress.apiError == FetchFailure.blockedAddress.apiError)
        #expect(
            FetchFailure.afterUpgrade(.privateAddress).apiError
                == FetchFailure.afterUpgrade(.blockedAddress).apiError)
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
            // An http address is fetched over https, so its failure is final.
            let refused: FetchFailure =
                url.hasPrefix("http:") ? .afterUpgrade(.blockedAddress) : .blockedAddress
            #expect(await fetch(transport, url, in: dir) == .failure(refused), "\(url)")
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
                == .failure(.privateAddress))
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
            while !open.withLock({ $0 }) { try await Task.sleep(for: .milliseconds(10)) }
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
            try await Task.sleep(for: .milliseconds(10))
        }
        #expect(transport.urls.count == 2)
        open.withLock { $0 = true }
        #expect(await all.value == 5)
        #expect(most.withLock { $0 } == 2)
        #expect(await fetcher.slots.load == (0, 0))
    }
}

@Suite(.timeLimit(.minutes(5))) struct FetchPolicyTests {
    @Test func plainHTTPIsFetchedOverHTTPSAndItsFailuresAreFinal() async throws {
        let dir = try TempDir()
        let png = serving(FakeFetchTransport.png)
        let media = try await fetch(png, "http://cdn.example:80/a.png?x=1", in: dir).get()
        #expect(media.finalURL.absoluteString == "https://cdn.example/a.png?x=1")
        #expect(png.urls == ["https://cdn.example/a.png?x=1"])
        // Another port cannot be upgraded: refused, and nothing is asked for.
        let never = serving(FakeFetchTransport.png)
        #expect(
            await fetch(never, "http://cdn.example:8080/a.png", in: dir)
                == .failure(.afterUpgrade(.blockedAddress)))
        #expect(never.urls.isEmpty)
        // A failure that would be retryable over https is final once upgraded.
        let down = ScriptedTransport { _, _ in throw FetchFailure.unreachable }
        let failure = await fetch(down, "http://cdn.example/a.png", in: dir)
        #expect(failure == .failure(.afterUpgrade(.unreachable)))
        if case .failure(let f) = failure {
            #expect(f.apiError.code == .fetchFailed)
            #expect(f.apiError.retryable == nil)
            #expect(f.apiError.details?["reason"] == .string("unreachable"))
        }
        #expect(
            FetchFailure.afterUpgrade(.httpStatus(503)).apiError.details?["status"] == .number(503))
        #expect(FetchFailure.httpStatus(503).apiError.retryable == true)
    }

    @Test func aRedirectToHTTPIsRefused() async throws {
        let dir = try TempDir()
        #expect(
            await fetch(FakeFetchTransport(), "https://media.squurl.test/redirect-to-http", in: dir)
                == .failure(.blockedAddress))
        #expect(
            await fetch(FakeFetchTransport(), "https://media.squurl.test/empty", in: dir)
                == .failure(.notMedia))
    }

    @Test func aFailureToWriteIsAStorageFailureNotAFetchFailure() async throws {
        let dir = try TempDir()
        let full = ScriptedTransport { _, _ in throw FetchFailure.storage }
        #expect(await fetch(full, "https://cdn.example/a.png", in: dir) == .failure(.storage))
        // The download folder must be a real folder of ours: a link there is refused.
        let target = try TempDir()
        let tmp = dir.url.appending(path: "linked")
        try FileManager.default.createSymbolicLink(at: tmp, withDestinationURL: target.url)
        #expect(throws: (any Error).self) { _ = try MediaFetcher.createPrivateFile(in: tmp) }
        // Its library was moved: nothing is made where it was.
        let gone = dir.url.appending(path: "Moved.squurllibrary")
        #expect(throws: (any Error).self) {
            _ = try MediaFetcher.createPrivateFile(in: gone.appending(path: "tmp/fetch"))
        }
        #expect(!FileManager.default.fileExists(atPath: gone.path))
        let result = await MediaFetcher(transport: serving(FakeFetchTransport.png)).fetch(
            "https://cdn.example/a.png", guarded: true, into: tmp)
        #expect(result == .failure(.storage))
        #expect(try FileManager.default.contentsOfDirectory(atPath: target.url.path).isEmpty)
        // A folder left open to others is closed again before use.
        let open = dir.url.appending(path: "open")
        try FileManager.default.createDirectory(
            at: open, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o777])
        _ = try MediaFetcher.createPrivateFile(in: open)
        let mode = try FileManager.default.attributesOfItem(atPath: open.path)[.posixPermissions]
        #expect((mode as? NSNumber)?.intValue == 0o700)
    }

    @Test func oneSessionNeverHoldsEverySlot() async throws {
        let dir = try TempDir()
        let open = Mutex(false)
        let transport = ScriptedTransport { _, sink in
            while !open.withLock({ $0 }) { try await Task.sleep(for: .milliseconds(10)) }
            sink.append(FakeFetchTransport.png)
            return FetchExchange(status: 200, connectedAddresses: [publicAddress])
        }
        let fetcher = MediaFetcher(transport: transport, concurrency: 4, perSession: 2)
        let into = dir.url.appending(path: "tmp")
        let greedy = UUID()
        let other = UUID()
        let all = Task {
            await withTaskGroup(of: Bool.self) { group in
                for session in Array(repeating: greedy, count: 6) + [other] {
                    group.addTask {
                        (try? await fetcher.fetch(
                            "https://cdn.example/a.png", guarded: true, into: into,
                            session: session
                        ).get()) != nil
                    }
                }
                var ok = 0
                for await success in group where success { ok += 1 }
                return ok
            }
        }
        // The greedy session runs two and waits behind its own; the other runs at once.
        while true {
            let greedyLoad = await fetcher.slots(for: greedy).load
            if transport.urls.count >= 3, greedyLoad == (2, 4) { break }
            try await Task.sleep(for: .milliseconds(10))
        }
        #expect(await fetcher.slots.load == (3, 0))
        #expect(await fetcher.slots(for: other).load == (1, 0))
        open.withLock { $0 = true }
        #expect(await all.value == 7)
    }
}

/// A byte source that hands out fixed chunks, for the HTTP reader.
final class Chunks: ByteSource, @unchecked Sendable {
    private var chunks: [Data]
    init(_ chunks: [Data]) { self.chunks = chunks }
    convenience init(_ text: String, every size: Int = .max) {
        let bytes = Data(text.utf8)
        self.init(
            stride(from: 0, to: bytes.count, by: min(size, max(bytes.count, 1))).map {
                Data(bytes[$0..<min($0 + size, bytes.count)])
            })
    }
    func next() async throws -> Data? { chunks.isEmpty ? nil : chunks.removeFirst() }
}

/// Reads a whole response from `text` into a sink of `limit` bytes.
func readResponse(_ text: String, every size: Int = .max, limit: Int = 1000) async throws -> (
    HTTPHead, Data
) {
    let dir = try TempDir()
    let (file, handle) = try MediaFetcher.createPrivateFile(in: dir.url)
    let sink = BodySink(handle: handle, limit: limit)
    var reader = HTTPResponseReader(source: Chunks(text, every: size))
    let head = try await reader.readHead()
    try await reader.readBody(head.framing, into: sink)
    sink.close()
    return (head, try Data(contentsOf: file))
}

@Suite struct HTTPResponseReaderTests {
    @Test(arguments: [1, 3, 1000])
    func framings(_ every: Int) async throws {
        let length = try await readResponse(
            "HTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\nhelloEXTRA", every: every)
        #expect(length.0.status == 200)
        #expect(String(decoding: length.1, as: UTF8.self) == "hello")
        let chunked = try await readResponse(
            "HTTP/1.1 200 OK\r\nTransfer-Encoding: gzip, chunked\r\nContent-Length: 99\r\n\r\n"
                + "5;ext=1\r\nhello\r\nA\r\n0123456789\r\n0\r\nX-Trailer: 1\r\n\r\n",
            every: every)
        #expect(String(decoding: chunked.1, as: UTF8.self) == "hello0123456789")
        let untilClose = try await readResponse(
            "HTTP/1.0 200 OK\r\nServer: x\r\n\r\nall of it", every: every)
        #expect(String(decoding: untilClose.1, as: UTF8.self) == "all of it")
        // Interim responses are skipped.
        let interim = try await readResponse(
            "HTTP/1.1 100 Continue\r\n\r\nHTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok",
            every: every)
        #expect(interim.0.status == 200 && interim.1 == Data("ok".utf8))
    }

    /// More than is gathered before a write, and in the pieces that a hostile server would send.
    @Test func aBodyInManySmallPiecesIsWhole() async throws {
        let body = String((0..<100_000).map { Character(Unicode.Scalar(UInt8(97 + $0 % 26))) })
        let pieces = body.map { "1\r\n\($0)\r\n" }.joined()
        let head = "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n"
        let whole = try await readResponse(
            head + pieces + "0\r\n\r\n", every: 4096, limit: body.utf8.count)
        #expect(whole.1 == Data(body.utf8))
        await #expect(throws: FetchFailure.tooLarge) {
            try await readResponse(
                head + pieces + "0\r\n\r\n", every: 4096, limit: body.utf8.count - 1)
        }
        let length = "HTTP/1.1 200 OK\r\nContent-Length: \(body.utf8.count)\r\n\r\n"
        let dripped = try await readResponse(length + body, every: 7, limit: body.utf8.count)
        #expect(dripped.1 == Data(body.utf8))
    }

    /// Of a page only the head is wanted: nothing is waited for once that is here, and what comes
    /// after it can be broken.
    @Test func aPageEndsWithItsHead() async throws {
        let page = "<html><head><title>Teal chairs</title></head><body>"
        let head = "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n"
        let piece = String(page.utf8.count, radix: 16) + "\r\n\(page)\r\n"
        for rest in ["", "not a size\r\n", "ffffff\r\nmore of it"] {
            for every in [1, 40, 4096] {
                let sink = BodySink(page: 4096, orPicture: 4096)
                var reader = HTTPResponseReader(source: Chunks(head + piece + rest, every: every))
                let framing = try await reader.readHead().framing
                try await reader.readBody(framing, into: sink)
                #expect(sink.hasEnough, "\(rest) \(every)")
            }
        }
    }

    @Test func theHeadIsReadAsHeaders() throws {
        let head = try HTTPResponseReader<Chunks>.parse(
            Data(
                "HTTP/1.1 302 Found\r\nLOCATION: /next\r\nLocation: /other\r\nContent-Length: 0, 0"
                    .utf8))
        #expect(head == HTTPHead(status: 302, location: "/next", framing: .length(0)))
    }

    @Test(arguments: [
        "HTTP/2 200 OK", "HTTP/1.1 2000 OK", "HTTP/1.1 ２00 OK", "ICY 200 OK",
        "HTTP/1.1 200 OK\r\nBad Header: x",
        "HTTP/1.1 200 OK\r\nX: a\r\n folded", "HTTP/1.1 200 OK\r\nNoColon",
        "HTTP/1.1 200 OK\r\nContent-Length: 5\r\nContent-Length: 6",
        "HTTP/1.1 200 OK\r\nContent-Length: -1", "HTTP/1.1 200 OK\r\nContent-Length: 0x10",
        "HTTP/1.1 200 OK\r\nX: a\u{0}b", "HTTP/1.1 200 OK\r\nX: a\rb", "HTTP/1.1 200 OK\nX: a",
    ])
    func malformedHeadsAreRefused(_ head: String) {
        #expect(throws: FetchFailure.unreachable) {
            _ = try HTTPResponseReader<Chunks>.parse(Data(head.utf8))
        }
    }

    @Test func aSwitchOrAHeadWithoutEndFails() async {
        await #expect(throws: FetchFailure.unreachable) {
            _ = try await readResponse("HTTP/1.1 101 Switching Protocols\r\n\r\n")
        }
        await #expect(throws: FetchFailure.unreachable) {
            _ = try await readResponse(
                "HTTP/1.1 200 OK\r\nX: " + String(repeating: "a", count: 70_000))
        }
    }

    @Test func truncatedOrMalformedBodiesFail() async {
        for text in [
            "HTTP/1.1 200 OK\r\nContent-Length: 10\r\n\r\nshort",
            "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nhel",
            "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n-5\r\nhello\r\n0\r\n\r\n",
            "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n+5\r\nhello\r\n0\r\n\r\n",
            "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nhelloXX0\r\n\r\n",
            "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nhello\r\n",
        ] {
            await #expect(throws: FetchFailure.unreachable, "\(text)") {
                _ = try await readResponse(text)
            }
        }
    }

    @Test func theLimitCountsTheBytesStoredWhateverTheFraming() async {
        for text in [
            "HTTP/1.1 200 OK\r\nContent-Length: 11\r\n\r\n0123456789A",
            "HTTP/1.1 200 OK\r\nContent-Length: 99999999999\r\n\r\n",
            "HTTP/1.1 200 OK\r\n\r\n0123456789A",
            "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n6\r\n012345\r\n5\r\n6789A\r\n0\r\n\r\n",
            "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\nFFFFFFFFFFFFFF\r\n",
            // Compressed bytes are never decoded: what is counted is what is written.
            "HTTP/1.1 200 OK\r\nContent-Encoding: gzip\r\nContent-Length: 11\r\n\r\n0123456789A",
        ] {
            await #expect(throws: FetchFailure.tooLarge, "\(text)") {
                _ = try await readResponse(text, every: 3, limit: 10)
            }
        }
    }

    @Test func aFullDiskIsAStorageFailure() async throws {
        let dir = try TempDir()
        let path = dir.url.appending(path: "read-only").path
        FileManager.default.createFile(atPath: path, contents: Data())
        let sink = BodySink(
            handle: try FileHandle(forReadingFrom: URL(fileURLWithPath: path)), limit: 100)
        var reader = HTTPResponseReader(
            source: Chunks("HTTP/1.1 200 OK\r\nContent-Length: 3\r\n\r\nabc"))
        let head = try await reader.readHead()
        await #expect(throws: FetchFailure.storage) {
            try await reader.readBody(head.framing, into: sink)
        }
        #expect(sink.writeFailed && !sink.overflowed)
        #expect(FetchFailure.storage.apiError.code == .internal)
    }
}

/// A resolver for tests: a fixed answer per name, and a count of lookups.
final class FixedResolver: Sendable {
    let answers: [String: [SquurlCore.IPAddress]]
    let lookups = Mutex<[String]>([])
    init(_ answers: [String: [SquurlCore.IPAddress]]) { self.answers = answers }
    var resolve: NetworkTransport.Resolver {
        { name in
            self.lookups.withLock { $0.append(name) }
            return self.answers[name] ?? []
        }
    }
}

let loopback = SquurlCore.IPAddress.v4(0x7F00_0001)

@Suite(.timeLimit(.minutes(5))) struct NetworkTransportTests {
    func sink(_ dir: TempDir, limit: Int = 1000) throws -> BodySink {
        let (_, handle) = try MediaFetcher.createPrivateFile(in: dir.url)
        return BodySink(handle: handle, limit: limit)
    }

    @Test func aNameIsResolvedOnceAndTheCheckedAddressIsWhatItConnectsTo() async throws {
        let server = try await LoopbackServer(response: LoopbackServer.png)
        let dir = try TempDir()
        let names = FixedResolver(["images.example": [loopback]])
        // Loopback stands in for a public address here: the policy refuses nothing.
        let transport = NetworkTransport(resolve: names.resolve, refuses: { _ in false })
        let body = try sink(dir)
        let exchange = try await transport.exchange(
            URL(string: "http://Images.Example:\(server.port)/a%20b.png?x=1#frag")!,
            for: .media, guarded: true, timeout: .seconds(60), sink: body)
        #expect(exchange.status == 200)
        #expect(exchange.connectedAddresses == [loopback])
        #expect(body.count == FakeFetchTransport.png.count)
        #expect(names.lookups.withLock { $0 } == ["images.example"])
        let request = server.requests.first ?? ""
        #expect(request.hasPrefix("GET /a%20b.png?x=1 HTTP/1.1\r\n"))
        #expect(request.contains("\r\nHost: images.example:\(server.port)\r\n"))
        #expect(request.contains("\r\nUser-Agent: Squurl\r\n"))
        #expect(request.contains("\r\nAccept-Encoding: identity\r\n"))
        for header in ["cookie", "authorization", "referer", "proxy-", "frag"] {
            #expect(!request.lowercased().contains(header), "\(header)")
        }
    }

    @Test func aNameWithAnyRefusedAddressIsRefusedBeforeConnecting() async throws {
        let server = try await LoopbackServer(response: LoopbackServer.png)
        let dir = try TempDir()
        let names = FixedResolver([
            "inward.example": [loopback], "mixed.example": [publicAddress, .v4(0x0A00_0001)],
            "nowhere.example": [],
        ])
        let transport = NetworkTransport(resolve: names.resolve)
        for (name, failure) in [
            ("inward.example", FetchFailure.privateAddress),
            ("mixed.example", .privateAddress), ("nowhere.example", .unreachable),
            ("127.0.0.1", .blockedAddress), ("0x7f.1", .blockedAddress),
            ("[::ffff:127.0.0.1]", .blockedAddress),
        ] {
            await #expect(throws: failure, "\(name)") {
                _ = try await transport.exchange(
                    URL(string: "http://\(name):\(server.port)/a.png")!, for: .media, guarded: true,
                    timeout: .seconds(60), sink: try sink(dir))
            }
        }
        #expect(server.connections == 0)
        // Numeric hosts are never looked up.
        #expect(
            names.lookups.withLock { $0 } == ["inward.example", "mixed.example", "nowhere.example"])
    }

    @Test func theConnectedAddressIsCheckedAgainBeforeAnyByteIsSent() async throws {
        let server = try await LoopbackServer(response: LoopbackServer.png)
        let dir = try TempDir()
        let names = FixedResolver(["rebind.example": [loopback]])
        // Allowed when resolved, refused once connected: nothing is sent.
        let checks = Mutex(0)
        let transport = NetworkTransport(
            resolve: names.resolve,
            refuses: { _ in
                checks.withLock { n in
                    n += 1
                    return n > 1
                }
            })
        await #expect(throws: FetchFailure.privateAddress) {
            _ = try await transport.exchange(
                URL(string: "http://rebind.example:\(server.port)/a.png")!, for: .media,
                guarded: true,
                timeout: .seconds(60), sink: try sink(dir))
        }
        #expect(checks.withLock { $0 } == 2)
        #expect(server.requests.allSatisfy { !$0.contains("GET") })
    }

    @Test func namesThatCannotBeSentAreRefused() {
        for url in [
            "https://exa%00mple.com/", "https://exa%20mple.com/", "https://a..b/",
            "https://example.com:0/", "ftp://example.com/",
        ] {
            #expect(throws: FetchFailure.blockedAddress, "\(url)") {
                _ = try Target(URL(string: url)!)
            }
        }
        let idn = try? Target(URL(string: "https://bücher.example./x")!)
        #expect(idn?.host == "xn--bcher-kva.example.")
        #expect(idn?.tlsName == "xn--bcher-kva.example")
        #expect(
            idn.map { String(decoding: $0.request, as: UTF8.self) }?.contains(
                "Host: xn--bcher-kva.example.\r\n") == true)
        #expect((try? Target(URL(string: "https://[2606:4700::1]:8443/")!))?.literal != nil)
    }

    @Test func redirectsAndErrorsComeBackUnreadAndChallengesUnanswered() async throws {
        for (response, status) in [
            (
                "HTTP/1.1 302 Found\r\nLocation: https://10.0.0.1/x\r\nContent-Length: 5\r\n\r\nbody!",
                302
            ),
            (
                "HTTP/1.1 401 Unauthorized\r\nWWW-Authenticate: Basic realm=x\r\nContent-Length: 5\r\n\r\nbody!",
                401
            ),
            ("HTTP/1.1 407 Proxy Authentication Required\r\nContent-Length: 0\r\n\r\n", 407),
        ] {
            let server = try await LoopbackServer(response: Data(response.utf8))
            let dir = try TempDir()
            let body = try sink(dir)
            let exchange = try await NetworkTransport(resolve: { _ in [] }).exchange(
                URL(string: "http://127.0.0.1:\(server.port)/")!, for: .media, guarded: false,
                timeout: .seconds(60), sink: body)
            #expect(exchange.status == status)
            #expect(body.count == 0)
            #expect(server.requests.count == 1)
            #expect(server.requests.allSatisfy { !$0.lowercased().contains("authorization") })
        }
    }

    @Test func aBodyPastTheLimitIsCutOffWhateverItsDeclaredLength() async throws {
        var response = Data("HTTP/1.1 200 OK\r\nContent-Length: 4\r\n\r\n".utf8)
        response.append(Data(repeating: 0x41, count: 10))
        let server = try await LoopbackServer(response: response)
        let dir = try TempDir()
        let body = try sink(dir, limit: 5)
        // Four bytes are read, as declared; the rest is never written.
        _ = try await NetworkTransport(resolve: { _ in [] }).exchange(
            URL(string: "http://127.0.0.1:\(server.port)/")!, for: .media, guarded: false,
            timeout: .seconds(60), sink: body)
        #expect(body.count == 4)
        var past = Data("HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n".utf8)
        past.append(Data(repeating: 0x41, count: 10))
        let endless = try await LoopbackServer(response: past)
        await #expect(throws: FetchFailure.tooLarge) {
            _ = try await NetworkTransport(resolve: { _ in [] }).exchange(
                URL(string: "http://127.0.0.1:\(endless.port)/")!, for: .media, guarded: false,
                timeout: .seconds(60), sink: try sink(dir, limit: 5))
        }
    }

    @Test func anEndpointThatRefusesTheConnectionIsUnreachable() async throws {
        // A port nothing listens on (the listener is gone), on loopback.
        let port = try await LoopbackServer(response: Data()).port
        let dir = try TempDir()
        await #expect(throws: FetchFailure.unreachable) {
            _ = try await NetworkTransport(resolve: { _ in [] }).exchange(
                URL(string: "http://127.0.0.1:\(port)/")!, for: .media, guarded: false,
                timeout: .seconds(60), sink: try sink(dir))
        }
    }

    @Test func cancelEndsATricklingResponse() async throws {
        let server = try await LoopbackServer(
            response: Data("HTTP/1.1 200 OK\r\nContent-Length: 1000\r\n\r\nabc".utf8),
            keepOpen: true)
        let dir = try TempDir()
        let body = try sink(dir)
        let task = Task {
            try await NetworkTransport(resolve: { _ in [] }).exchange(
                URL(string: "http://127.0.0.1:\(server.port)/")!, for: .media, guarded: false,
                timeout: .seconds(60), sink: body)
        }
        while body.count < 3 { try await Task.sleep(for: .milliseconds(10)) }
        task.cancel()
        await #expect(throws: CancellationError.self) { _ = try await task.value }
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
    final class Received: Sendable {
        let list = Mutex<[String]>([])
        let connections = Mutex(0)
    }
    private let received = Received()
    var requests: [String] { received.list.withLock { $0 } }
    var connections: Int { received.connections.withLock { $0 } }

    /// `keepOpen`: send the response and leave the connection open (a body that never ends).
    /// `tls`: speak TLS with that identity. `proxy`: answer a CONNECT first, as a proxy would.
    /// `answers`: what to say to a request, in place of the one response.
    init(
        response: Data = Data(), keepOpen: Bool = false, tls: sec_identity_t? = nil,
        proxy: Bool = false, answers: (@Sendable (String) -> Data)? = nil
    ) async throws {
        let parameters: NWParameters
        if let tls {
            let options = NWProtocolTLS.Options()
            sec_protocol_options_set_local_identity(options.securityProtocolOptions, tls)
            parameters = NWParameters(tls: options, tcp: NWProtocolTCP.Options())
        } else {
            parameters = NWParameters.tcp
        }
        parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
        listener = try NWListener(using: parameters)
        let received = self.received
        @Sendable func answer(_ connection: NWConnection, tunnelled: Bool) {
            connection.receive(minimumIncompleteLength: 1, maximumLength: 65536) { data, _, _, _ in
                let request = String(decoding: data ?? Data(), as: UTF8.self)
                received.list.withLock { $0.append(request) }
                if !tunnelled {
                    let ok = Data("HTTP/1.1 200 Connection established\r\n\r\n".utf8)
                    connection.send(
                        content: ok,
                        completion: .contentProcessed { _ in answer(connection, tunnelled: true) })
                    return
                }
                connection.send(
                    content: answers?(request) ?? response,
                    completion: .contentProcessed { _ in
                        if !keepOpen { connection.cancel() }
                    })
            }
        }
        listener.newConnectionHandler = { connection in
            received.connections.withLock { $0 += 1 }
            connection.start(queue: .global())
            answer(connection, tunnelled: !proxy)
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

@Suite(.timeLimit(.minutes(5))) struct ItemsAddFetchTests {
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
            while !open.withLock({ $0 }) { try await Task.sleep(for: .milliseconds(10)) }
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
        while stalled.urls.isEmpty { try await Task.sleep(for: .milliseconds(10)) }
        // While the download waits, other sessions' reads and writes go through.
        #expect(try await app.notes(["meanwhile"]).count == 1)
        #expect(try await app.send("library.info").ok)
        open.withLock { $0 = true }
        #expect(try await download.value == "added")
        #expect(fetchFolder(h).isEmpty)
    }

    @Test func closingASessionOrStoppingTheCoreCancelsItsDownloads() async throws {
        let stalled = ScriptedTransport { _, _ in
            try await Task.sleep(for: .seconds(3600))
            throw FetchFailure.unreachable
        }
        let h = try Harness(fetcher: MediaFetcher(transport: stalled))
        let ext = try await h.session(.extension, scopes: [.read, .add])
        /// The outcome statuses of an items.add with `count` media inputs.
        @Sendable func add(_ session: Session, _ count: Int) async throws -> [String] {
            let input: [String: Any] = [
                "kind": "url", "url": "https://cdn.example/a", "expect": "media",
            ]
            let reply = try await session.send(
                "items.add", ["inputs": Array(repeating: input, count: count)])
            return (reply.result["outcomes"] as? [[String: Any]] ?? []).compactMap {
                $0["status"] as? String
            }
        }
        let download = Task { try await add(ext, 2) }
        while stalled.urls.count < 2 { try await Task.sleep(for: .milliseconds(10)) }
        ext.close()
        #expect(try await download.value == ["failed", "failed"])
        #expect(fetchFolder(h).isEmpty)
        #expect(h.core.downloadsRunning == 0)
        // A closed session starts no more downloads.
        #expect(try await add(ext, 1) == ["failed"])
        #expect(stalled.urls.count == 2)

        let agent = try await h.session(.agent, scopes: [.read, .add])
        let pending = Task { try await add(agent, 1) }
        while stalled.urls.count < 3 { try await Task.sleep(for: .milliseconds(10)) }
        await h.core.stop()
        #expect(try await pending.value == ["failed"])
        #expect(fetchFolder(h).isEmpty)
    }

    /// Asking whether a download may begin and beginning it are one step: its session closed at the
    /// last moment before, or the core stopped, it is never begun, not begun and cancelled.
    @Test func noDownloadBeginsBeforeItHasAsked() async throws {
        let quiet = ScriptedTransport { _, _ in throw FetchFailure.unreachable }
        let h = try Harness(fetcher: MediaFetcher(transport: quiet))
        let steps = Mutex<[String]>([])
        let atAsking = Mutex<(@Sendable () -> Void)?>(nil)
        let core = h.core
        core.atDownload.withLock {
            $0 = { [unowned core] step in
                steps.withLock { $0.append("\(step)\(core.downloadsHeld ? ", held" : "")") }
                if step == .asks { atAsking.withLock { $0 }?() }
            }
        }
        let inputs = try APICoders.decoder().decode(
            [API.AddInput].self,
            from: Data(#"[{"kind":"url","url":"https://cdn.example/a","expect":"media"}]"#.utf8))
        func ask(_ session: UUID) async -> Bool {
            steps.withLock { $0 = [] }
            let answers = await core.download(inputs, guarded: true, session: session)
            guard case .failure? = answers[0] else { return false }
            return answers.count == 1
        }

        let open = UUID()
        #expect(await ask(open))
        #expect(steps.withLock { $0 } == ["asks", "begun, held"])
        #expect(quiet.urls.count == 1)

        // Closed after the request has come, just before it asks.
        atAsking.withLock { $0 = { [unowned core] in core.closeDownloads(session: open) } }
        #expect(await ask(open))
        #expect(steps.withLock { $0 } == ["asks"])
        atAsking.withLock { $0 = nil }

        await core.stop()
        #expect(await ask(UUID()))
        #expect(steps.withLock { $0 } == ["asks"])
        #expect(quiet.urls.count == 1 && core.downloadsRunning == 0)
    }

    @Test func aWriteFailureIsAnInternalOutcome() async throws {
        let full = ScriptedTransport { _, _ in throw FetchFailure.storage }
        let h = try Harness(fetcher: MediaFetcher(transport: full))
        let app = try await h.session()
        let reply = try await app.send(
            "items.add",
            ["inputs": [["kind": "url", "url": "https://cdn.example/a", "expect": "media"]]])
        let error =
            (reply.result["outcomes"] as? [[String: Any]])?.first?["error"] as? [String: Any]
        #expect(error?["code"] as? String == "INTERNAL")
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
