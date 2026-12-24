import AppKit
import Carbon.HIToolbox

/// What takes a key from every other app and gives it to Squurl. Every test and every run nobody
/// asked to see has a stand-in: the real one would take the key from the person at this Mac.
@MainActor
package protocol ShortcutRegistrar: AnyObject {
    /// Takes `shortcut`, in place of the one held; false when macOS did not give it, and then none
    /// is held. `pressed` is called on each press, wherever the person is.
    func take(_ shortcut: PanelShortcut, pressed: @escaping @MainActor () -> Void) -> Bool
    /// Gives the key back to the other apps.
    func release()
    /// What macOS uses itself, as this Mac is set now.
    func systemShortcuts() -> [SystemShortcut]
}

/// Holds no key and knows of none.
@MainActor
package final class NoShortcuts: ShortcutRegistrar {
    package private(set) var held: PanelShortcut?
    private var pressed: (@MainActor () -> Void)?
    var gives = true
    var system: [SystemShortcut] = []

    init() {}

    package func take(_ shortcut: PanelShortcut, pressed: @escaping @MainActor () -> Void) -> Bool {
        held = gives ? shortcut : nil
        self.pressed = gives ? pressed : nil
        return gives
    }
    package func release() {
        held = nil
        pressed = nil
    }
    package func systemShortcuts() -> [SystemShortcut] { system }

    /// As the key would.
    package func press() { pressed?() }
}

/// Whether this process is a copy of Squurl that a person started: only it may take a key or show
/// the panel. Asked of the process itself, not of a setting someone passes along, so that a run which
/// forgets to say what it is still cannot do either.
@MainActor
enum PersonsCopy {
    static var isThis: Bool {
        isOne(
            bundle: Bundle.main.bundleURL, policy: NSApplication.shared.activationPolicy(),
            startedQuietly: QuietLaunch.recorded != nil, startedBySystem: getppid() == 1,
            arguments: CommandLine.arguments,
            environment: ProcessInfo.processInfo.environment)
    }

    /// An app in the Dock that the system started, as it does for Finder, the Dock, Spotlight and
    /// `open`: its parent is then launchd, while a copy that a script, a tool or a debugger starts by
    /// its path is that one's child. And no word was given with it (`--smoke`, or any other), nor is it
    /// one of the runs that leave the person undisturbed (`QuietLaunch`) or a test runner's.
    static func isOne(
        bundle: URL, policy: NSApplication.ActivationPolicy, startedQuietly: Bool,
        startedBySystem: Bool, arguments: [String], environment: [String: String]
    ) -> Bool {
        bundle.pathExtension == "app" && policy == .regular && !startedQuietly && startedBySystem
            && !arguments.contains { $0.hasPrefix("--") }
            && !environment.keys.contains {
                $0.hasPrefix("XCTest") || $0.hasPrefix("SWIFT_TESTING")
            }
    }
}

/// The system's own way for an app to have a key of its own in every app (Carbon's hot keys). It asks
/// the person for no permission, because it hears that one key and no other.
@MainActor
package final class SystemShortcuts: ShortcutRegistrar {
    /// Nil in anything but a person's copy: there is no other way to make one.
    package static func ofPersonsCopy() -> SystemShortcuts? {
        PersonsCopy.isThis ? SystemShortcuts() : nil
    }

    private var held: EventHotKeyRef?
    private var handler: EventHandlerRef?
    private var pressed: (@MainActor () -> Void)?
    /// "Sqrl": tells this app's keys from another's in the event.
    private static let signature: OSType = 0x5371_726C

    private init() {}

    package func take(_ shortcut: PanelShortcut, pressed: @escaping @MainActor () -> Void) -> Bool {
        release()
        guard PersonsCopy.isThis, let key = shortcut.keyCode, listen() else { return false }
        var ref: EventHotKeyRef?
        let status = RegisterEventHotKey(
            key, shortcut.carbonModifiers, EventHotKeyID(signature: Self.signature, id: 1),
            GetEventDispatcherTarget(), 0, &ref)
        guard status == noErr, let ref else { return false }
        held = ref
        self.pressed = pressed
        return true
    }

    package func release() {
        if let held { UnregisterEventHotKey(held) }
        held = nil
        pressed = nil
    }

    /// One handler for as long as the app runs.
    private func listen() -> Bool {
        if handler != nil { return true }
        var kind = EventTypeSpec(
            eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        let me = Unmanaged.passUnretained(self).toOpaque()
        return InstallEventHandler(
            GetEventDispatcherTarget(),
            { _, _, me in
                guard let me else { return OSStatus(eventNotHandledErr) }
                // The dispatcher calls on the main thread.
                MainActor.assumeIsolated {
                    Unmanaged<SystemShortcuts>.fromOpaque(me).takeUnretainedValue().pressed?()
                }
                return noErr
            }, 1, &kind, me, &handler) == noErr
    }

    package func systemShortcuts() -> [SystemShortcut] {
        var list: Unmanaged<CFArray>?
        guard CopySymbolicHotKeys(&list) == noErr,
            let entries = list?.takeRetainedValue() as? [[String: Any]]
        else { return [] }
        return entries.compactMap { entry in
            guard entry[kHISymbolicHotKeyEnabled] as? Bool == true,
                let key = entry[kHISymbolicHotKeyCode] as? Int,
                let modifiers = entry[kHISymbolicHotKeyModifiers] as? Int, key >= 0, key < 0xFFFF
            else { return nil }
            return SystemShortcut(keyCode: UInt32(key), modifiers: Self.known(modifiers))
        }
    }

    /// Only the four modifiers a shortcut here can have, whichever way the list writes them.
    static func known(_ bits: Int) -> UInt32 {
        let cocoa: [(NSEvent.ModifierFlags, Int)] = [
            (.command, cmdKey), (.shift, shiftKey), (.option, optionKey), (.control, controlKey),
        ]
        if bits > 0xFFFF {
            let flags = NSEvent.ModifierFlags(rawValue: UInt(bits))
            return cocoa.reduce(0) { flags.contains($1.0) ? $0 | UInt32($1.1) : $0 }
        }
        return UInt32(bits & (cmdKey | shiftKey | optionKey | controlKey))
    }
}
