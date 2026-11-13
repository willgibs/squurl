import Foundation
import Testing

@testable import SquurlShell

@Suite struct ReloadBudgetTests {
    /// Feeds crash times to a fresh budget and returns whether each one reloaded.
    func decisions(_ times: [TimeInterval]) -> [Bool] {
        var budget = ReloadBudget()
        return times.map { budget.allowsReload(at: $0) }
    }

    @Test func allowsThreeReloadsWithinThirtySeconds() {
        #expect(decisions([100, 110, 120, 125, 129.9]) == [true, true, true, false, false])
    }

    @Test func oldCrashesAgeOut() {
        // The crash at 0 is 30 s old at 30 and no longer counts.
        #expect(decisions([0, 10, 20, 30, 31, 100]) == [true, true, true, true, false, true])
    }

    @Test func refusedCrashesDoNotExtendTheWait() {
        #expect(
            decisions([0, 1, 2, 3, 10, 20, 29, 30.5])
                == [true, true, true, false, false, false, false, true])
    }
}
