import Foundation
import Testing

@testable import SquurlShell

/// The line in the smoke run's report that says where the time to the first screen went.
@MainActor @Suite struct FirstScreenTimesTests {
    private func page(startedAgo ms: Double) -> FirstScreenTimes.Page {
        .init(
            origin: Date.now.timeIntervalSince1970 * 1000 - ms, ran: 40, committed: 90, frame: 95)
    }

    @Test func everyStepIsCountedFromThePagesOwnStart() async throws {
        let times = FirstScreenTimes()
        times.load()
        try await Task.sleep(for: .milliseconds(60))
        times.file("index.html")()
        times.file("index-abc.js")()
        times.request("shell.info", "{}")()
        times.request("core.request", #"{"id":"1","command":"library.info","params":{}}"#)()
        times.request("shell.firstFrame", #"{"screen":"welcome"}"#)()
        // Whatever the page asks for after it has drawn is not part of it.
        times.request("core.request", #"{"id":"2","command":"tags.list"}"#)()
        #expect(times.files.map(\.name) == ["index.html", "index-abc.js"])
        #expect(times.requests.map(\.name) == ["shell.info", "library.info", "shell.firstFrame"])
        let line = times.line(page(startedAgo: 30))
        #expect(line.hasPrefix("the app asks for the page -"))
        #expect(line.contains("the page starts 0, "))
        #expect(line.contains("has run 40, "))
        #expect(line.contains("the first screen is in the page 90, its frame 95, "))
        #expect(!line.contains("?"))
    }

    @Test func aStepThatNeverCameIsAQuestionMark() {
        let line = FirstScreenTimes().line(
            .init(origin: 0, ran: 40, committed: nil, frame: nil))
        #expect(line.contains("the core is asked ?, gives its first answer ?, "))
        #expect(line.hasSuffix("the next, and the app is told ? ms"))
    }
}
