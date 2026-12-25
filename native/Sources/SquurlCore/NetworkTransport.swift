import Darwin
import Foundation
import Network
import Security
import Synchronization

/// The real transport: one HTTP/1.1 GET over Network.framework, to an address it chose itself.
///
/// A guarded exchange resolves the name once and refuses it if any address it resolves to is
/// refused. It then connects only to those checked addresses, keeping the name for TLS (server
/// name and certificate check) and for the Host header. Nothing resolves the name a second
/// time, so a name that changes its answer (DNS rebinding) cannot steer the request elsewhere,
/// and the connection's remote address is checked once more before any byte is sent.
///
/// Every request is the same: GET, Host, a generic User-Agent, an Accept for its purpose,
/// `Accept-Encoding: identity` (so the bytes counted are the bytes stored) and `Connection: close`. No cookies,
/// credentials, cache, Referer, client certificate or proxy, and nothing answers a challenge
/// (a 401 is just a status). Only a 2xx body is read, and only as far as the sink wants it; a
/// redirect's or an error's never is.
/// App Transport Security does not apply to Network.framework, so the fetcher never asks for
/// plain http (it upgrades to https); the http path exists for loopback tests.
public final class NetworkTransport: FetchTransport {
    /// The User-Agent: names the product, never a person, machine or version.
    public static let userAgent = "Squurl"
    /// The longest response head (status line and headers) read.
    static let maxHeadBytes = 64 * 1024
    /// At most this many of a name's addresses are tried, in the resolver's order.
    static let maxAddresses = 4

    public typealias Resolver = @Sendable (String) async throws -> [IPAddress]
    let resolve: Resolver
    let refuses: @Sendable (IPAddress) -> Bool
    let connectTimeout: Int
    /// Tests only: DER certificates trusted instead of the system's roots.
    let anchors: [Data]
    /// Tests only: a last change to each connection's parameters.
    let adjust: (@Sendable (NWParameters) -> Void)?

    public convenience init() {
        self.init(resolve: NetworkTransport.systemResolve)
    }

    /// `resolve` and `refuses` are replaceable so tests can point a name at a loopback server;
    /// `anchors` and `adjust` let tests stand up a TLS server or a proxy there.
    init(
        resolve: @escaping Resolver,
        refuses: @escaping @Sendable (IPAddress) -> Bool = AddressPolicy.refuses,
        connectTimeout: Int = 15,
        anchors: [Data] = [],
        adjust: (@Sendable (NWParameters) -> Void)? = nil
    ) {
        self.resolve = resolve
        self.refuses = refuses
        self.connectTimeout = connectTimeout
        self.anchors = anchors
        self.adjust = adjust
    }

    public func exchange(
        _ url: URL, for purpose: FetchPurpose, guarded: Bool, timeout: Duration, sink: BodySink
    ) async throws -> FetchExchange {
        let target = try Target(url, for: purpose)
        let hosts: [NWEndpoint.Host]
        if guarded {
            let addresses: [IPAddress]
            if let literal = target.literal {
                addresses = [literal]
            } else {
                addresses = try await resolve(target.host)
            }
            try Task.checkCancellation()
            guard !addresses.isEmpty else { throw FetchFailure.unreachable }
            if addresses.contains(where: refuses) {
                throw target.literal == nil
                    ? FetchFailure.privateAddress : FetchFailure.blockedAddress
            }
            var seen = Set<IPAddress>()
            hosts = addresses.filter { seen.insert($0).inserted }.prefix(Self.maxAddresses)
                .map(Self.endpointHost)
        } else {
            // The app may reach any address; the system resolves the name.
            hosts = [target.literal.map(Self.endpointHost) ?? NWEndpoint.Host(target.host)]
        }
        var failure: any Error = FetchFailure.unreachable
        for host in hosts {
            try Task.checkCancellation()
            let wire = Wire(
                NWConnection(host: host, port: target.port, using: parameters(for: target)))
            defer { wire.close() }
            do { try await wire.open() } catch {
                // Not connected, so nothing was sent: the next address may answer.
                if error is CancellationError { throw error }
                failure = error
                continue
            }
            let connected = wire.remoteAddress
            if guarded {
                guard let connected, !refuses(connected) else {
                    throw FetchFailure.privateAddress
                }
                // `preferNoProxies` still falls back to a system proxy when a direct connection
                // fails (a network that requires one). Through a proxy the address reached is
                // the proxy's to choose, so such a connection is never used.
                if try await wire.usedProxy() { throw FetchFailure.unreachable }
            }
            try await wire.send(target.request)
            var reader = HTTPResponseReader(source: wire)
            let head = try await reader.readHead()
            if (200...299).contains(head.status), head.status != 204 {
                try await reader.readBody(head.framing, into: sink)
            }
            return FetchExchange(
                status: head.status, location: head.location,
                connectedAddresses: connected.map { [$0] } ?? [], contentType: head.contentType,
                isEncoded: head.isEncoded)
        }
        throw failure
    }

