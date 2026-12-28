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
                    self?.makeWebConfiguration(for: $0, media: $1) ?? WKWebViewConfiguration()
                },
                resolver: configuration.mediaResolver,
                effects: { [weak self] in self?.hostEffects ?? SystemHostEffects() },
                preferences: { [weak self] in
                    // What was opened last, by library, and no other of the window's.
                    guard let file = self?.configuration.preferencesFile else { return [:] }
                    return PreferenceFile(url: file).load().filter {
                        $0.key.hasPrefix("palette.recent:")
                    }
                },
                connect: { PanelSession(open: open) },
                showItem: { [weak self] id in
                    self?.showWindow()
                    self?.bridge.emit(
                        "shell.showItem", payload: ShellPayload.encode(["id": id, "open": true]))
                },
                textSize: { [weak self] in self?.textSize ?? .standard },
                keepInSight: { [weak self] in try await self?.inSight?.keep($0) }), stage: stage)
        let shortcut = AnyAppShortcut(registrar: registrar, file: configuration.anyAppFile) {
            [weak panel] in panel?.toggle()
        }
        shortcut.register(on: bridge)
        shortcut.start()
        (anyApp, anyAppShortcut) = (panel, shortcut)
    }

    /// Squurl is quitting, which can take a while: the key is the other apps' again from its first
    /// moment on.
    func endAnyApp() {
        anyAppShortcut?.registrar.release()
        anyApp?.tearDown()
    }

    /// The library went, or one opened. The window hears of it from the core; the panel's page has a
    /// session of its own, on the one before.
    /// What is in sight was the library's, and goes with it.
    public func libraryChanged() {
        anyApp?.libraryChanged()
        inSight?.closeAll()
    }

    /// Whether what the system counts as a visible window (a click on the Dock icon) is the panel, or a
    /// picture kept in sight.
    public var onlyPanelIsVisible: Bool {
        (anyApp?.made?.panel.isVisible == true || inSight?.sights.all.isEmpty == false)
            && window?.isVisible != true
    }
}
