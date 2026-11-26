import Foundation

/// The tool-call rate limit the MCP specification asks servers to apply: a bucket of `burst`
/// calls that refills at `perSecond`. Generous on purpose: an agent working normally never meets
/// it; a runaway loop is slowed to `perSecond` calls a second.
struct ToolCallBudget: Sendable {
    let burst: Double
    let perSecond: Double
    private var available: Double
    private var last: ContinuousClock.Instant?

    init(burst: Int, perSecond: Double) {
        self.burst = Double(max(burst, 1))
        self.perSecond = max(perSecond, 0.001)
        available = self.burst
    }

    /// Takes one call at `now`. Nil when the call may run, or how long until one may.
    mutating func take(at now: ContinuousClock.Instant) -> Duration? {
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

extension ToolError {
    static func rateLimited(retryAfter: Duration) -> ToolError {
        let ms = Int((retryAfter / .milliseconds(1)).rounded(.up))
        return ToolError(
            sentence: Sentence.locked, code: "LIBRARY_LOCKED",
            message: "Too many tool calls; wait \(ms) ms.", retryable: true,
            details: ["reason": "rate_limited", "retryAfterMs": .int(ms)])
    }
}
