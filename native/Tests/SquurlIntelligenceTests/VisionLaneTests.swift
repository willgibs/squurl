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
