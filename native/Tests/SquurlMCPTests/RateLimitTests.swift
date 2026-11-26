import Foundation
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
            result.structured["error"]?["details"]?["reason"]?.string == "rate_limited"
        }
        for _ in 0..<3 { #expect(!limited(await h.call("library_info"))) }
        let refused = await h.call("library_info")
        #expect(refused.isError && limited(refused))
        #expect(refused.structured["error"]?["code"] == "LIBRARY_LOCKED")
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
        var budget = ToolCallBudget(burst: 120, perSecond: 10)
        let now = ContinuousClock.now
        for _ in 0..<120 { #expect(budget.take(at: now) == nil) }
        #expect(budget.take(at: now) != nil)
        #expect(budget.take(at: now + .milliseconds(100)) == nil)
    }
}
