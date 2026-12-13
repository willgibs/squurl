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
    /// nothing. The web view's `prefers-color-scheme` follows, so the page changes with it.
    func setAppearance(_ payload: String) throws -> String {
        let text = try ShellPayload.decode(AppearancePayload.self, payload).appearance
        guard let choice = AppAppearance(rawValue: text) else {
            throw BridgeError.badRequest("the appearance is light, dark or system")
        }
        applyAppearance(choice)
        return "{}"
    }
}
