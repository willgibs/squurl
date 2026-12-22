import SquurlModels
import Synchronization

/// Gathers items for an event that names many: sent when 1000 have come or a quarter second after
/// the first, whatever comes next and however long it takes to come. Each item is named once, with
/// the details noted since the last event.
final class Gathering<Detail: Hashable & Sendable>: Sendable {
    /// The most items one event may name.
    static var most: Int { 1000 }

    private struct State {
        var ids: [ItemID] = []
        var seen = Set<ItemID>()
        var details = Set<Detail>()
        /// Counts the events sent, so that a timer knows whether what it was set for has gone.
        var turn = 0
    }

    private let state = Mutex(State())
    private let time: Duration
    private let send: @Sendable (_ ids: [ItemID], _ details: Set<Detail>) -> Void

    /// `send` gets more than `most` items only from a caller that notes as many in one go. It is
    /// called in the order things were noted, so it must only hand the event on. `time` is how long
    /// the first may wait for others.
    init(
        time: Duration = .milliseconds(250),
        send: @escaping @Sendable (_ ids: [ItemID], _ details: Set<Detail>) -> Void
    ) {
        self.time = time
        self.send = send
    }

    func note(_ id: ItemID, _ detail: Detail? = nil) {
        state.withLock { state in
            let first = state.ids.isEmpty
            Self.add([id], detail, to: &state)
            if state.ids.count >= Self.most { return flush(&state) }
            guard first else { return }
            let turn = state.turn
            Task { [weak self, time] in
                try? await Task.sleep(for: time)
                self?.flush(turn: turn)
            }
        }
    }

    /// Notes `ids` and sends all that has gathered now.
    func sendNow(with ids: [ItemID] = [], _ detail: Detail? = nil) {
        state.withLock { state in
            if !ids.isEmpty { Self.add(ids, detail, to: &state) }
            flush(&state)
        }
    }

    /// Sends what has gathered, then `ids` in an event of their own, now.
    func sendNow(apart ids: [ItemID]) {
        state.withLock { state in
            flush(&state)
            Self.add(ids, nil, to: &state)
            flush(&state)
        }
    }

    private static func add(_ ids: [ItemID], _ detail: Detail?, to state: inout State) {
        for id in ids where state.seen.insert(id).inserted { state.ids.append(id) }
        if let detail { state.details.insert(detail) }
    }

    private func flush(turn: Int) {
        state.withLock { state in if state.turn == turn { flush(&state) } }
    }

    private func flush(_ state: inout State) {
        guard !state.ids.isEmpty else { return }
        send(state.ids, state.details)
        state = State(turn: state.turn + 1)
    }
}
