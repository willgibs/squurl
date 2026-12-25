import Testing

@testable import SquurlShellChecks

/// When smoke takes the page's start for too slow: by all of it on a Mac with graphics of its own, and
/// without the wait for the graphics on a virtual one.
@Suite struct FirstScreenInTimeTests {
    private let virtual = "Apple Paravirtual device"
    private let real = "Apple M3 Max"

    private func judge(_ own: Double?, frame: Double?, _ graphics: String?)
        -> FirstScreenInTime.Verdict
    {
        FirstScreenInTime.judge(own: own, frame: frame, graphics: graphics, limit: 2000)
    }

    @Test func withGraphicsOfItsOwnAllOfItCounts() {
        #expect(judge(600, frame: 590, real).ok)
        #expect(judge(2000, frame: 1990, real).ok)
        #expect(!judge(2001, frame: 1990, real).ok)
        let slow = judge(2044, frame: 1224, real)
        #expect(!slow.ok, "a wait after the frame is the page's there")
        #expect(slow.line == "the page's own part 2044 ms, at most 2000; graphics: Apple M3 Max")
    }

    @Test func onAVirtualMacALongWaitIsSaidAndDoesNotCount() {
        for (own, frame) in [(2044, 1224), (2104, 1365), (2765, 1681), (2276, 1371)] {
            #expect(judge(Double(own), frame: Double(frame), virtual).ok)
        }
        #expect(
            judge(2765, frame: 1681, virtual).line
                == "the page's own part 2765 ms, of which its first screen's frame 1681, at most "
                + "2000, and a wait for virtual graphics 1084, at most 2000; graphics: "
                + "Apple Paravirtual device")
        #expect(judge(700, frame: 660, virtual).ok)
    }

    @Test func onAVirtualMacASlowPageOrOneThatHangsIsFound() {
        #expect(!judge(2050, frame: 2001, virtual).ok)
        #expect(judge(4000, frame: 2000, virtual).ok)
        #expect(!judge(4001, frame: 2000, virtual).ok)
        #expect(!judge(2700, frame: 600, virtual).ok)
    }

    /// Without the name or the frame nobody can say what the wait was for.
    @Test func whatCannotBeReadIsHeldToAllOfIt() {
        for graphics in [nil, "", "Some device", "Virtual"] {
            #expect(!judge(2044, frame: 1224, graphics).ok)
            #expect(judge(1900, frame: 1224, graphics).ok)
        }
        for frame in [nil, -5, 2100, Double.nan] {
            #expect(!judge(2044, frame: frame, virtual).ok)
            #expect(judge(1900, frame: frame, virtual).ok)
        }
        #expect(judge(2044, frame: 1224, nil).line.hasSuffix("at most 2000; graphics: unknown"))
        for graphics in [real, virtual, nil] {
            #expect(!judge(nil, frame: 300, graphics).ok)
        }
    }
}
