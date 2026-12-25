import Foundation
import Synchronization

/// Background services that live on a core (the Inbox importer). `Core.stop()` stops them
/// first, before ingest, while the store is still open.
final class CoreServices: Sendable {
    private let stops = Mutex<[UUID: @Sendable () async -> Void]>([:])

    /// Registers a service's stop; returns the token to unregister it with.
    func add(_ stop: @escaping @Sendable () async -> Void) -> UUID {
        let token = UUID()
        stops.withLock { $0[token] = stop }
        return token
    }

    func remove(_ token: UUID) { _ = stops.withLock { $0.removeValue(forKey: token) } }

    /// Stops every service, one after another.
    func stopAll() async {
        let all = stops.withLock { stops in
            defer { stops.removeAll() }
            return Array(stops.values)
        }
        for stop in all { await stop() }
    }
}

/// A first-come, first-served async lock: one holder at a time, awaiting rather than blocking.
package final class AsyncGate: Sendable {
    private struct State {
        var busy = false
        var waiters: [CheckedContinuation<Void, Never>] = []
    }
    private let state = Mutex(State())

    package init() {}

    package func acquire() async {
        await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
            let proceed = state.withLock { state in
                if state.busy {
                    state.waiters.append(continuation)
                    return false
                }
                state.busy = true
                return true
            }
            if proceed { continuation.resume() }
        }
    }

    package func release() {
        let next = state.withLock { state -> CheckedContinuation<Void, Never>? in
            if state.waiters.isEmpty {
                state.busy = false
                return nil
            }
            return state.waiters.removeFirst()
        }
        next?.resume()
    }
}
