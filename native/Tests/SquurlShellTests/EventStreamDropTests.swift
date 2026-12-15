import Foundation
import SquurlModels
import Testing

@testable import SquurlCore
@testable import SquurlShell

/// Either stream that feeds the page (the app session's core events, the service's own) is
/// bounded. When one dropped events while the main thread stalled, the forwarder marks the
/// bridge's queue as missed before the next event from it, so the page gets one
/// `core.reconnected` and reads again, as on the bridge's own overflow.
@MainActor @Suite(.serialized) struct EventStreamDropTests {
    nonisolated static func event(_ n: Int) -> API.Event {
        .analysisReady(
            API.AnalysisReadyEvent(
                at: Date(timeIntervalSince1970: Double(n)), itemIds: [], truncated: false))
    }

    /// A queue the forwarder feeds, drained once at the end.
    final class Queue {
        var queue = BridgeEventQueue()
        func batch() throws -> [String] {
            let next = queue.drain()
            let drained = try #require(next)
            let pairs = try #require(
                try JSONSerialization.jsonObject(with: Data(drained.utf8)) as? [[String]])
            return pairs.map { $0[0] }
        }
    }

    /// The service's stream, fed by `AppService.post` with its buffer lowered, then drained.
    func serviceBatch(posting count: Int, buffer: Int) async throws -> [String] {
        let (events, sink) = AsyncStream<Data>.makeStream(bufferingPolicy: .bufferingNewest(buffer))
        let drops = EventDrops()
        for n in 0..<count { AppService.post(Self.event(n), to: sink, drops: drops) }
        sink.finish()
        let target = Queue()
        await CoreConnection.forward(
            events, dropped: { drops.take() },
            { target.queue.append($0, payload: $1) }, { target.queue.markMissed() })
        return try target.batch()
    }

    @Test func aDropOnTheServiceStreamStartsTheBatchWithOneNotice() async throws {
        let dropped = try await serviceBatch(posting: 7, buffer: 4)
        #expect(dropped.first == BridgeEventQueue.missedEvent)
        #expect(dropped.filter { $0 == BridgeEventQueue.missedEvent }.count == 1)
        let whole = try await serviceBatch(posting: 4, buffer: 4)
        #expect(whole == Array(repeating: CoreConnection.eventName, count: 4))
    }

    /// The app session's stream, with the core's buffer lowered: events raised while the
    /// forwarder does not drain, then drained.
    func sessionRecord(raising count: Int, buffer: Int) async throws -> [String] {
        let (library, folder) = try await temporaryLibrary()
        defer { try? FileManager.default.removeItem(at: folder) }
        library.core.sessionEventBuffer.withLock { $0 = buffer }
        let session = try await library.openAppSession()
        let connection = CoreConnection(session: Task { session })
        for n in 0..<count { library.core.broadcast(Self.event(n)) }
        let received = EventSink()
        let forward = connection.forwardEvents(
            { name, payload in received.append(name, payload) },
            missed: { received.append(BridgeEventQueue.missedEvent, "null") })
        let kept = min(count, buffer)
        let end = ContinuousClock.now + .seconds(30)
        while received.all.filter({ $0.0 == CoreConnection.eventName }).count < kept,
            ContinuousClock.now < end
        {
            try await Task.sleep(for: .milliseconds(10))
        }
        forward.cancel()
        await library.close()
        return received.all.map(\.0)
    }

    @Test func aDropOnTheSessionStreamIsMarkedBeforeItsNextEvent() async throws {
        let dropped = try await sessionRecord(raising: 7, buffer: 4)
        #expect(dropped.first == BridgeEventQueue.missedEvent)
        #expect(dropped.filter { $0 == BridgeEventQueue.missedEvent }.count == 1)
        let whole = try await sessionRecord(raising: 3, buffer: 4)
        #expect(!whole.contains(BridgeEventQueue.missedEvent))
        #expect(whole.count == 3)
    }

    @Test func markingMissedDropsTheWaitingCoreEventsAndSendsOneNotice() throws {
        var queue = BridgeEventQueue()
        queue.append(CoreConnection.eventName, payload: "1")
        queue.append("shell.other", payload: "null")
        queue.markMissed()
        queue.append(CoreConnection.eventName, payload: "2")
        let next = queue.drain()
        let drained = try #require(next)
        let names = try #require(
            try JSONSerialization.jsonObject(with: Data(drained.utf8)) as? [[String]]
        ).map { $0[0] }
        #expect(names == [BridgeEventQueue.missedEvent, "shell.other"])
        #expect(queue.drain() == nil)
    }
}
