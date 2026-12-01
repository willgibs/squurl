import AppKit

/// The standard main menu: the app menu, File (Close Window only), Edit and Window, nothing
/// invented. Edit items send the
/// standard selectors to the first responder, so the web view gets Cut, Copy, Paste and Select
/// All (and the page its `paste` event). WebKit offers each key equivalent to the page first and
/// only runs the menu item when the page did not call `preventDefault()`, so the interface's own
/// shortcuts win. More of File, and View and Help, come later with designed commands.
@MainActor
public enum MainMenu {
    /// The target of "Settings…": the one item that is not for the first responder. Its handler
    /// is set by the app; the item is disabled until then, and while a sheet is up (the page gets
    /// no keys under a sheet, so its own Cmd+, does nothing there either).
    @MainActor
    final class Actions: NSObject, NSMenuItemValidation {
        static let shared = Actions()
        var openSettings: (@MainActor () -> Void)?
        var sheetUp: @MainActor () -> Bool = Actions.anySheetUp

        static func anySheetUp() -> Bool {
            NSApplication.shared.windows.contains { $0.attachedSheet != nil }
        }

        func reset() {
            openSettings = nil
            sheetUp = Actions.anySheetUp
        }

        @objc func showSettings(_ sender: Any?) {
            guard !sheetUp() else { return }
            openSettings?()
        }

        func validateMenuItem(_ item: NSMenuItem) -> Bool { openSettings != nil && !sheetUp() }
    }

    /// Keys the focused view takes in the page (zoom to fit, actual size, zoom in and out). No
    /// menu item may have them, or the menu would take them before the page sees them; a View
    /// menu added later needs other keys for its own zoom items.
    static let pageKeys: Set<String> = ["0", "1", "=", "+", "-"]

    public static func make(appName: String = "Squurl") -> NSMenu {
        let main = NSMenu()

        let app = NSMenu(title: appName)
        app.addItem(
            item("About \(appName)", #selector(NSApplication.orderFrontStandardAboutPanel(_:))))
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
