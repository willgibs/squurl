import SquurlService
import Synchronization
import Testing

@testable import SquurlShell

@Suite(.timeLimit(.minutes(1))) struct EndsWithinTests {
    @Test func saysSoWhenTheWorkEnds() async {
        let ran = Mutex(false)
        let ended = await endsWithin(.seconds(3600)) { ran.withLock { $0 = true } }
        #expect(ended)
        #expect(ran.withLock { $0 })
    }

    /// A library that will not close, as quitting meets it: the work never looks at its
    /// cancellation. In a task group this never returns.
    @Test func stuckWorkDoesNotHoldTheCaller() async {
        let stuck = Mutex<CheckedContinuation<Void, Never>?>(nil)
        let ended = await endsWithin(.milliseconds(50)) {
            await withCheckedContinuation { waiting in stuck.withLock { $0 = waiting } }
        }
        #expect(!ended)
        stuck.withLock { $0 }?.resume()
    }
}
