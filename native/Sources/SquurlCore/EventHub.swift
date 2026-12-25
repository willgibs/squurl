import Foundation
import Synchronization

/// Tells everybody who listens, each through a bounded stream of its own. An `AsyncStream` that
/// several read gives each event to one of them only, and is over for all once one has stopped.
public final class EventHub<Event: Sendable>: Sendable {
    /// One who listens, until the task that reads `stream` is cancelled or the hub is finished.
    public struct Listener: Sendable {
        public let stream: AsyncStream<Event>
        /// Noted when an event was dropped that had not been taken in time.
        public let drops: EventDrops
    }

    private struct Ear {
        var sink: AsyncStream<Event>.Continuation
        var drops: EventDrops
    }

    private struct State {
        var ears: [UUID: Ear] = [:]
        var first: Listener?
        var isFinished = false
    }

    private let limit: Int
    private let state = Mutex(State())

    /// `limit`: how many events are kept for one who does not take them.
    public init(limit: Int) {
        self.limit = limit
        let first = add()
        state.withLock { $0.first = first }
    }

    /// A stream of what is sent from here on. The first who listens also gets what was sent before.
    public func listen() -> Listener {
        let first = state.withLock { state in
            defer { state.first = nil }
            return state.first
        }
        return first ?? add()
    }

    /// Returns at once. Events that one thread sends arrive in their order.
    public func send(_ event: Event) {
        for ear in ears { ear.drops.note(ear.sink.yield(event)) }
    }

    /// Notes for everybody that events were lost before they came here.
    public func noteLoss() { for ear in ears { ear.drops.note() } }

    /// Ends every stream, once what is in it has been taken.
    public func finish() {
        let ears = state.withLock { state in
            state.isFinished = true
            defer { state.ears = [:] }
            return Array(state.ears.values)
        }
        for ear in ears { ear.sink.finish() }
    }

    private var ears: [Ear] { state.withLock { Array($0.ears.values) } }

    private func add() -> Listener {
        let (stream, sink) = AsyncStream.makeStream(
            of: Event.self, bufferingPolicy: .bufferingNewest(limit))
        let (id, drops) = (UUID(), EventDrops())
        sink.onTermination = { [weak self] _ in
            _ = self?.state.withLock { $0.ears.removeValue(forKey: id) }
        }
        let isFinished = state.withLock { state in
            if !state.isFinished { state.ears[id] = Ear(sink: sink, drops: drops) }
            return state.isFinished
        }
        if isFinished { sink.finish() }
        return Listener(stream: stream, drops: drops)
    }
}
