import SquurlModels

/// When the steps that had no time are tried again, one after another, and which had it for no reason
/// but themselves. While one that is tried passes, the Mac has time, and the next follows at once; when
/// one does not, all wait, longer each time.
///
/// Nothing here is a verdict on a file whose decoder or helper was only slow with all the others: a
/// strike is what one gets that had no time while others had.
struct LaterTries {
    private struct Tried {
        /// The how manieth try this was, and how many steps had been done by then.
        var at: Int
        var done: Int
        var strikes = 0
    }

    static let strikesMax = 3

    /// How long all wait after the first that had no time, after the second in a row and so on; the
    /// last repeats.
    let pauses: [Duration]
    /// How long the next waits after one that passed.
    let gap: Duration
    private var failedInARow = 0
    private var hasPassed = false
    /// Of these tries, how many ended, either way.
    private(set) var ended = 0
    private var tries = 0
    /// Steps of all items that made something.
    private var done = 0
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
        tried.filter { $0.value.strikes < Self.strikesMax }.sorted { $0.value.at < $1.value.at }
            .map(\.key)
    }

    /// Those that are left alone until the next start.
    var over: [ItemID] {
        tried.filter { $0.value.strikes >= Self.strikesMax }.map(\.key)
    }

    /// A step made something. `isLater`: it was one of these tries.
    mutating func made(_ id: ItemID, isLater: Bool) {
        done += 1
        tried[id] = nil
        if isLater { (hasPassed, failedInARow, ended) = (true, 0, ended + 1) }
    }

    /// A step had no time at any of its first tries.
    mutating func begins(_ id: ItemID) { tried[id] = nil }

    /// It is not to be tried again in this run.
    mutating func leaves(_ id: ItemID) {
        tries += 1
        ended += 1
        tried[id] = Tried(at: tries, done: done, strikes: Self.strikesMax)
    }

    /// A later try had none either. Answers whether that was the last in this run.
    mutating func failed(_ id: ItemID) -> Bool {
        tries += 1
        ended += 1
        hasPassed = false
        failedInARow += 1
        var one = tried[id] ?? Tried(at: tries, done: done)
        if done > one.done { one.strikes += 1 }
        (one.at, one.done) = (tries, done)
        tried[id] = one
        return one.strikes >= Self.strikesMax
    }
}
