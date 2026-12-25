/// How much of what is added may go before everything else: so many at once, and one more each second.
struct Share {
    private let most: Int
    private var left: Double
    private var counted: ContinuousClock.Instant?

    init(most: Int) { (self.most, left) = (most, Double(most)) }

    /// So many of `wanted` may.
    mutating func take(_ wanted: Int, at now: ContinuousClock.Instant = .now) -> Int {
        if let counted { left = min(Double(most), left + (now - counted) / .seconds(1)) }
        counted = now
        let taken = min(wanted, Int(left))
        left -= Double(taken)
        return taken
    }
}
