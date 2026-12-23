import AppKit
import Synchronization

/// Whether a person is working in Squurl right now: it is the app in front and they touched the
/// Mac within the last minute. What can wait, such as reading the PDFs a library already had, waits
/// for that to be over. Asks the system how long ago the last key or movement was, and nothing
/// about what it was.
final class PersonAtWork: Sendable {
    static let shared = PersonAtWork()

    static let minute: TimeInterval = 60
    private let inFront = Mutex(false)

    private init() {
        for (name, front) in [
            (NSApplication.didBecomeActiveNotification, true),
            (NSApplication.didResignActiveNotification, false),
        ] {
            // Kept for as long as the app runs.
            _ = NotificationCenter.default.addObserver(forName: name, object: nil, queue: nil) {
                [weak self] _ in self?.inFront.withLock { $0 = front }
            }
        }
        Task { @MainActor in
            let active = NSApplication.shared.isActive
            if active { inFront.withLock { $0 = true } }
        }
    }

    var isAtWork: Bool {
        guard inFront.withLock({ $0 }), let any = CGEventType(rawValue: ~0) else { return false }
        return CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: any)
            < Self.minute
    }
}
