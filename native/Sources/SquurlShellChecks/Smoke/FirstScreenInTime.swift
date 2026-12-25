import Foundation

/// Whether the page's own part of the launch, from its start to its first screen, was in time.
///
/// Where the Mac has graphics of its own, all of it is held to the limit, as a person waits for all of
/// it. On a virtual Mac the last step says nothing of the page: its first screen has a frame, and the
/// page is then held up in the drawing, until the graphics of the Mac around it have done theirs. That
/// takes 50 ms at one launch and a second at the next, of the same build on the same Mac. So there the
/// limit holds for the first screen's frame, which is the page's own work, and the wait after it has a
/// bound of its own, by which a page that hangs is still found.
///
/// What cannot be read, the graphics' name or the frame, is held to the first rule. What the second
/// one gives up: a first screen that has become slow to paint shows only where the first one holds, so
/// a pass on a Mac with graphics of its own is needed for that.
enum FirstScreenInTime {
    /// The longest wait for virtual graphics after the frame, in ms.
    static let longestWait: Double = 2000

    struct Verdict: Equatable {
        var ok: Bool
        var line: String
    }

    /// `own` and `frame` in ms from the page's start: when it said it had drawn, and the first screen's
    /// frame. `graphics` is the name of the Metal device.
    static func judge(own: Double?, frame: Double?, graphics: String?, limit: Double) -> Verdict {
        let named = "; graphics: " + (graphics ?? "unknown")
        guard let own else {
            return Verdict(ok: false, line: "the page's own part unknown" + named)
        }
        let part = "the page's own part \(Int(own)) ms"
        guard let graphics, isVirtual(graphics), let frame, (0...own).contains(frame) else {
            return Verdict(ok: own <= limit, line: part + ", at most \(Int(limit))" + named)
        }
        let wait = own - frame
        return Verdict(
            ok: frame <= limit && wait <= longestWait,
            line: part
                + ", of which its first screen's frame \(Int(frame)), at most \(Int(limit)), "
                + "and a wait for virtual graphics \(Int(wait)), at most \(Int(longestWait))"
                + named)
    }

    /// "Apple Paravirtual device".
    static func isVirtual(_ graphics: String) -> Bool {
        graphics.range(of: "paravirt", options: .caseInsensitive) != nil
    }
}
