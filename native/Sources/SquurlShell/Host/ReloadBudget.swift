import Foundation

/// How often the shell reloads the interface by itself after the web content process ends. A
/// page that keeps crashing WebKit would otherwise loop forever; past the budget the host stops
/// and asks the user instead.
public struct ReloadBudget: Equatable, Sendable {
    public static let maxReloads = 3
    public static let window: TimeInterval = 30

    /// When the automatic reloads still inside the window happened.
    private var reloads: [TimeInterval] = []

    public init() {}

    /// Records a crash at `now` (seconds on a monotonic clock) and says whether to reload. Only
    /// reloads that happened count, so refused crashes do not push the next try further out.
    public mutating func allowsReload(at now: TimeInterval) -> Bool {
        reloads.removeAll { now - $0 >= Self.window }
        guard reloads.count < Self.maxReloads else { return false }
        reloads.append(now)
        return true
    }
}