    func parameters(for target: Target) -> NWParameters {
        let tcp = NWProtocolTCP.Options()
        tcp.connectionTimeout = connectTimeout
        tcp.noDelay = true
        let parameters: NWParameters
        if target.tls {
            let tls = NWProtocolTLS.Options()
            let options = tls.securityProtocolOptions
            sec_protocol_options_set_min_tls_protocol_version(options, .TLSv12)
            sec_protocol_options_add_tls_application_protocol(options, "http/1.1")
            let name = target.tlsName
            if target.literal == nil {
                sec_protocol_options_set_tls_server_name(options, name)
            }
            let anchors = anchors
            // The certificate must be valid for the name in the address, not for whatever
            // address was connected to.
            sec_protocol_options_set_verify_block(
                options,
                { _, trust, complete in
                    let ref = sec_trust_copy_ref(trust).takeRetainedValue()
                    // Without this policy the trust would be judged without the name: refuse.
                    guard
                        SecTrustSetPolicies(ref, SecPolicyCreateSSL(true, name as CFString))
                            == errSecSuccess
                    else { return complete(false) }
                    if !anchors.isEmpty {
                        let certificates = anchors.compactMap {
                            SecCertificateCreateWithData(nil, $0 as CFData)
                        }
                        SecTrustSetAnchorCertificates(ref, certificates as CFArray)
                        SecTrustSetAnchorCertificatesOnly(ref, true)
                    }
                    complete(SecTrustEvaluateWithError(ref, nil))
                }, DispatchQueue.global(qos: .userInitiated))
            parameters = NWParameters(tls: tls, tcp: tcp)
        } else {
            parameters = NWParameters(tls: nil, tcp: tcp)
        }
        // A proxy would hide the address really connected to.
        parameters.preferNoProxies = true
        parameters.includePeerToPeer = false
        adjust?(parameters)
        return parameters
    }

    static func endpointHost(_ address: IPAddress) -> NWEndpoint.Host {
        switch address {
        case .v4(let n):
            NWEndpoint.Host.ipv4(IPv4Address(withUnsafeBytes(of: n.bigEndian) { Data($0) })!)
        case .v6(let bytes):
            NWEndpoint.Host.ipv6(IPv6Address(Data(bytes))!)
        }
    }

    static func address(_ endpoint: NWEndpoint?) -> IPAddress? {
        guard case .hostPort(let host, _)? = endpoint else { return nil }
        switch host {
        case .ipv4(let a):
            let b = Array(a.rawValue)
            guard b.count == 4 else { return nil }
            return .v4(UInt32(b[0]) << 24 | UInt32(b[1]) << 16 | UInt32(b[2]) << 8 | UInt32(b[3]))
        case .ipv6(let a):
            return .v6(Array(a.rawValue))
        default:
            return nil
        }
    }

