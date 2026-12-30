import CoreGraphics
import Foundation
import SquurlModels
import SquurlStore
import SquurlTestKit
import Testing
import UniformTypeIdentifiers

@testable import SquurlIngest

@Suite struct ThroughputTests {
    /// A mixed set of stills: mostly photos at camera-ish sizes, some PNG graphics, HEIC and
    /// animated GIFs. Every file is different.
    static func makeMixed(count: Int, in scratch: Scratch) throws -> [URL] {
        var urls: [URL] = []
        let sizes = [
            (1200, 800), (2400, 1600), (3000, 2000), (800, 1200), (1600, 1600), (4000, 3000),
        ]
        for index in 0..<count {
            let (w, h) = sizes[index % sizes.count]
            let seed = index + 1
            let left: (UInt8, UInt8, UInt8) = (
                UInt8(truncatingIfNeeded: seed &* 37), UInt8(truncatingIfNeeded: seed &* 91), 60
            )
            let right: (UInt8, UInt8, UInt8) = (
                50, UInt8(truncatingIfNeeded: seed &* 13), UInt8(truncatingIfNeeded: seed &* 53)
            )
            switch index % 10 {
            case 0, 1, 2, 3, 4:
                let picture = Fixtures.image(
                    width: w, height: h, left: left, right: right, seed: seed)
                urls.append(
                    try Fixtures.write(picture, to: scratch.file("m\(index).jpg"), type: .jpeg))
            case 5, 6:
                let picture = Fixtures.image(
                    width: w / 2, height: h / 2, left: left, right: right, seed: seed, alpha: true)
                urls.append(
                    try Fixtures.write(picture, to: scratch.file("m\(index).png"), type: .png))
            case 7, 8:
                let picture = Fixtures.image(
                    width: w / 2, height: h / 2, left: left, right: right, seed: seed)
                urls.append(
                    try Fixtures.write(picture, to: scratch.file("m\(index).heic"), type: .heic))
            default:
                urls.append(
                    try Fixtures.animatedGIF(
                        to: scratch.file("m\(index).gif"), width: 320 + seed % 50, height: 240))
            }
        }
        return urls
    }

    @Test func smallBatchCompletes() async throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        let urls = try Self.makeMixed(count: 40, in: h.scratch)
        for url in urls { _ = try await h.worker.add(file: url) }
        try await h.worker.start()
        // Checks that every item finishes, not how fast (`benchmark` measures that): a loaded
        // machine took over 120 s for these 40 large stills.
        #expect(await h.worker.waitUntilIdle(timeout: .seconds(600)))
        let page = try await h.store.queryLayout()
        #expect(page.total == 40)
        #expect(page.rows.allSatisfy { $0.placeholder != nil })
    }

    /// `SQURL_INGEST_BENCH=500 swift test --filter ThroughputTests/benchmark` prints items per second.
    @Test(.enabled(if: ProcessInfo.processInfo.environment["SQURL_INGEST_BENCH"] != nil))
    func benchmark() async throws {
        let count = Int(ProcessInfo.processInfo.environment["SQURL_INGEST_BENCH"] ?? "") ?? 500
        let h = try Harness(concurrency: IngestConfiguration().concurrency)
        defer { Task { await h.finish() } }
        let urls = try Self.makeMixed(count: count, in: h.scratch)
        let clock = ContinuousClock()
        let addStart = clock.now
        for url in urls { _ = try await h.worker.add(file: url) }
        let addTime = clock.now - addStart
        // A dedicated consumer that only counts, so it keeps up and the stream's bounded
        // buffer never drops an event; it stamps the moment the last grid tile was ready.
        let events = h.worker.events()
        let gridReady = Task { () -> ContinuousClock.Instant? in
            var ready = 0
            for await event in events {
                if case .appearance = event {
                    ready += 1
                    if ready >= count { return ContinuousClock.now }
                }
            }
            return nil
        }
        func cpu() -> Double {
            var usage = rusage()
            getrusage(RUSAGE_SELF, &usage)
            return Double(usage.ru_utime.tv_sec) + Double(usage.ru_utime.tv_usec) / 1e6
                + Double(usage.ru_stime.tv_sec) + Double(usage.ru_stime.tv_usec) / 1e6
        }
        let cpuStart = cpu()
        let start = clock.now
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle(timeout: .seconds(3600)))
        let total = clock.now - start
        let cpuSeconds = cpu() - cpuStart
        // Every appearance was sent before the queue drained; give delivery a moment, and stop
        // waiting if an item failed and the count can never be reached.
        let watchdog = Task {
            try? await Task.sleep(for: .seconds(30))
            gridReady.cancel()
        }
        let firstThumbs = await gridReady.value.map { $0 - start }
        watchdog.cancel()
        func seconds(_ d: Duration) -> Double {
            Double(d.components.seconds) + Double(d.components.attoseconds) / 1e18
        }
        print(
            """
            INGEST BENCH items=\(count) concurrency=\(IngestConfiguration().concurrency)
              add (hash, clone, insert): \(String(format: "%.2f", seconds(addTime))) s = \(String(format: "%.1f", Double(count) / seconds(addTime))) items/s
              ingest, all variants:      \(String(format: "%.2f", seconds(total))) s = \(String(format: "%.1f", Double(count) / seconds(total))) items/s
              CPU time: \(String(format: "%.2f", cpuSeconds)) s = \(String(format: "%.0f", cpuSeconds / Double(count) * 1000)) ms per item (load independent)
              until every grid item had thumb256 + colour: \(firstThumbs.map { String(format: "%.2f s", seconds($0)) } ?? "not measured")
            """)
        #expect(try await h.store.jobCounts(prefix: "ingest.").failed == 0)
    }
}
