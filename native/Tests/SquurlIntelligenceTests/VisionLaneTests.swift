import CoreGraphics
import Foundation
import Synchronization
import Testing

@testable import SquurlIntelligence

/// Every Vision request in the process runs alone (pull request 80's crash investigation).
@Suite struct VisionLaneTests {
    @Test func theLaneRunsOneAtATimeInOrder() async throws {
        let lane = SerialLane()
        let running = Mutex((now: 0, peak: 0, order: [Int]()))
        try await withThrowingTaskGroup(of: Void.self) { group in
            for n in 0..<16 {
                group.addTask {
                    try await lane.run {
                        running.withLock {
                            $0.now += 1
                            $0.peak = max($0.peak, $0.now)
                            $0.order.append(n)
                        }
                        try? await Task.sleep(for: .milliseconds(2))
                        running.withLock { $0.now -= 1 }
                    }
                }
            }
            try await group.waitForAll()
        }
        let seen = running.withLock { $0 }
        #expect(seen.peak == 1 && seen.order.count == 16)
        #expect(lane.statistics == (16, 1))
    }

    /// A request that hangs past its caller's time limit keeps the lane: the caller is answered
    /// with a timeout at once, a second request waits (and, timed out too, never starts), and
    /// the lane is free again only when the hung request really returns.
    @Test func aHungRequestKeepsTheLaneUntilItReturns() async throws {
        let lane = SerialLane()
        let hung = Mutex<CheckedContinuation<Void, Never>?>(nil)
        let started = Mutex(0)
        let first = Task {
            try await Bounded.run(within: 0.1) {
                try await lane.run {
                    started.withLock { $0 += 1 }
                    await withCheckedContinuation { c in hung.withLock { $0 = c } }
                }
            }
        }
        await #expect(throws: AnalysisFailure.self) { try await first.value }
        await #expect(throws: AnalysisFailure.self) {
            try await Bounded.run(within: 0.2) {
                try await lane.run { started.withLock { $0 += 1 } }
            }
        }
        #expect(started.withLock { $0 } == 1)
        #expect(lane.statistics == (0, 1))
        // The hung request returns: the abandoned second one leaves without running, and a
        // third runs.
        while hung.withLock({ $0 }) == nil { try await Task.sleep(for: .milliseconds(5)) }
        hung.withLock { $0 }?.resume()
        try await lane.run { started.withLock { $0 += 1 } }
        #expect(started.withLock { $0 } == 2)
        #expect(lane.statistics == (2, 1))
    }

    /// When a time limit answers `Bounded.run`'s caller, the work has already been told to stop,
    /// so an abandoned request that gets the lane later leaves without running. The work's
    /// cancellation handler holds the cleanup until the caller has looked (or a second has
    /// passed), so a cleanup that runs after the answer is seen every time rather than by luck.
    /// (A caller answered by its own cancellation cannot show it: the runtime holds that task's
    /// status while its cancellation handler runs, so it resumes only after the cleanup.)
    @Test func aTimeoutCancelsTheWorkBeforeItAnswers() async throws {
        let looked = DispatchSemaphore(value: 0)
        let cancelled = Mutex(false)
        let began = Mutex(false)
        await #expect(throws: AnalysisFailure.self) {
            // The work begins long before the limit: its task is started before the timer's.
            try await Bounded.run(within: 0.5) {
                try await withTaskCancellationHandler {
                    began.withLock { $0 = true }
                    try await Task.sleep(for: .seconds(60))
                } onCancel: {
                    _ = looked.wait(timeout: .now() + 1)
                    cancelled.withLock { $0 = true }
                }
            }
        }
        let seen = cancelled.withLock { $0 }
        looked.signal()
        #expect(began.withLock { $0 })
        #expect(seen, "the caller was answered before the work was cancelled")
    }

    /// Four analyses asked for at once, each with all three parts: twelve Vision requests, never
    /// two at a time.
    @Test func realAnalysesSideBySideNeverOverlapInVision() async throws {
        let image = Fixtures.text([("ONE AT A TIME", "Helvetica-Bold")])
        let before = VisionLane.statistics.completed
        let results = try await withThrowingTaskGroup(of: ItemAnalysis.self) { group in
            for _ in 0..<4 {
                group.addTask {
                    try await ItemAnalyzer(limits: .init(text: 120, vector: 120, tags: 120))
                        .analyze(image: image)
                }
            }
            return try await group.reduce(into: []) { $0.append($1) }
        }
        #expect(results.allSatisfy { $0.text.value?.text == "ONE AT A TIME" })
        #expect(VisionLane.statistics.completed - before >= 12)
        #expect(VisionLane.statistics.peak == 1)
    }
}
