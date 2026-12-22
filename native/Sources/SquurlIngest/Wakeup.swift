import Foundation
import Synchronization

/// Lets loops sleep until there is something for them to do, so that one with nothing to do costs
/// nothing. A loop reads `count`, looks for work, and with none sleeps by `wait(after:)`: a wake
/// that came between the look and the sleep is then never lost, however many loops share it.
package final class Wakeup: Sendable {
    private struct State {
        var count = 0
        var waiters: [Int: (CheckedContinuation<Void, Never>, Task<Void, Never>?)] = [:]
        var next = 0
    }

    private let state = Mutex(State())

    package init() {}

    /// How many wakes there have been.
    package var count: Int { state.withLock { $0.count } }

    /// Ends every wait. Quick, and safe from any thread.
    package func wake() {
        let all = state.withLock { state in
            state.count += 1
            defer { state.waiters = [:] }
            return state.waiters.values
        }
        for (waiter, timer) in all {
            timer?.cancel()
            waiter.resume()
        }
    }

    /// Sleeps until there has been a wake after the first `count`, until `limit` has passed (nil:
    /// for as long as it takes), or until the task is cancelled.
    package func wait(after count: Int, atMost limit: Duration? = nil) async {
        let id = state.withLock { state in
            state.next += 1
            return state.next
        }
        await withTaskCancellationHandler {
            await withCheckedContinuation { waiter in
                let sleeps = state.withLock { state in
                    guard state.count == count, !Task.isCancelled else { return false }
                    // Made under the lock: a timer that ends at once finds its waiter here.
                    let timer = limit.map { limit in
                        Task { [weak self] in
                            try? await Task.sleep(for: limit)
                            if !Task.isCancelled { self?.release(id) }
                        }
                    }
                    state.waiters[id] = (waiter, timer)
                    return true
                }
                if !sleeps { waiter.resume() }
            }
        } onCancel: {
            release(id)
        }
    }

    private func release(_ id: Int) {
        guard let (waiter, timer) = state.withLock({ $0.waiters.removeValue(forKey: id) }) else {
            return
        }
        timer?.cancel()
        waiter.resume()
    }
}

/// Wakes whoever waits whenever macOS says that Low Power Mode or the thermal state changed, for as
/// long as this is held: work paused for either goes on without asking again and again.
package final class MachineWatch: Sendable {
    private nonisolated(unsafe) let observers: [any NSObjectProtocol]

    package init(_ wakeup: Wakeup) {
        // macOS tells of the thermal state's changes only a process that has asked for it.
        _ = ProcessInfo.processInfo.thermalState
        observers = [
            ProcessInfo.thermalStateDidChangeNotification, .NSProcessInfoPowerStateDidChange,
        ].map { name in
            NotificationCenter.default.addObserver(forName: name, object: nil, queue: nil) { _ in
                wakeup.wake()
            }
        }
    }

    deinit { for observer in observers { NotificationCenter.default.removeObserver(observer) } }
}
