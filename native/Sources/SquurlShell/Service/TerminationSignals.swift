import Darwin
import Dispatch

/// Catches SIGTERM and SIGINT (a logout, `kill`, an updater) so the app quits as on a normal quit,
/// stopping the server and removing the socket, instead of dying where it stands. The signal's
/// default action is ignored and a dispatch source reports it on the main queue: nothing runs
/// inside a raw signal handler. SIGKILL cannot be caught; launch copes with what it leaves.
@MainActor public final class TerminationSignals {
    public static let watched: [Int32] = [SIGTERM, SIGINT]

    private var sources: [any DispatchSourceSignal] = []
    private let numbers: [Int32]

    /// `onSignal` runs on the main queue once for each signal delivered.
    public init(_ numbers: [Int32] = watched, onSignal: @escaping @MainActor (Int32) -> Void) {
        self.numbers = numbers
        for number in numbers {
            signal(number, SIG_IGN)
            let source = DispatchSource.makeSignalSource(signal: number, queue: .main)
            source.setEventHandler {
                MainActor.assumeIsolated { onSignal(number) }
            }
            source.resume()
            sources.append(source)
        }
    }

    /// Stops watching and gives each signal its default action back.
    public func cancel() {
        for source in sources { source.cancel() }
        sources = []
        for number in numbers { signal(number, SIG_DFL) }
    }
}
