import AppKit

/// The appearance the person chose in Settings → General: the whole app's, every window, menu
/// and panel, or the system's again.
enum AppAppearance: String, Sendable {
    case light, dark, system

    /// What the app is given: `nil` hands the choice back to macOS.
    var appearance: NSAppearance? {
        switch self {
        case .light: NSAppearance(named: .aqua)
        case .dark: NSAppearance(named: .darkAqua)
        case .system: nil
        }
    }

    /// Gives the choice to the whole app: what `shell.setAppearance` does, and what the launch
    /// does with the remembered one before the window is made (`ShellHost.makeWindow`).
    @MainActor func applyToApp() {
        NSApplication.shared.appearance = appearance
    }

    /// The whole app's appearance now, as one of the three.
    @MainActor static var ofApp: AppAppearance {
        switch NSApplication.shared.appearance?.name {
        case .darkAqua?: .dark
        case .aqua?: .light
        default: .system
        }
    }
}

extension NativeCommands {
    struct AppearancePayload: Decodable { var appearance: String }

    func registerAppearanceCommand(on bridge: ShellBridge) {
        bridge.register("shell.setAppearance") { [weak self] in
            try self?.setAppearance($0) ?? "null"
        }
    }

    // MARK: shell.setAppearance

    /// Sets the appearance of the whole app. Any value but the three is refused and changes
    /// nothing. The web view's `prefers-color-scheme` follows, so the page changes with it. The
    /// value is then kept for the next launch, which applies it before the window is made.
    func setAppearance(_ payload: String) throws -> String {
        let text = try ShellPayload.decode(AppearancePayload.self, payload).appearance
        guard let choice = AppAppearance(rawValue: text) else {
            throw BridgeError.badRequest("the appearance is light, dark or system")
        }
        applyAppearance(choice)
        if let file = appearanceFile { AppearanceMemory.remember(choice, in: file) }
        return "{}"
    }
}
