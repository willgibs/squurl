import Foundation
import SquurlModels
import Testing

@testable import SquurlCore

/// A session's event stream is bounded: when its consumer stalls past the buffer, the drop is
/// noted, so the consumer can tell its client to read again.
@Suite struct EventDropsTests {
    static func event(_ n: Int) -> API.Event {
        .analysisReady(
            API.AnalysisReadyEvent(
                at: Date(timeIntervalSince1970: Double(n)), itemIds: [], truncated: false))
    }

    @Test func aSessionStreamNotesWhatItDroppedOnce() async throws {
        let h = try Harness()
        h.core.sessionEventBuffer.withLock { $0 = 4 }
        let app = try await h.session()
        for n in 0..<4 { h.core.broadcast(Self.event(n)) }
        // As many as the buffer holds: nothing dropped.
        #expect(!app.takeDroppedEvents())
        for n in 4..<7 { h.core.broadcast(Self.event(n)) }
        #expect(app.takeDroppedEvents())
        #expect(!app.takeDroppedEvents())
        // The stream holds the newest four.
        var kept = 0
        for await _ in app.events {
            kept += 1
            if kept == 4 { break }
        }
        #expect(kept == 4)
        app.close()
    }

    @Test func eventDropsNotesOnlyADrop() {
        let drops = EventDrops()
        let (stream, sink) = AsyncStream<Int>.makeStream(bufferingPolicy: .bufferingNewest(1))
        defer { withExtendedLifetime(stream) {} }
        drops.note(sink.yield(1))
        #expect(!drops.take())
        drops.note(sink.yield(2))
        #expect(drops.take())
        #expect(!drops.take())
    }
}
