import Carbon.HIToolbox
import Foundation

/// A key with its modifiers, as the person pressed it for Squurl from any app. The key is the place
/// on the keyboard (the page's `KeyboardEvent.code`, the system's virtual key code), so it stays
/// where the hand found it whatever the layout; its name is the current layout's.
package struct PanelShortcut: Codable, Equatable, Sendable {
    enum Modifier: String, Codable, CaseIterable, Sendable {
        // In the order the Mac writes them.
        case control, option, shift, command

        var sign: String {
            switch self {
            case .control: "⌃"
            case .option: "⌥"
            case .shift: "⇧"
            case .command: "⌘"
            }
        }
        /// The bit `RegisterEventHotKey` and `CopySymbolicHotKeys` know it by.
        var carbon: Int {
            switch self {
            case .control: controlKey
            case .option: optionKey
            case .shift: shiftKey
            case .command: cmdKey
            }
        }
    }

    var code: String
    var modifiers: Set<Modifier>

    init(_ code: String, _ modifiers: Set<Modifier>) {
        self.code = code
        self.modifiers = modifiers
    }

    /// What the setting offers: free on a new Mac and in the apps designers work in, and the left
    /// hand reaches it without a look.
    package static let suggestion = PanelShortcut("Space", [.control, .shift])

    /// Nil for a key that has no place here (Escape, Return, a key of the number pad).
    var keyCode: UInt32? { Self.keyCodes[code].map(UInt32.init) }
    var carbonModifiers: UInt32 { modifiers.reduce(0) { $0 | UInt32($1.carbon) } }

    /// "⌃", "⇧", "Space": one entry a key cap.
    @MainActor var keys: [String] {
        Modifier.allCases.filter(modifiers.contains).map(\.sign) + [KeyNames.name(of: self)]
    }

    /// Why a shortcut is not taken.
    enum Refusal: String, Error, Sendable {
        /// Not a key this can use.
        case key
        /// Without ⌘ or ⌃ the key is one people type with (and macOS 15 gives ⌥ and ⇧ alone to no app).
        case modifier
        /// Nearly every app has it for something of its own: Copy, Save, Quit.
        case apps
        /// macOS itself uses it, as this Mac is set.
        case system
        /// macOS did not give it.
        case refused
    }

    /// Nil when it can be asked for. `system` is what macOS uses now.
    func refusal(system: [SystemShortcut]) -> Refusal? {
        guard let keyCode else { return .key }
        let isFunctionKey = code.wholeMatch(of: /F\d+/) != nil
        guard isFunctionKey || modifiers.contains(.command) || modifiers.contains(.control) else {
            return .modifier
        }
        if system.contains(where: { $0.keyCode == keyCode && $0.modifiers == carbonModifiers }) {
            return .system
        }
        if modifiers == [.command], Self.everyApp.contains(code) { return .apps }
        if modifiers == [.command, .shift], code == "KeyZ" { return .apps }
        return nil
    }

    private static let everyApp: Set<String> = Set(
        "ACFHMNOPQSTVWXZ".map { "Key\($0)" } + ["Comma", "Tab", "Space", "Backquote"])

    static let keyCodes: [String: Int] = {
        var codes: [String: Int] = [
            "KeyA": kVK_ANSI_A, "KeyB": kVK_ANSI_B, "KeyC": kVK_ANSI_C, "KeyD": kVK_ANSI_D,
            "KeyE": kVK_ANSI_E, "KeyF": kVK_ANSI_F, "KeyG": kVK_ANSI_G, "KeyH": kVK_ANSI_H,
            "KeyI": kVK_ANSI_I, "KeyJ": kVK_ANSI_J, "KeyK": kVK_ANSI_K, "KeyL": kVK_ANSI_L,
            "KeyM": kVK_ANSI_M, "KeyN": kVK_ANSI_N, "KeyO": kVK_ANSI_O, "KeyP": kVK_ANSI_P,
            "KeyQ": kVK_ANSI_Q, "KeyR": kVK_ANSI_R, "KeyS": kVK_ANSI_S, "KeyT": kVK_ANSI_T,
            "KeyU": kVK_ANSI_U, "KeyV": kVK_ANSI_V, "KeyW": kVK_ANSI_W, "KeyX": kVK_ANSI_X,
            "KeyY": kVK_ANSI_Y, "KeyZ": kVK_ANSI_Z,
        ]
        codes.merge([
            "Digit0": kVK_ANSI_0, "Digit1": kVK_ANSI_1, "Digit2": kVK_ANSI_2,
            "Digit3": kVK_ANSI_3, "Digit4": kVK_ANSI_4, "Digit5": kVK_ANSI_5,
            "Digit6": kVK_ANSI_6, "Digit7": kVK_ANSI_7, "Digit8": kVK_ANSI_8,
            "Digit9": kVK_ANSI_9, "Minus": kVK_ANSI_Minus, "Equal": kVK_ANSI_Equal,
            "BracketLeft": kVK_ANSI_LeftBracket, "BracketRight": kVK_ANSI_RightBracket,
            "Backslash": kVK_ANSI_Backslash, "Semicolon": kVK_ANSI_Semicolon,
            "Quote": kVK_ANSI_Quote, "Comma": kVK_ANSI_Comma, "Period": kVK_ANSI_Period,
            "Slash": kVK_ANSI_Slash, "Backquote": kVK_ANSI_Grave,
            "IntlBackslash": kVK_ISO_Section, "IntlYen": kVK_JIS_Yen,
            "IntlRo": kVK_JIS_Underscore, "Space": kVK_Space, "ArrowLeft": kVK_LeftArrow,
            "ArrowRight": kVK_RightArrow, "ArrowUp": kVK_UpArrow, "ArrowDown": kVK_DownArrow,
        ]) { a, _ in a }
        let functions = [
            kVK_F1, kVK_F2, kVK_F3, kVK_F4, kVK_F5, kVK_F6, kVK_F7, kVK_F8, kVK_F9, kVK_F10,
            kVK_F11, kVK_F12, kVK_F13, kVK_F14, kVK_F15, kVK_F16, kVK_F17, kVK_F18, kVK_F19,
        ]
        for (i, key) in functions.enumerated() { codes["F\(i + 1)"] = key }
        return codes
    }()
}

