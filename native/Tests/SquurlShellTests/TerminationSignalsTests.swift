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
}
