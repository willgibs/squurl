import Foundation
import SquurlIPC
import SquurlModels
import Synchronization
import Testing

@testable import SquurlMCP

/// The tool-call rate limit (MCP 2026-07-28 server/tools, security: servers MUST rate limit
/// tool invocations).
@Suite struct RateLimitTests {
    @Test func callsOverTheBudgetAreRefusedUntilItRefills() async {
        let start = ContinuousClock.now
        let clock = Mutex(start)
        let link = FakeLink()
        let h = Harness(
            link: { _ in link },
            configure: { configuration in
                configuration.toolCallBurst = 3
                configuration.toolCallsPerSecond = 1
                configuration.now = { clock.withLock { $0 } }
            })
        func limited(_ result: ToolResult) -> Bool {
            result.structured["error"]?["code"]?.string == "RATE_LIMITED"
        }
        for _ in 0..<3 { #expect(!limited(await h.call("library_info"))) }
        let refused = await h.call("library_info")
        #expect(refused.isError && limited(refused))
        #expect(refused.structured["error"]?["details"]?["reason"] == nil)
        #expect(refused.structured["error"]?["retryable"] == true)
        #expect(refused.structured["error"]?["details"]?["retryAfterMs"] == 1000)
        #expect(refused.summary == "Squurl is busy; try again shortly.")
        // The refused call never reached the app.
        #expect(link.commands.count == 3)
        clock.withLock { $0 = start + .seconds(1) }
        #expect(!limited(await h.call("library_info")))
        #expect(limited(await h.call("library_info")))
    }

    @Test func theDefaultIsGenerous() {
        let configuration = MCPConfiguration()
        #expect(configuration.toolCallBurst == 120)
        #expect(configuration.toolCallsPerSecond == 10)
        #expect(RateLimit.burst == 120 && RateLimit.perSecond == 10)
        var budget = RequestBucket()
        let now = ContinuousClock.now
        for _ in 0..<120 { #expect(budget.take(at: now) == nil) }
        #expect(budget.take(at: now) != nil)
        #expect(budget.take(at: now + .milliseconds(100)) == nil)
    }

    /// The service's own refusal: the busy sentence, its `retryAfterMs` passed on, and no
    /// hidden retry (the agent paces itself).
    @Test func theServicesRefusalIsToldAtOnce() async {
        let attempts = Mutex(0)
        let link = FakeLink { _, _ in
            attempts.withLock { $0 += 1 }
            return [
                "$error": [
                    "code": "RATE_LIMITED", "message": "Too many requests; wait 80 ms.",
                    "retryable": true, "details": ["retryAfterMs": 80],
                ]
            ]
        }
        let slept = Mutex<[Duration]>([])
        let h = Harness(
            link: { _ in link },
            configure: { c in c.sleep = { d in slept.withLock { $0.append(d) } } })
        let result = await h.call("list_tags")
        #expect(result.summary == ToolError.Sentence.locked)
        #expect(result.errorCode == "RATE_LIMITED")
        #expect(result.structured["error"]?["details"]?["retryAfterMs"] == 80)
        #expect(attempts.withLock { $0 } == 1)
        #expect(slept.withLock { $0 }.isEmpty)
    }
}