/// A shortcut macOS uses itself, as `CopySymbolicHotKeys` lists it.
package struct SystemShortcut: Equatable, Sendable {
    var keyCode: UInt32
    var modifiers: UInt32
}

/// What is written on a key cap.
@MainActor
enum KeyNames {
    private static let fixed = [
        "Space": "Space", "ArrowLeft": "←", "ArrowRight": "→", "ArrowUp": "↑", "ArrowDown": "↓",
    ]

    static func name(of shortcut: PanelShortcut) -> String {
        let code = shortcut.code
        if let name = fixed[code] { return name }
        if code.wholeMatch(of: /F\d+/) != nil { return code }
        if let key = shortcut.keyCode, let typed = typed(by: UInt16(key)) { return typed }
        return code.replacing(/^(Key|Digit|Intl)/, with: "")
    }

    /// The character the key types alone in the current layout (its Latin one, for a layout that
    /// has none), in upper case.
    private static func typed(by key: UInt16) -> String? {
        guard
            let source = TISCopyCurrentASCIICapableKeyboardLayoutInputSource()?
                .takeRetainedValue(),
            let property = TISGetInputSourceProperty(source, kTISPropertyUnicodeKeyLayoutData)
        else { return nil }
        let data = Unmanaged<CFData>.fromOpaque(property).takeUnretainedValue() as Data
        var dead: UInt32 = 0
        var length = 0
        var typed = [UniChar](repeating: 0, count: 4)
        let status = data.withUnsafeBytes { layout in
            UCKeyTranslate(
                layout.bindMemory(to: UCKeyboardLayout.self).baseAddress, key,
                UInt16(kUCKeyActionDisplay), 0, UInt32(LMGetKbdType()),
                OptionBits(kUCKeyTranslateNoDeadKeysMask), &dead, typed.count, &length, &typed)
        }
        guard status == noErr, length > 0 else { return nil }
        let text = String(decoding: typed.prefix(length), as: UTF16.self)
            .trimmingCharacters(in: .whitespacesAndNewlines.union(.controlCharacters))
        return text.isEmpty ? nil : text.uppercased()
    }
}
