import AppKit

/// Asks macOS to leave the display on, and takes that back. Handed to the shell by the app a person
/// started (`ShellConfiguration.displayHolder`): a copy that runs a check has none, so that no check
/// keeps the display of the Mac it runs on from sleeping.
@MainActor
public protocol DisplayHolder: AnyObject, Sendable {
    func hold()
    func letGo()
}

/// The real one. macOS takes it back by itself when the app ends, however it ends.
public final class SystemDisplayHolder: DisplayHolder {
    private var activity: (any NSObjectProtocol)?

    public init() {}

    public func hold() {
        guard activity == nil else { return }
        activity = ProcessInfo.processInfo.beginActivity(
            options: .idleDisplaySleepDisabled, reason: "Presenting")
    }

    public func letGo() {
        if let activity { ProcessInfo.processInfo.endActivity(activity) }
        activity = nil
    }
}

/// Keeps the display on while a board is presented or a collection plays (`shell.presentingBoard`)
/// in a window that is there to be seen: not while it is closed or minimized, or Squurl is hidden.
@MainActor
final class PresentingDisplay {
    private let holder: (any DisplayHolder)?
    private var isHeld = false
    var isPresenting = false { didSet { look() } }
    var isWindowShown = false { didSet { look() } }

    init(holder: (any DisplayHolder)?) { self.holder = holder }

    private func look() {
        let wanted = isPresenting && isWindowShown
        guard wanted != isHeld else { return }
        isHeld = wanted
        if wanted { holder?.hold() } else { holder?.letGo() }
    }
}
