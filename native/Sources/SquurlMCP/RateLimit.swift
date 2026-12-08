import Foundation
import SquurlIPC

// The tool-call rate limit the MCP specification asks servers to apply: the helper keeps its own
// `RequestBucket` (the app-level service's numbers, `RateLimit`) as an early answer. Generous on
// purpose: an agent working normally never meets it; a runaway loop is slowed to `perSecond`
// calls a second. The service limits the client record as well, across every process.

extension ToolError {
    static func rateLimited(retryAfter: Duration) -> ToolError {
        let ms = RateLimit.milliseconds(retryAfter)
        return ToolError(
            sentence: Sentence.locked, code: "RATE_LIMITED",
            message: "Too many tool calls; wait \(ms) ms.", retryable: true,
            details: ["retryAfterMs": .int(ms)])
    }
}