    /// Every address a name resolves to. getaddrinfo cannot be interrupted, so it runs on its
    /// own thread and is abandoned on cancel.
    public static func systemResolve(_ host: String) async throws -> [IPAddress] {
        let slot = Slot<[IPAddress]>()
        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { continuation in
                slot.store(continuation)
                if Task.isCancelled { slot.finish(.failure(CancellationError())) }
                DispatchQueue.global(qos: .userInitiated).async {
                    slot.finish(.success(lookup(host)))
                }
            }
        } onCancel: {
            slot.finish(.failure(CancellationError()))
        }
    }

    private static func lookup(_ host: String) -> [IPAddress] {
        var hints = addrinfo()
        hints.ai_family = AF_UNSPEC
        hints.ai_socktype = SOCK_STREAM
        var list: UnsafeMutablePointer<addrinfo>?
        guard getaddrinfo(host, nil, &hints, &list) == 0, let first = list else { return [] }
        defer { freeaddrinfo(first) }
        var out: [IPAddress] = []
        for entry in sequence(first: first, next: { $0.pointee.ai_next }) {
            guard let sa = entry.pointee.ai_addr else { continue }
            switch Int32(sa.pointee.sa_family) {
            case AF_INET:
                sa.withMemoryRebound(to: sockaddr_in.self, capacity: 1) {
                    out.append(.v4(UInt32(bigEndian: $0.pointee.sin_addr.s_addr)))
                }
            case AF_INET6:
                sa.withMemoryRebound(to: sockaddr_in6.self, capacity: 1) {
                    out.append(.v6(withUnsafeBytes(of: $0.pointee.sin6_addr) { Array($0) }))
                }
            default: continue
            }
        }
        return out
    }
}

/// What one request goes to and what it sends, from an address already checked by the fetcher.
struct Target: Sendable {
    /// A DNS name in ASCII (IDNA already applied by URL), or the text of a numeric address.
    let host: String
    let literal: IPAddress?
    let tls: Bool
    let port: NWEndpoint.Port
    /// The name a certificate must be valid for (no trailing dot).
    let tlsName: String
    let request: Data

    init(_ url: URL, for purpose: FetchPurpose = .media) throws {
        guard let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https",
            var host = url.host(percentEncoded: false)?.lowercased(), !host.isEmpty
        else { throw FetchFailure.blockedAddress }
        if host.hasPrefix("["), host.hasSuffix("]") { host = String(host.dropFirst().dropLast()) }
        tls = scheme == "https"
        let defaultPort = tls ? 443 : 80
        let number = url.port ?? defaultPort
        guard (1...65535).contains(number), let port = NWEndpoint.Port(rawValue: UInt16(number))
        else { throw FetchFailure.blockedAddress }
        self.port = port
        literal = AddressPolicy.hostAddress(host)
        var hostHeader: String
        if case .v6? = literal {
            // Keep a zone percent-encoded, as it is written in a URL.
            hostHeader = "[\(url.host(percentEncoded: true) ?? host)]"
        } else if literal != nil {
            hostHeader = literal!.description
            host = hostHeader
        } else {
            // A name that cannot be a Host header or a TLS server name is not sent anywhere.
            let allowed = Set("abcdefghijklmnopqrstuvwxyz0123456789-_.".utf8)
            guard host.utf8.allSatisfy(allowed.contains), !host.hasPrefix("."),
                !host.contains(".."), host.utf8.count <= 253
            else { throw FetchFailure.blockedAddress }
            hostHeader = host
        }
        self.host = host
        var name = host
        while name.hasSuffix(".") { name.removeLast() }
        tlsName = name
        if number != defaultPort { hostHeader += ":\(number)" }
        var path = url.path(percentEncoded: true)
        if path.isEmpty { path = "/" }
        if let query = url.query(percentEncoded: true) { path += "?\(query)" }
        // Visible ASCII only: nothing a server could read as another header or request.
        guard path.hasPrefix("/"), path.utf8.count <= 8192,
            path.utf8.allSatisfy({ (0x21...0x7e).contains($0) }),
            hostHeader.utf8.allSatisfy({ (0x21...0x7e).contains($0) })
        else { throw FetchFailure.blockedAddress }
        let lines: [String] = [
            "GET \(path) HTTP/1.1", "Host: \(hostHeader)",
            "User-Agent: \(NetworkTransport.userAgent)",
            "Accept: \(purpose.accept)", "Accept-Encoding: identity",
            "Connection: close", "", "",
        ]
        request = Data(lines.joined(separator: "\r\n").utf8)
    }
}

/// A one-shot continuation that can be finished from a callback or a cancel handler, whichever
/// comes first, before or after the continuation is stored; later calls do nothing.
final class Slot<T: Sendable>: Sendable {
    private enum State {
        case empty
        case waiting(CheckedContinuation<T, any Error>)
        case finished(Result<T, any Error>)
        case done
    }
    private let state = Mutex<State>(.empty)

    func store(_ continuation: CheckedContinuation<T, any Error>) {
        let early = state.withLock { s -> Result<T, any Error>? in
            switch s {
            case .empty:
                s = .waiting(continuation)
                return nil
            case .finished(let result):
                s = .done
                return result
            case .waiting, .done:
                return nil
            }
        }
        if let early { continuation.resume(with: early) }
    }

