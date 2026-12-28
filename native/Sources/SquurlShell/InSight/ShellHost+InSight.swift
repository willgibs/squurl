import AppKit

extension ShellHost {
    /// Sets up Keep in Sight where there is a library. A run nobody asked to see makes no window, and
    /// neither does whatever is not a person's copy by its own look (`PersonsCopy`).
    func startInSight() {
        guard let open = configuration.panelSession else { return }
        let seen = !configuration.windowOffScreen && !configuration.windowUnseen
        let stage: any SightStage = (seen ? PersonsSights.ofPersonsCopy() : nil) ?? UnseenSights()
        let sights = SightController(
            open: open, resolver: configuration.mediaResolver, stage: stage)
        sights.register(on: bridge)
        let menu = MainMenu.Actions.shared
        menu.bringSightsBack = { [weak sights] in sights?.bringBack() }
        menu.closeSights = { [weak sights] in sights?.closeAll() }
        menu.hasSights = { [weak sights] in sights?.sights.all.isEmpty == false }
        inSight = sights
    }
}
