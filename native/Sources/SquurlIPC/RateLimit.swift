import Foundation
import SquurlModels
import Synchronization

/// How fast an agent or the command line may call: a bucket of `burst` requests per client
/// record, refilled at `perSecond`. The app-level service applies it to every request of a
/// client of kind `agent` or `cli`; the MCP helper's own early bucket uses the same numbers.
public enum RateLimit {
    public static let burst = 120
    public static let perSecond: Double = 10

    /// Whether a client of this kind is limited (never the app, the extension or a phone).
    static func applies(to kind: API.ClientKind) -> Bool { kind == .agent || kind == .cli }

    /// RATE_LIMITED, retryable, with `details.retryAfterMs` (whole milliseconds, rounded up).
    static func error(retryAfter: Duration) -> ServiceError {
        let ms = milliseconds(retryAfter)
        return ServiceError(
            .rateLimited, "Too many requests; wait \(ms) ms.",
            details: ["retryAfterMs": .number(Double(ms))], retryable: true)
    }

    public static func milliseconds(_ wait: Duration) -> Int {
        Int((wait / .milliseconds(1)).rounded(.up))
    }
}

/// A bucket of `burst` calls that refills at `perSecond`.
public struct RequestBucket: Sendable {
    public let burst: Double
    public let perSecond: Double
    private var available: Double
    private var last: ContinuousClock.Instant?

    public init(burst: Int = RateLimit.burst, perSecond: Double = RateLimit.perSecond) {
        self.burst = Double(max(burst, 1))
        self.perSecond = max(perSecond, 0.001)
        available = self.burst
    }

    /// Takes one call at `now`. Nil when the call may run, or how long until one may.
    public mutating func take(at now: ContinuousClock.Instant) -> Duration? {
        if let last {
            let elapsed = last.duration(to: now) / .seconds(1)
            available = min(burst, available + max(elapsed, 0) * perSecond)
        }
        last = now
        guard available >= 1 else { return .seconds((1 - available) / perSecond) }
        available -= 1
        return nil
    }
}

/// One bucket per client record, kept for the server's life, so every connection, process and
/// transport of one client draws from the same one.
final class RequestBudgets: Sendable {
    private let now: @Sendable () -> ContinuousClock.Instant
    private let buckets = Mutex([ClientID: RequestBucket]())

    init(now: @escaping @Sendable () -> ContinuousClock.Instant) { self.now = now }

    /// Nil when the client's request may run, or the refusal to answer with.
    func take(for identity: ClientIdentity) -> ServiceError? {
        guard RateLimit.applies(to: identity.kind) else { return nil }
        let at = now()
        let wait = buckets.withLock { b -> Duration? in
            var bucket = b[identity.id] ?? RequestBucket()
            defer { b[identity.id] = bucket }
            return bucket.take(at: at)
        }
        return wait.map(RateLimit.error(retryAfter:))
    }
}