    func finish(_ result: Result<T, any Error>) {
        let waiting = state.withLock { s -> CheckedContinuation<T, any Error>? in
            switch s {
            case .empty:
                s = .finished(result)
                return nil
            case .waiting(let continuation):
                s = .done
                return continuation
            case .finished, .done:
                return nil
            }
        }
        waiting?.resume(with: result)
    }
}

/// ASCII digits only (Character's own tests accept other scripts and full-width forms).
func isASCIIDigits(_ s: some StringProtocol) -> Bool {
    !s.isEmpty && s.utf8.allSatisfy { (0x30...0x39).contains($0) }
}

func isASCIIHex(_ s: some StringProtocol) -> Bool {
    !s.isEmpty
        && s.utf8.allSatisfy {
            (0x30...0x39).contains($0) || (0x41...0x46).contains($0) || (0x61...0x66).contains($0)
        }
}

/// Where response bytes come from: the next chunk, or nil at the end of the stream.
protocol ByteSource {
    func next() async throws -> Data?
}

/// One Network.framework connection with async open, send and receive. Every wait ends
/// promptly on cancel (the connection is cancelled too).
final class Wire: ByteSource, Sendable {
    let connection: NWConnection
    private let queue = DispatchQueue(label: "com.squurl.fetch.wire")

    init(_ connection: NWConnection) { self.connection = connection }

    func close() {
        connection.stateUpdateHandler = nil
        connection.cancel()
    }

    var remoteAddress: IPAddress? {
        NetworkTransport.address(connection.currentPath?.remoteEndpoint)
    }

    private func wait<T: Sendable>(
        _ start: @escaping @Sendable (@escaping @Sendable (Result<T, any Error>) -> Void) -> Void
    ) async throws -> T {
        let slot = Slot<T>()
        let connection = connection
        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { continuation in
                slot.store(continuation)
                if Task.isCancelled {
                    slot.finish(.failure(CancellationError()))
                } else {
                    start { slot.finish($0) }
                }
            }
        } onCancel: {
            connection.cancel()
            slot.finish(.failure(CancellationError()))
        }
    }

    func open() async throws {
        let connection = connection
        let queue = queue
        try await wait { (done: @escaping @Sendable (Result<Void, any Error>) -> Void) in
            connection.stateUpdateHandler = { state in
                switch state {
                case .ready: done(.success(()))
                // Waiting means no route now; a download does not wait for one.
                case .waiting, .failed: done(.failure(FetchFailure.unreachable))
                case .cancelled: done(.failure(CancellationError()))
                default: break
                }
            }
            connection.start(queue: queue)
        }
    }

    /// Whether the open connection went through a proxy; true when that cannot be told.
    func usedProxy() async throws -> Bool {
        let connection = connection
        let queue = queue
        return try await wait { (done: @escaping @Sendable (Result<Bool, any Error>) -> Void) in
            connection.requestEstablishmentReport(queue: queue) { report in
                done(.success(report.map { $0.proxyEndpoint != nil } ?? true))
            }
        }
    }

    func send(_ data: Data) async throws {
        let connection = connection
        try await wait { (done: @escaping @Sendable (Result<Void, any Error>) -> Void) in
            connection.send(
                content: data,
                completion: .contentProcessed { error in
                    done(error == nil ? .success(()) : .failure(FetchFailure.unreachable))
                })
        }
    }

    func next() async throws -> Data? {
        let connection = connection
        return try await wait { (done: @escaping @Sendable (Result<Data?, any Error>) -> Void) in
            connection.receive(minimumIncompleteLength: 1, maximumLength: 1 << 16) {
                data, _, complete, error in
                if let data, !data.isEmpty {
                    done(.success(data))
                } else if error != nil {
                    done(.failure(FetchFailure.unreachable))
                } else {
                    done(.success(complete ? nil : Data()))
                }
            }
        }
    }
}

/// The head of an HTTP/1.x response.
struct HTTPHead: Sendable, Hashable {
    enum Framing: Sendable, Hashable {
        case length(Int)
        case chunked
        case untilClose
    }
    var status: Int
    var location: String?
    var framing: Framing
    var contentType: String?
    /// The body is compressed, which nobody asked for.
    var isEncoded = false
}

