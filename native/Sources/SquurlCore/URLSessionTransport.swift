import Darwin
import Foundation
import Synchronization

/// The real transport: one ephemeral URLSession per exchange, so nothing is shared between
/// downloads. No cookies, no stored credentials, no cache, no proxy, no automatic redirects, a
/// generic User-Agent.
///
/// Guarded exchanges resolve the name first and refuse it if any address it resolves to is
/// refused, so no request is sent to a name that plainly points inward. URLSession then
/// resolves again on its own, and a name can change in between (DNS rebinding); the driver
/// checks the address actually connected to (from the task's metrics) and discards that
/// response. The residual: in that race one request (a GET with no cookies or credentials) can
/// reach a refused address, and its response is never used.
public final class URLSessionTransport: FetchTransport {
    /// The User-Agent: names the product, never a person, machine or version.
    public static let userAgent = "Squurl"

    public init() {}

    public func exchange(_ url: URL, guarded: Bool, timeout: Duration, sink: BodySink)
        async throws -> FetchExchange
    {
        if guarded, let host = url.host(percentEncoded: false),
            AddressPolicy.hostAddress(host.trimmingCharacters(in: ["[", "]"])) == nil
        {
            let addresses = try await Self.resolve(host)
            if addresses.isEmpty { throw FetchFailure.unreachable }
            if addresses.contains(where: AddressPolicy.refuses) {
                throw FetchFailure.blockedAddress
            }
        }
        let seconds =
            Double(timeout.components.seconds)
            + Double(timeout.components.attoseconds) / 1e18
        let delegate = ExchangeDelegate(sink: sink)
        let session = URLSession(
            configuration: Self.configuration(timeout: seconds), delegate: delegate,
            delegateQueue: nil)
        defer { session.invalidateAndCancel() }
        var request = URLRequest(
            url: url, cachePolicy: .reloadIgnoringLocalAndRemoteCacheData, timeoutInterval: seconds)
        request.httpMethod = "GET"
        request.httpShouldHandleCookies = false
        request.setValue(Self.userAgent, forHTTPHeaderField: "User-Agent")
        request.setValue("image/*, video/*;q=0.9, */*;q=0.1", forHTTPHeaderField: "Accept")
        let task = session.dataTask(with: request)
        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { continuation in
                delegate.start(continuation)
                task.resume()
            }
        } onCancel: {
            task.cancel()
        }
    }

    static func configuration(timeout: Double) -> URLSessionConfiguration {
        let c = URLSessionConfiguration.ephemeral
        c.httpCookieStorage = nil
        c.httpShouldSetCookies = false
        c.httpCookieAcceptPolicy = .never
        c.urlCredentialStorage = nil
        c.urlCache = nil
        c.requestCachePolicy = .reloadIgnoringLocalAndRemoteCacheData
        // An empty dictionary turns system proxies off: a proxy would hide the address really
        // connected to, and a local proxy would make every download look refused.
        c.connectionProxyDictionary = [:]
        c.timeoutIntervalForRequest = timeout
        c.timeoutIntervalForResource = timeout
        c.waitsForConnectivity = false
        c.httpMaximumConnectionsPerHost = 1
        c.tlsMinimumSupportedProtocolVersion = .TLSv12
        return c
    }

    /// Every address a name resolves to. getaddrinfo cannot be interrupted, so it runs on its
    /// own thread and is abandoned on cancel.
    static func resolve(_ host: String) async throws -> [IPAddress] {
        let once = Mutex<CheckedContinuation<[IPAddress], any Error>?>(nil)
        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { continuation in
                once.withLock { $0 = continuation }
                DispatchQueue.global(qos: .userInitiated).async {
                    let found = lookup(host)
                    once.withLock { $0.take() }?.resume(returning: found)
                }
            }
        } onCancel: {
            once.withLock { $0.take() }?.resume(throwing: CancellationError())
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

/// Collects one task's head, body and metrics, and finishes the exchange once.
private final class ExchangeDelegate: NSObject, URLSessionDataDelegate, Sendable {
    let sink: BodySink
    private struct State {
        var continuation: CheckedContinuation<FetchExchange, any Error>?
        var status = 0
        var location: String?
        var addresses: [IPAddress] = []
        var tooLarge = false
    }
    private let state = Mutex(State())

    init(sink: BodySink) { self.sink = sink }

    func start(_ continuation: CheckedContinuation<FetchExchange, any Error>) {
        state.withLock { $0.continuation = continuation }
    }

    // Redirects come back as responses, so the driver checks each hop itself.
    func urlSession(
        _ session: URLSession, task: URLSessionTask,
        willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest
    ) async -> URLRequest? { nil }

    // Server trust as the system decides; never answer an authentication challenge.
    func urlSession(
        _ session: URLSession, task: URLSessionTask,
        didReceive challenge: URLAuthenticationChallenge
    ) async -> (URLSession.AuthChallengeDisposition, URLCredential?) {
        challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust
            ? (.performDefaultHandling, nil) : (.rejectProtectionSpace, nil)
    }

    func urlSession(
        _ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse
    ) async -> URLSession.ResponseDisposition {
        guard let http = response as? HTTPURLResponse else { return .cancel }
        state.withLock {
            $0.status = http.statusCode
            $0.location = http.value(forHTTPHeaderField: "Location")
        }
        return .allow
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        if !sink.append(data) {
            state.withLock { $0.tooLarge = true }
            dataTask.cancel()
        }
    }

    // Delivered before didCompleteWithError.
    func urlSession(
        _ session: URLSession, task: URLSessionTask,
        didFinishCollecting metrics: URLSessionTaskMetrics
    ) {
        let addresses = metrics.transactionMetrics.compactMap { transaction in
            transaction.remoteAddress.map { IPAddress($0) ?? .v4(0) }
        }
        state.withLock { $0.addresses = addresses }
    }

    func urlSession(
        _ session: URLSession, task: URLSessionTask, didCompleteWithError error: (any Error)?
    ) {
        let (continuation, outcome) = state.withLock {
            s -> (CheckedContinuation<FetchExchange, any Error>?, Result<FetchExchange, any Error>)
            in
            defer { s.continuation = nil }
            if s.tooLarge { return (s.continuation, .failure(FetchFailure.tooLarge)) }
            if let error {
                return (s.continuation, .failure(Self.failure(error)))
            }
            return (
                s.continuation,
                .success(
                    FetchExchange(
                        status: s.status, location: s.location, connectedAddresses: s.addresses))
            )
        }
        continuation?.resume(with: outcome)
    }

    static func failure(_ error: any Error) -> any Error {
        guard let error = error as? URLError else { return FetchFailure.unreachable }
        switch error.code {
        case .cancelled: return CancellationError()
        case .timedOut: return FetchFailure.timedOut
        case .dataLengthExceedsMaximum: return FetchFailure.tooLarge
        default: return FetchFailure.unreachable
        }
    }
}
