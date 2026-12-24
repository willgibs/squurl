import AppKit
import WebKit

extension ShellHost {
    /// The page's address for the panel (apps/mac-ui, main.tsx).
    static let anyAppFragment = "any-app"

    /// Sets up Squurl from any app where there is a library, and takes the key the person chose. A run
    /// nobody asked to see gets the stand-ins, and so does whatever is not a person's copy by its own
    /// look (`PersonsCopy`).
    func startAnyApp() {
        guard let open = configuration.panelSession else { return }
        let seen = !configuration.windowOffScreen && !configuration.windowUnseen
        let stage: any PanelStage =
            (seen ? PersonsStage.ofPersonsCopy() : nil) ?? UnseenStage()
        let registrar: any ShortcutRegistrar =
            (seen ? SystemShortcuts.ofPersonsCopy() : nil) ?? NoShortcuts()
        var url = URLComponents(url: startURL, resolvingAgainstBaseURL: false)
        url?.fragment = Self.anyAppFragment
        let panel = AnyAppController(
            AnyAppController.Surroundings(
                url: url?.url ?? startURL,
                isAllowedOrigin: { [weak self] in self?.isAllowedOrigin($0) ?? false },
                configuration: { [weak self] in
                    self?.makeWebConfiguration(for: $0) ?? WKWebViewConfiguration()
                },
                resolver: configuration.mediaResolver,
                effects: { [weak self] in self?.hostEffects ?? SystemHostEffects() },
                preferences: { [weak self] in
                    self?.configuration.preferencesFile.map { PreferenceFile(url: $0).load() }
                        ?? [:]
                },
                connect: { PanelSession(open: open) },
                showItem: { [weak self] id in
                    self?.showWindow()
                    self?.bridge.emit(
                        "shell.showItem", payload: ShellPayload.encode(["id": id, "open": true]))
                }), stage: stage)
        let shortcut = AnyAppShortcut(registrar: registrar, file: configuration.anyAppFile) {
            [weak panel] in panel?.toggle()
        }
        shortcut.register(on: bridge)
        shortcut.start()
        (anyApp, anyAppShortcut) = (panel, shortcut)
    }

    /// Whether the panel is what the system counts as a visible window (a click on the Dock icon).
    public var onlyPanelIsVisible: Bool {
        anyApp?.made?.panel.isVisible == true && window?.isVisible != true
    }
}
