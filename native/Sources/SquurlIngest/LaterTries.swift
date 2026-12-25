import SquurlModels

/// When the steps that had no time are tried again, one after another, and which had it for no reason
/// but themselves. While one that is tried passes, the Mac has time, and the next follows at once; when
/// one does not, all wait, longer each time.
///
/// Nothing here is a verdict on a file whose decoder or helper was only slow with all the others: a
/// strike is what one gets that failed by itself, or had no time on a Mac that has it
/// (`IngestConfiguration.hasTime`). That others were made meanwhile says little: a small picture passes
/// on a busy Mac where a heavy one does not.
struct LaterTries {
    private struct Tried {
        /// The how manieth try this was.
        var at: Int
        var strikes = 0

        var isOver: Bool { strikes >= strikesMax }
    }

    static let strikesMax = 3

    /// How long all wait after the first that had no time, after the second in a row and so on; the
    /// last repeats.
    let pauses: [Duration]
    /// How long the next waits after one that passed.
    let gap: Duration
    private var failedInARow = 0
    private var hasPassed = false
    /// The one that is tried now, until it is known whether it had time.
    var trying: ItemID?
    private var tries = 0
    private var tried: [ItemID: Tried] = [:]

    init(pauses: [Duration], gap: Duration) {
        self.pauses = pauses.isEmpty ? [.seconds(60)] : pauses
        self.gap = gap
    }

    var firstPause: Duration { pauses[0] }

    var pause: Duration {
        hasPassed ? gap : pauses[min(max(0, failedInARow - 1), pauses.count - 1)]
    }

    /// Those that had their turn, the one that waits longest since first.
    var order: [ItemID] {
        tried.filter { !$0.value.isOver }.sorted { $0.value.at < $1.value.at }.map(\.key)
    }

    /// Those that are left alone until the next start.
    var over: [ItemID] { tried.filter(\.value.isOver).map(\.key) }

    /// A step made something, or it is known what the file is. `isLater`: it was one of these tries.
    mutating func made(_ id: ItemID, isLater: Bool) {
        tried[id] = nil
        if isLater { (hasPassed, failedInARow) = (true, 0) }
        ends(id)
    }

    private mutating func ends(_ id: ItemID) {
        if trying == id { trying = nil }
    }

    /// A step had no time at any of its first tries.
    mutating func begins(_ id: ItemID) { tried[id] = nil }

    /// It is not to be tried again in this run.
    mutating func leaves(_ id: ItemID) {
        tries += 1
        tried[id] = Tried(at: tries, strikes: Self.strikesMax)
        ends(id)
    }

    /// A later try came to nothing either. Answers whether that was the last in this run.
    mutating func failed(_ id: ItemID, isStrike: Bool) -> Bool {
        tries += 1
        hasPassed = false
        failedInARow += 1
        ends(id)
        var one = tried[id] ?? Tried(at: tries)
        one.at = tries
        if isStrike { one.strikes += 1 }
        tried[id] = one
        return one.isOver
    }
}
