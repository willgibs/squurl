import Foundation
import Synchronization
import Testing

@testable import SquurlIngest

/// How idle loops sleep: no timer unless one is asked for, and no wake lost.
@Suite struct WakeupTests {
    private final class Count: Sendable {
        let value = Mutex(0)
    }

    /// Every loop that had looked and not yet slept sees the wake, not only the first.
    @Test func aWakeBetweenTheLookAndTheSleepIsLostByNobody() async {
        let wakeup = Wakeup()
        let seen = wakeup.count
        wakeup.wake()
        for _ in 0..<3 { await wakeup.wait(after: seen) }
        #expect(wakeup.count == seen + 1)
    }

    @Test func aWakeEndsEveryWait() async {
        let wakeup = Wakeup()
        let ended = Count()
        await withTaskGroup(of: Void.self) { group in
            for _ in 0..<4 {
                group.addTask {
                    await wakeup.wait(after: 0)
                    ended.value.withLock { $0 += 1 }
                }
            }
            try? await Task.sleep(for: .milliseconds(50))
            #expect(ended.value.withLock { $0 } == 0)
            wakeup.wake()
        }
        #expect(ended.value.withLock { $0 } == 4)
    }

    @Test func aLimitAndACancelEndIt() async {
        let wakeup = Wakeup()
        await wakeup.wait(after: 0, atMost: .milliseconds(1))
        await wakeup.wait(after: 0, atMost: .zero)
        let task = Task { await wakeup.wait(after: 0) }
        task.cancel()
        await task.value
        #expect(wakeup.count == 0)
    }
}
