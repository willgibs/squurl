import Darwin
import Testing

@testable import SquurlShell

/// A termination signal reaches the main queue as an event; it no longer ends the process.
@MainActor @Suite(.serialized) struct TerminationSignalsTests {
    @Test func aSignalIsHeardNotFatal() async {
        var heard: [Int32] = []
        let signals = TerminationSignals { heard.append($0) }
        defer { signals.cancel() }
        kill(getpid(), SIGTERM)
        kill(getpid(), SIGINT)
        for _ in 0..<500 where heard.count < 2 { try? await Task.sleep(for: .milliseconds(10)) }
        #expect(Set(heard) == [SIGTERM, SIGINT])
    }

    /// `cancel` gives back the action the signal had before, not always the default.
    @Test func cancelGivesBackTheActionBefore() {
        func raw(_ action: sig_t?) -> Int { unsafeBitCast(action, to: Int.self) }
        let before = signal(SIGUSR1, SIG_IGN)
        defer { signal(SIGUSR1, before) }
        let signals = TerminationSignals([SIGUSR1]) { _ in }
        signals.cancel()
        #expect(raw(signal(SIGUSR1, SIG_IGN)) == raw(SIG_IGN))
    }
}
