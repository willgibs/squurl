import AppKit

/// The standard main menu: the app menu, File (Close Window only), Edit and Window, nothing
/// invented. Edit items send the
/// standard selectors to the first responder, so the web view gets Cut, Copy, Paste and Select
/// All (and the page its `paste` event). WebKit offers each key equivalent to the page first and
/// only runs the menu item when the page did not call `preventDefault()`, so the interface's own
/// shortcuts win. More of File, and View and Help, come later with designed commands.
@MainActor
public enum MainMenu {
    /// The target of "Settings…", "Check for Updates…" and "Restart to Update": the items that
    /// are not for the first responder. Their handlers are set by the app; each item is disabled
    /// until then. Settings… is also disabled while a sheet is up (the page gets no keys under a
    /// sheet, so its own Cmd+, does nothing there either). "Check for Updates…" is disabled while
    /// updates are off; "Restart to Update" is shown only while an update is ready.
    @MainActor
    final class Actions: NSObject, NSMenuItemValidation, NSMenuDelegate {
        static let shared = Actions()
        var openSettings: (@MainActor () -> Void)?
        var checkForUpdates: (@MainActor () -> Void)?
        var restartToUpdate: (@MainActor () -> Void)?
        var updatePhase: @MainActor () -> UpdateState.Phase = { .off }
        var sheetUp: @MainActor () -> Bool = Actions.anySheetUp

        static func anySheetUp() -> Bool {
            NSApplication.shared.windows.contains { $0.attachedSheet != nil }
        }

        func reset() {
            openSettings = nil
            checkForUpdates = nil
            restartToUpdate = nil
            updatePhase = { .off }
            sheetUp = Actions.anySheetUp
        }

        @objc func showSettings(_ sender: Any?) {
            guard !sheetUp() else { return }
            openSettings?()
        }

        @objc func checkForUpdates(_ sender: Any?) {
            guard updatePhase() != .off else { return }
            checkForUpdates?()
        }

        @objc func restartToUpdate(_ sender: Any?) {
            guard updatePhase() == .ready else { return }
            restartToUpdate?()
        }

        /// The app menu, before it opens: "Restart to Update" is there only while one is ready
        /// (set here because a hidden item is not reliably validated).
        func menuNeedsUpdate(_ menu: NSMenu) {
            for item in menu.items where item.action == #selector(restartToUpdate(_:)) {
                item.isHidden = updatePhase() != .ready
            }
        }

        func validateMenuItem(_ item: NSMenuItem) -> Bool {
            switch item.action {
            case #selector(checkForUpdates(_:)):
                return checkForUpdates != nil && updatePhase() != .off
            case #selector(restartToUpdate(_:)):
                let ready = updatePhase() == .ready
                item.isHidden = !ready
                return ready && restartToUpdate != nil
            default:
                return openSettings != nil && !sheetUp()
            }
        }
    }

    /// Keys the focused view takes in the page (zoom to fit, actual size, zoom in and out). No
    /// menu item may have them, or the menu would take them before the page sees them; a View
    /// menu added later needs other keys for its own zoom items.
    static let pageKeys: Set<String> = ["0", "1", "=", "+", "-"]

    public static func make(appName: String = "Squurl") -> NSMenu {
        let main = NSMenu()

        let app = NSMenu(title: appName)
        app.delegate = Actions.shared
        app.addItem(
            item("About \(appName)", #selector(NSApplication.orderFrontStandardAboutPanel(_:))))
        let check = item("Check for Updates…", #selector(Actions.checkForUpdates(_:)))
        check.target = Actions.shared
        app.addItem(check)
        let restart = item("Restart to Update", #selector(Actions.restartToUpdate(_:)))
        restart.target = Actions.shared
        restart.isHidden = Actions.shared.updatePhase() != .ready
        app.addItem(restart)
        app.addItem(.separator())
        let settings = item("Settings…", #selector(Actions.showSettings(_:)), ",")
        settings.target = Actions.shared
        app.addItem(settings)
        app.addItem(.separator())
        app.addItem(item("Hide \(appName)", #selector(NSApplication.hide(_:)), "h"))
        app.addItem(
            item(
                "Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h",
                [.command, .option]))
        app.addItem(item("Show All", #selector(NSApplication.unhideAllApplications(_:))))
        app.addItem(.separator())
        app.addItem(item("Quit \(appName)", #selector(NSApplication.terminate(_:)), "q"))
        main.addItem(submenu: app, title: appName)

        // Closing the window keeps the app (and the library) running; the Dock icon reopens it.
        let file = NSMenu(title: "File")
        file.addItem(item("Close Window", #selector(NSWindow.performClose(_:)), "w"))
        main.addItem(submenu: file, title: "File")

        let edit = NSMenu(title: "Edit")
        edit.addItem(item("Undo", Selector(("undo:")), "z"))
        edit.addItem(item("Redo", Selector(("redo:")), "z", [.command, .shift]))
        edit.addItem(.separator())
        edit.addItem(item("Cut", #selector(NSText.cut(_:)), "x"))
        edit.addItem(item("Copy", #selector(NSText.copy(_:)), "c"))
        edit.addItem(item("Paste", #selector(NSText.paste(_:)), "v"))
        edit.addItem(item("Select All", #selector(NSText.selectAll(_:)), "a"))
        main.addItem(submenu: edit, title: "Edit")

        let window = NSMenu(title: "Window")
        window.addItem(item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"))
        window.addItem(item("Zoom", #selector(NSWindow.performZoom(_:))))
        window.addItem(.separator())
        window.addItem(item("Bring All to Front", #selector(NSApplication.arrangeInFront(_:))))
        main.addItem(submenu: window, title: "Window")

        return main
    }

    /// Makes the menu the app's main menu, with the Window menu holding the window list.
    public static func install(appName: String = "Squurl") {
        let menu = make(appName: appName)
        NSApplication.shared.mainMenu = menu
        NSApplication.shared.windowsMenu = menu.item(withTitle: "Window")?.submenu
    }

    /// What "Settings…" (Cmd+,) does: the app asks the page to open Settings, through the same
    /// controls as the page's own Cmd+, (so never over a consent prompt). WebKit offers the key to
    /// the page first and the page takes it, so the item runs only when chosen with the mouse or
    /// when the page did not have the key (the window closed, say): never twice.
    public static func onSettings(_ handler: @escaping @MainActor () -> Void) {
        Actions.shared.openSettings = handler
    }

    /// What "Check for Updates…" and "Restart to Update" do, and the phase that enables them.
    public static func onUpdates(
        check: @escaping @MainActor () -> Void, restart: @escaping @MainActor () -> Void,
        phase: @escaping @MainActor () -> UpdateState.Phase
    ) {
        Actions.shared.checkForUpdates = check
        Actions.shared.restartToUpdate = restart
        Actions.shared.updatePhase = phase
    }

    /// Items have no target, so they go to the first responder (the web view, a text field).
    private static func item(
        _ title: String, _ action: Selector, _ key: String = "",
        _ modifiers: NSEvent.ModifierFlags = .command
    ) -> NSMenuItem {
        let item = NSMenuItem(title: title, action: action, keyEquivalent: key)
        item.keyEquivalentModifierMask = key.isEmpty ? [] : modifiers
        return item
    }
}

extension NSMenu {
    fileprivate func addItem(submenu: NSMenu, title: String) {
        let item = NSMenuItem(title: title, action: nil, keyEquivalent: "")
        item.submenu = submenu
        addItem(item)
    }
}
