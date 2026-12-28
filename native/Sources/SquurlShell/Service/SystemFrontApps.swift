import AppKit
import SquurlCore
import Synchronization

/// The app in front, as the system says it. Nothing here needs a permission or shows the person
/// anything: which app comes in front is told to every app, and of the list of windows only what the
/// system gives to any app is read, whose they are and where they lie. Their titles, for which it would
/// want Screen Recording, are never asked for.
public final class SystemFrontApps: FrontApps {
    private let listener = Mutex<Listener?>(nil)

    public init() {}

    public func start(_ came: @escaping @Sendable (FrontApp?) -> Void) {
        // In the order of the calls, whichever thread they come from.
        DispatchQueue.main.async {
            MainActor.assumeIsolated {
                let new = Listener(came)
                self.listener.withLock { old -> Listener? in
                    defer { old = new }
                    return old
                }?.stop()
            }
        }
    }

    public func stop() {
        DispatchQueue.main.async {
            MainActor.assumeIsolated {
                self.listener.withLock { old -> Listener? in
                    defer { old = nil }
                    return old
                }?.stop()
            }
        }
    }

    public func clocks() -> Clocks { .system }

    public func surroundings(of app: FrontApp) -> Surroundings {
        let all =
            CGWindowListCopyWindowInfo(
                [.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID)
            as? [[CFString: Any]] ?? []
        let windows = all.compactMap { window -> CGRect? in
            guard window[kCGWindowOwnerPID] as? Int32 == app.process,
                window[kCGWindowLayer] as? Int == 0,
                let bounds = window[kCGWindowBounds] as? NSDictionary
            else { return nil }
            return CGRect(dictionaryRepresentation: bounds)
        }
        var displays: UInt32 = 0
        CGGetActiveDisplayList(0, nil, &displays)
        return Surroundings(windows: windows, displays: Int(displays))
    }

    public func idle() -> TimeInterval {
        guard let any = CGEventType(rawValue: ~0) else { return .infinity }
        return CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: any)
    }

    /// What the app that came in front counts as.
    enum Standing: Equatable {
        case app(FrontApp)
        /// In front, but never named.
        case unnamed
        /// The Mac's own screenshot tool: what it shows is the app before it.
        case passing
    }

    /// `isRegular`: it has a place in the Dock. What lies in the menu bar only comes over another app,
    /// and a screenshot may well be of that one; the lock screen, the login window and the screen saver
    /// have no place there either.
    static func standing(
        name: String?, bundle: String?, process: Int32, isRegular: Bool,
        own: (bundle: String?, process: Int32)
    ) -> Standing {
        if bundle == "com.apple.screencaptureui" { return .passing }
        guard isRegular, process != own.process, bundle == nil || bundle != own.bundle,
            bundle != "com.apple.loginwindow", let name
        else { return .unnamed }
        return .app(FrontApp(name: name, process: process))
    }

    @MainActor
    private final class Listener: NSObject {
        private let came: @Sendable (FrontApp?) -> Void
        private var tokens: [(NotificationCenter, any NSObjectProtocol)] = []
        /// Whether the screen is locked, or another person is at the Mac.
        private var isLocked = false
        private var isOther = false

        init(_ came: @escaping @Sendable (FrontApp?) -> Void) {
            self.came = came
            super.init()
            let workspace = NSWorkspace.shared.notificationCenter
            on(workspace, NSWorkspace.didActivateApplicationNotification) { _ in }
            on(workspace, NSWorkspace.sessionDidResignActiveNotification) { $0.isOther = true }
            on(workspace, NSWorkspace.sessionDidBecomeActiveNotification) { $0.isOther = false }
            // At once: to an app that is not in front the system else brings these when it is again.
            for (name, selector) in [
                ("com.apple.screenIsLocked", #selector(locked)),
                ("com.apple.screenIsUnlocked", #selector(unlocked)),
            ] {
                DistributedNotificationCenter.default().addObserver(
                    self, selector: selector, name: .init(name), object: nil,
                    suspensionBehavior: .deliverImmediately)
            }
            tell()
        }

        @objc private func locked() {
            isLocked = true
            tell()
        }

        @objc private func unlocked() {
            isLocked = false
            tell()
        }

        private func on(
            _ center: NotificationCenter, _ name: Notification.Name,
            _ change: @escaping @MainActor @Sendable (Listener) -> Void
        ) {
            let token = center.addObserver(forName: name, object: nil, queue: .main) {
                [weak self] _ in
                MainActor.assumeIsolated {
                    guard let self else { return }
                    change(self)
                    self.tell()
                }
            }
            tokens.append((center, token))
        }

        private func tell() {
            guard !isLocked, !isOther, let app = NSWorkspace.shared.frontmostApplication else {
                return came(nil)
            }
            let own = (Bundle.main.bundleIdentifier, ProcessInfo.processInfo.processIdentifier)
            switch SystemFrontApps.standing(
                name: app.localizedName, bundle: app.bundleIdentifier,
                process: app.processIdentifier, isRegular: app.activationPolicy == .regular,
                own: own)
            {
            case .app(let app): came(app)
            case .unnamed: came(nil)
            case .passing: break
            }
        }

        func stop() {
            for (center, token) in tokens { center.removeObserver(token) }
            tokens = []
            DistributedNotificationCenter.default().removeObserver(self)
        }
    }
}
