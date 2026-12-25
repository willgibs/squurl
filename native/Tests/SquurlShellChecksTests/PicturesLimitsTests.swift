import Foundation
import Testing

@testable import SquurlShellChecks

/// A picture run that cannot reach something ends by itself, with its contact sheets and the names of
/// what it left out: each limit leaves room for the ones inside it, and the last is the script's.
@MainActor @Suite struct PicturesLimitsTests {
    @Test func everyLimitIsLargerThanTheOnesInsideIt() throws {
        // The last state begins just before the walk's end, waits for the window, is drawn, loads the
        // page again, and is drawn once more; then come the sheets.
        let lastState = ShellPictures.unseenSeconds + 3 * ShellPictures.stateSeconds
        #expect(ShellPictures.walkSeconds + lastState < ShellPictures.watchdogSeconds)

        let script = URL(filePath: #filePath).deletingLastPathComponent()
            .appending(path: "../../App/scripts/pictures.sh").standardized
        let text = try String(contentsOf: script, encoding: .utf8)
        let steps = try #require(text.firstMatch(of: /seq 1 (\d+)/).flatMap { Int($0.1) })
        #expect(text.contains("sleep 0.5"))
        #expect(steps / 2 > ShellPictures.watchdogSeconds)
    }

    /// The run fails on what has no picture, and its last line has to say it to a person.
    @Test func whatHasNoPictureIsNamed() {
        let undrawn = [
            (state: "focus-details", name: "focus-details-light-narrow"),
            (state: "sort", name: "sort-light-narrow"),
            (state: "focus-details", name: "focus-details-dark-wide"),
        ]
        #expect(ShellPictures.named(undrawn) == "focus-details (2 pictures), sort-light-narrow")
    }

    @Test func workThatNeverEndsIsLeft() async throws {
        await #expect(throws: ShellPictures.Late.self) {
            try await ShellPictures.inTime(.now + .milliseconds(50)) {
                await withUnsafeContinuation { (_: UnsafeContinuation<Void, Never>) in }
            }
        }
        #expect(try await ShellPictures.inTime(.now + .seconds(60)) { 7 } == 7)
        await #expect(throws: CancellationError.self) {
            try await ShellPictures.inTime(.now + .seconds(60)) { throw CancellationError() }
        }
    }
}
