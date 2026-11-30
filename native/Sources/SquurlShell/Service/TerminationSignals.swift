import Darwin
import Dispatch

/// Catches SIGTERM and SIGINT (a logout, `kill`, an updater) so the app quits as on a normal quit,
/// stopping the server and removing the socket, instead of dying where it stands. The signal's
/// default action is ignored and a dispatch source reports it on the main queue: nothing runs
/// inside a raw signal handler. SIGKILL cannot be caught; launch copes with what it leaves.
@MainActor public final class TerminationSignals {
    public static let watched: [Int32] = [SIGTERM, SIGINT]

    private var sources: [any DispatchSourceSignal] = []
    /// Each signal's action before this took it over, given back by `cancel`.
    private var previous: [(Int32, sig_t?)] = []

    /// `onSignal` runs on the main queue once for each signal delivered.
    public init(_ numbers: [Int32] = watched, onSignal: @escaping @MainActor (Int32) -> Void) {
        for number in numbers {
            previous.append((number, signal(number, SIG_IGN)))
            let source = DispatchSource.makeSignalSource(signal: number, queue: .main)
            source.setEventHandler {
                MainActor.assumeIsolated { onSignal(number) }
            }
            source.resume()
            sources.append(source)
        }
    }

    /// Stops watching and gives each signal the action it had before.
    public func cancel() {
        for source in sources { source.cancel() }
        sources = []
        for (number, action) in previous { signal(number, action) }
        previous = []
    }
}