/// Reads one HTTP/1.x response from a byte source: a bounded head, then a body framed by
/// Content-Length, chunked transfer coding or the end of the stream. Anything malformed is
/// `unreachable`; a body past the sink's limit is `tooLarge`.
struct HTTPResponseReader<Source: ByteSource> {
    let source: Source
    private var buffer = Data()
    private var ended = false
    /// Where the body goes, and what has come of it and is not there yet: it can come in pieces of one
    /// byte, and each would be a write of its own.
    private var sink: BodySink?
    private var gathered = Data()
    /// The sink wants no more.
    private struct Enough: Error {}

    init(source: Source) { self.source = source }

    private mutating func more() async throws -> Bool {
        if ended { return false }
        // Nothing that is here waits for what is not.
        try pour()
        guard let chunk = try await source.next() else {
            ended = true
            return false
        }
        // What was read is only cut off, and goes for good here, once for each arrival.
        if buffer.startIndex > 0 { buffer = Data(buffer) }
        buffer.append(chunk)
        return true
    }

    /// The final head; interim 1xx responses are skipped.
    mutating func readHead() async throws -> HTTPHead {
        while true {
            let head = try Self.parse(try await headBlock())
            if head.status == 101 { throw FetchFailure.unreachable }
            if (100...199).contains(head.status) { continue }
            return head
        }
    }

    private mutating func headBlock() async throws -> Data {
        let end = Data("\r\n\r\n".utf8)
        // Search only what arrived since the last look (and three bytes before it), so a
        // head dripped a byte at a time costs linear time, not quadratic.
        var searched = 0
        while true {
            let from = buffer.index(buffer.startIndex, offsetBy: max(0, searched - 3))
            searched = buffer.count
            if let r = buffer[from...].firstRange(of: end) {
                let block = Data(buffer[buffer.startIndex..<r.lowerBound])
                buffer = Data(buffer[r.upperBound...])
                return block
            }
            guard buffer.count <= NetworkTransport.maxHeadBytes, try await more() else {
                throw FetchFailure.unreachable
            }
        }
    }

    static func parse(_ block: Data) throws -> HTTPHead {
        // Visible ASCII, space, tab and obs-text only; lines end in CRLF.
        guard block.count <= NetworkTransport.maxHeadBytes,
            block.allSatisfy({ $0 == 0x09 || $0 == 0x0d || $0 == 0x0a || $0 >= 0x20 && $0 != 0x7f })
        else { throw FetchFailure.unreachable }
        guard let text = String(bytes: block, encoding: .isoLatin1) else {
            throw FetchFailure.unreachable
        }
        var lines = text.components(separatedBy: "\r\n")
        let statusLine = lines.removeFirst()
        guard !statusLine.contains("\r"), !statusLine.contains("\n") else {
            throw FetchFailure.unreachable
        }
        let parts = statusLine.split(separator: " ", maxSplits: 2, omittingEmptySubsequences: false)
        guard parts.count >= 2, parts[0] == "HTTP/1.1" || parts[0] == "HTTP/1.0",
            parts[1].count == 3, isASCIIDigits(parts[1]),
            let status = Int(parts[1]), (100...599).contains(status)
        else { throw FetchFailure.unreachable }
        var location: String?
        var length: Int?
        var codings: [String] = []
        var contentType: String?
        var isEncoded = false
        let token = Set("!#$%&'*+-.^_`|~0123456789abcdefghijklmnopqrstuvwxyz".utf8)
        for line in lines {
            guard let colon = line.firstIndex(of: ":") else { throw FetchFailure.unreachable }
            let name = line[..<colon].lowercased()
            // No obs-fold, no space before the colon, no bare CR or LF anywhere.
            guard !name.isEmpty, name.utf8.allSatisfy(token.contains),
                !line.contains("\r"), !line.contains("\n")
            else { throw FetchFailure.unreachable }
            let value = line[line.index(after: colon)...].trimmingCharacters(in: [" ", "\t"])
            switch name {
            case "location": if location == nil { location = value }
            case "content-type": if contentType == nil { contentType = value }
            case "content-encoding":
                if !value.isEmpty, value.lowercased() != "identity" { isEncoded = true }
            case "content-length":
                // Empty members ("", "5,", ",5") are malformed, not absent.
                for item in value.split(separator: ",", omittingEmptySubsequences: false) {
                    let digits = item.trimmingCharacters(in: [" ", "\t"])
                    guard (1...18).contains(digits.count), isASCIIDigits(digits),
                        let n = Int(digits), length == nil || length == n
                    else { throw FetchFailure.unreachable }
                    length = n
                }
            case "transfer-encoding":
                for item in value.split(separator: ",", omittingEmptySubsequences: false) {
                    let coding = item.trimmingCharacters(in: [" ", "\t"]).lowercased()
                    guard !coding.isEmpty else { throw FetchFailure.unreachable }
                    codings.append(coding)
                }
            default: break
            }
        }
        let framing: HTTPHead.Framing
        if !codings.isEmpty {
            framing = codings.last == "chunked" ? .chunked : .untilClose
        } else if let length {
            framing = .length(length)
        } else {
            framing = .untilClose
        }
        return HTTPHead(
            status: status, location: location, framing: framing, contentType: contentType,
            isEncoded: isEncoded)
    }

