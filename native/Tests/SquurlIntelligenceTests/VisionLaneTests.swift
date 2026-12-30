import CoreGraphics
import Foundation
import Synchronization
import Testing

@testable import SquurlIntelligence

/// A mutex the test's tasks hold by reference. A noncopyable `let` captured by a `sending`
/// closure is refused as a data race by the Swift on GitHub's macOS runner (not by newer ones).
private final class Shared<Value: Sendable>: Sendable {
    private let mutex: Mutex<Value>
    init(_ value: Value) { mutex = Mutex(value) }
    func withLock<Result: Sendable>(_ body: (inout Value) -> Result) -> Result {
        mutex.withLock { body(&$0) }
    }
}

/// Every Vision request in the process runs alone (pull request 80's crash investigation).
@Suite(.timeLimit(.minutes(5))) struct VisionLaneTests {
    @Test func theLaneRunsOneAtATimeInOrder() async throws {
        let lane = SerialLane()
        let running = Shared((now: 0, peak: 0, order: [Int]()))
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
        let hung = Shared<CheckedContinuation<Void, Never>?>(nil)
        let started = Shared(0)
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
    /// so an abandoned request that gets the lane later leaves without running. The caller runs
    /// on an executor that counts the jobs it is handed; a suspended caller is handed back to it
    /// when it is answered, so the work's cancellation handler sees whether the answer came first.
    /// (A caller answered by its own cancellation cannot show it: the runtime holds that task's
    /// status while its cancellation handler runs, so it resumes only after the cleanup.)
    @Test func aTimeoutCancelsTheWorkBeforeItAnswers() async throws {
        let executor = CountingExecutor()
        let (heard, hear) = AsyncStream<(began: Bool, answered: Bool)>.makeStream()
        await withTaskExecutorPreference(executor) {
            await #expect(throws: AnalysisFailure.self) {
                try await Bounded.run(within: 0.5) {
                    let jobs = executor.jobs
                    let began = Mutex(false)
                    try await withTaskCancellationHandler {
                        began.withLock { $0 = true }
                        try await Task.sleep(for: .seconds(60))
                    } onCancel: {
                        hear.yield((began.withLock { $0 }, executor.jobs > jobs))
                        hear.finish()
                    }
                }
            }
        }
        let seen = try #require(await firstOf(heard), "the work was never cancelled")
        #expect(seen.began, "the limit came before the work began")
        #expect(!seen.answered, "the caller was answered before the work was cancelled")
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

/// Runs the jobs it is handed on its own queue and counts them.
private final class CountingExecutor: TaskExecutor {
    private let count = Mutex(0)
    private let queue = DispatchQueue(label: "counting executor")

    var jobs: Int { count.withLock { $0 } }

    func enqueue(_ job: consuming ExecutorJob) {
        count.withLock { $0 += 1 }
        let job = UnownedJob(job)
        queue.async { job.runSynchronously(on: self.asUnownedTaskExecutor()) }
    }
}

/// The first value of `stream`. The 60-second limit only guards against a hang.
private func firstOf<T: Sendable>(_ stream: AsyncStream<T>) async -> T? {
    await withTaskGroup(of: T?.self) { group in
        group.addTask { await stream.first { _ in true } }
        group.addTask {
            try? await Task.sleep(for: .seconds(60))
            return nil
        }
        let first = await group.next() ?? nil
        group.cancelAll()
        return first
    }
}
