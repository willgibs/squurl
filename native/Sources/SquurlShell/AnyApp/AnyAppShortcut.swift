import Foundation
import SquurlIPC

/// The shortcut for Squurl from any app: off until the person chooses one in Settings › General,
/// kept in `any-app.json` in the support folder beside `window.json`, and taken when the app starts.
/// It is the shell's own, not a preference of the page's: the key works with the window closed, and
/// before any page has loaded.
@MainActor
package final class AnyAppShortcut {
    struct Stored: Codable, Equatable { var shortcut: PanelShortcut? }

    nonisolated static func file(in supportFolder: URL) -> URL {
        supportFolder.appending(path: "any-app.json")
    }

    package let registrar: any ShortcutRegistrar
    /// Nil keeps nothing: the choice lasts for the run.
    private let file: URL?
    private let pressed: @MainActor () -> Void
    private(set) var shortcut: PanelShortcut?
    /// The key is Squurl's now; false when macOS did not give it.
    private(set) var works = false
    /// While the person presses a new one in Settings the old one is just another key.
    private var paused = false

    init(
        registrar: any ShortcutRegistrar, file: URL?, pressed: @escaping @MainActor () -> Void
    ) {
        self.registrar = registrar
        self.file = file
        self.pressed = pressed
    }

    func start() {
        shortcut = file.flatMap(Self.load)
        takeKey()
    }

    private func takeKey() {
        guard let shortcut, !paused else { return }
        works =
            shortcut.refusal(system: registrar.systemShortcuts()) == nil
            && registrar.take(shortcut, pressed: pressed)
    }

    /// Takes `next` and keeps it, or gives the key back for nil. A refused one changes nothing: the
    /// one before stays taken.
    func choose(_ next: PanelShortcut?) throws(PanelShortcut.Refusal) {
        paused = false
        guard let next else {
            registrar.release()
            (shortcut, works) = (nil, false)
            save()
            return
        }
        if let refusal = next.refusal(system: registrar.systemShortcuts()) {
            takeKey()
            throw refusal
        }
        guard registrar.take(next, pressed: pressed) else {
            takeKey()
            throw .refused
        }
        (shortcut, works) = (next, true)
        save()
    }

    func pause(_ on: Bool) {
        guard on != paused else { return }
        paused = on
        if on { registrar.release() } else { takeKey() }
    }

    /// Atomic and for this user only, as `window.json`. A failure costs the choice at the next start.
    private func save() {
        guard let file, let data = try? JSONEncoder().encode(Stored(shortcut: shortcut)),
            (try? data.write(to: file, options: .atomic)) != nil
        else { return }
        try? FileManager.default.setAttributes(
            [.posixPermissions: 0o600], ofItemAtPath: file.path(percentEncoded: false))
    }

    /// As `AppearanceMemory` reads its file; damage reads as off.
    nonisolated static func load(from file: URL) -> PanelShortcut? {
        let folder = file.deletingLastPathComponent().path(percentEncoded: false)
        guard
            case .data(let data) = PrivateFile.read(
                supportFolder: folder, [file.lastPathComponent], maxBytes: 4096)
        else { return nil }
        return (try? JSONDecoder().decode(Stored.self, from: data))?.shortcut
    }

    // MARK: Settings

    struct Choice: Decodable { var shortcut: PanelShortcut? }
    struct Pause: Decodable { var on: Bool }

    /// `shell.anyAppShortcut`, `shell.setAnyAppShortcut` and `shell.pauseAnyAppShortcut`
    /// (BRIDGE.md, "Squurl from any app").
    func register(on bridge: ShellBridge) {
        bridge.register("shell.anyAppShortcut") { [weak self] _ in
            guard let self else { return "null" }
            // The app that had the key may have quit since.
            if !works { takeKey() }
            return state()
        }
        bridge.register("shell.setAnyAppShortcut") { [weak self] payload in
            guard let self else { return "null" }
            do {
                try choose(ShellPayload.decode(Choice.self, payload).shortcut)
                return state()
            } catch let refusal as PanelShortcut.Refusal {
                return state(refused: refusal)
            }
        }
        bridge.register("shell.pauseAnyAppShortcut") { [weak self] payload in
            self?.pause(try ShellPayload.decode(Pause.self, payload).on)
            return "null"
        }
    }

    func state(refused: PanelShortcut.Refusal? = nil) -> String {
        let suggestion = PanelShortcut.suggestion
        return ShellPayload.encode([
            "keys": shortcut.map(\.keys) as Any? ?? NSNull(),
            "works": works,
            "suggestion": [
                "code": suggestion.code,
                "modifiers": PanelShortcut.Modifier.allCases.filter(suggestion.modifiers.contains)
                    .map(\.rawValue), "keys": suggestion.keys,
            ],
            "refused": refused?.rawValue as Any? ?? NSNull(),
        ])
    }
}
