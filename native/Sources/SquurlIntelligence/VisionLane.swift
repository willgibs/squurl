import Foundation
import Synchronization

/// Every Vision request in the process runs through here, one at a time. Two crashes on 30
/// November were inside Vision's own task finishing a text recognition while others ran
/// (pull request 80); running one at a time is the requirement that came out of it.
///
/// A request that outlives its caller's time limit keeps the lane until Vision really returns,
/// so a stalled request delays the next one rather than running beside it.
public enum VisionLane {
    static let shared = SerialLane()

    /// Runs `work` alone among every Vision request of the process.
    static func run<T: Sendable>(_ work: () async throws -> T) async throws -> T {
        try await shared.run(work)
    }

    /// How many requests ran, and the most that ever ran at once (never more than 1).
    public static var statistics: (completed: Int, peak: Int) { shared.statistics }
}

/// A FIFO lane of width one. Waiting is not cancellable (Vision work is short and a waiter
/// that was cancelled leaves as soon as its turn comes), which keeps the bookkeeping simple.
final class SerialLane: Sendable {
    private struct State {
        var busy = false
        var waiters: [CheckedContinuation<Void, Never>] = []
        var running = 0
        var peak = 0
        var completed = 0
    }

    private let state = Mutex(State())

    var statistics: (completed: Int, peak: Int) {
        state.withLock { ($0.completed, $0.peak) }
    }

    func run<T: Sendable>(_ work: () async throws -> T) async throws -> T {
        await acquire()
        defer { release() }
        try Task.checkCancellation()
        state.withLock {
            $0.running += 1
            $0.peak = max($0.peak, $0.running)
        }
        defer {
            state.withLock {
                $0.running -= 1
                $0.completed += 1
            }
        }
        return try await work()
    }

    private func acquire() async {
        await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
            let now = state.withLock { s -> Bool in
                if s.busy {
                    s.waiters.append(continuation)
                    return false
                }
                s.busy = true
                return true
            }
            if now { continuation.resume() }
        }
    }

    private func release() {
        let next = state.withLock { s -> CheckedContinuation<Void, Never>? in
            if s.waiters.isEmpty {
                s.busy = false
                return nil
            }
            return s.waiters.removeFirst()
        }
        next?.resume()
    }
}
