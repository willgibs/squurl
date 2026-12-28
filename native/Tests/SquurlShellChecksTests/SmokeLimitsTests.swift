import Foundation
import Testing

@testable import SquurlShellChecks

/// A slow smoke run must end on the check that timed out, so each limit is larger than the
/// ones inside it: the inner waits, then the app's watchdog, then smoke.sh's outer kill.
@Suite struct SmokeLimitsTests {
    @Test func everyLimitIsLargerThanTheOnesInsideIt() throws {
        let ceiling = ShellSmoke.ceilingMilliseconds / 1000
        // Three page waits, ingest, the media card, the native-to-page event, a video that moves, the
        // service and the library's disk.
        #expect(
            ShellSmoke.worstCaseSeconds
                == 5 * ceiling + ShellSmoke.ingestSeconds + ShellSmoke.movingSeconds
                + ShellSmoke.boardPictureSeconds
                + ServiceSmoke.worstCaseSeconds + ShellSmoke.diskSeconds
                + ShellSmoke.anotherSeconds)
        #expect(ShellSmoke.watchdogSeconds > ShellSmoke.worstCaseSeconds)

        let script = URL(filePath: #filePath).deletingLastPathComponent()
            .appending(path: "../../App/scripts/smoke.sh").standardized
        let text = try String(contentsOf: script, encoding: .utf8)
        let line = try #require(
            text.split(separator: "\n").first { $0.hasPrefix("limit=") })
        let outer = try #require(Int(line.dropFirst("limit=".count)))
        #expect(outer > ShellSmoke.watchdogSeconds)
    }
}