    /// Up to `limit` buffered or newly received bytes; nil at the end of the stream.
    private mutating func take(upTo limit: Int) async throws -> Data? {
        if buffer.isEmpty, !(try await more()) { return nil }
        if buffer.count <= limit {
            defer { buffer = Data() }
            return buffer
        }
        let out = Data(buffer.prefix(limit))
        buffer = buffer.dropFirst(limit)
        return out
    }

    private mutating func line(max: Int) async throws -> String {
        while true {
            if let r = buffer.firstRange(of: Data("\r\n".utf8)) {
                let text = String(decoding: buffer[buffer.startIndex..<r.lowerBound], as: UTF8.self)
                buffer = buffer[r.upperBound...]
                return text
            }
            guard buffer.count <= max, try await more() else { throw FetchFailure.unreachable }
        }
    }

    private mutating func write(_ data: Data) throws {
        gathered += data
        if gathered.count >= 1 << 16 { try pour() }
    }

    private mutating func pour() throws {
        guard let sink, !gathered.isEmpty else { return }
        defer { gathered = Data() }
        if sink.append(gathered) { return }
        if sink.hasEnough { throw Enough() }
        throw sink.writeFailed ? FetchFailure.storage : FetchFailure.tooLarge
    }

    mutating func readBody(_ framing: HTTPHead.Framing, into sink: BodySink) async throws {
        self.sink = sink
        do {
            do { try await readPieces(framing, for: sink) } catch let error where !(error is Enough)
            {
                // What came before it can have been enough.
                try pour()
                throw error
            }
            try pour()
        } catch is Enough {}
    }

    private mutating func readPieces(_ framing: HTTPHead.Framing, for sink: BodySink) async throws {
        switch framing {
        case .length(let total):
            guard sink.takes(total) else { throw FetchFailure.tooLarge }
            var left = total
            while left > 0 {
                guard let chunk = try await take(upTo: left) else { throw FetchFailure.unreachable }
                try write(chunk)
                left -= chunk.count
            }
        case .untilClose:
            while let chunk = try await take(upTo: 1 << 20) {
                try write(chunk)
            }
        case .chunked:
            while true {
                let sizeLine = try await line(max: 1024)
                let hex =
                    sizeLine.split(separator: ";", maxSplits: 1).first.map {
                        $0.trimmingCharacters(in: [" ", "\t"])
                    } ?? ""
                guard (1...15).contains(hex.count), isASCIIHex(hex), let size = Int(hex, radix: 16)
                else {
                    throw FetchFailure.unreachable
                }
                if size == 0 {
                    // Trailers are read and ignored, within a bound.
                    var trailer = 0
                    while true {
                        let field = try await line(max: 8192)
                        trailer += field.utf8.count + 2
                        if field.isEmpty { return }
                        if trailer > NetworkTransport.maxHeadBytes {
                            throw FetchFailure.unreachable
                        }
                    }
                }
                guard sink.takes(gathered.count + size) else { throw FetchFailure.tooLarge }
                var left = size
                while left > 0 {
                    guard let chunk = try await take(upTo: left) else {
                        throw FetchFailure.unreachable
                    }
                    try write(chunk)
                    left -= chunk.count
                }
                guard try await line(max: 2).isEmpty else { throw FetchFailure.unreachable }
            }
        }
    }
}
