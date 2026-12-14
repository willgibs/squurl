import AppKit

/// The standard main menu: the app menu, File (Close Window only), Edit and Window, nothing
/// invented. Edit items send the
/// standard selectors to the first responder, so the web view gets Cut, Copy, Paste and Select
/// All (and the page its `paste` event). WebKit offers each key equivalent to the page first and
/// only runs the menu item when the page did not call `preventDefault()`, so the interface's own
/// shortcuts win. View holds the page's own commands (`pageItems`): the page names each one's
/// title and state (`shell.setMenuItems`) and runs it when chosen (`shell.menuCommand`).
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
        /// What choosing a page item does: the app shows the window and emits
        /// `shell.menuCommand` with this payload.
        var runPageCommand: (@MainActor (_ payload: String) -> Void)?
        /// The last `shell.setMenuItems`, by command id. An item not in it is disabled.
        var pageStates: [String: PageItemState] = [:]

        static func anySheetUp() -> Bool {
            NSApplication.shared.windows.contains { $0.attachedSheet != nil }
        }

        func reset() {
            openSettings = nil
            checkForUpdates = nil
            restartToUpdate = nil
            updatePhase = { .off }
            sheetUp = Actions.anySheetUp
            runPageCommand = nil
            pageStates = [:]
        }

        /// A page item: emits its command (the item's `representedObject`) for the page to run.
        @objc func pageCommand(_ sender: Any?) {
            guard let id = (sender as? NSMenuItem)?.representedObject as? String,
                pageStates[id]?.enabled == true
            else { return }
            runPageCommand?(ShellPayload.encode(["command": id]))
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
            case #selector(pageCommand(_:)):
                guard let id = item.representedObject as? String, let state = pageStates[id]
                else { return false }
                item.title = state.title
                return state.enabled && runPageCommand != nil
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

    /// A page item as the page last described it.
    struct PageItemState: Equatable {
        var title: String
        var enabled: Bool
    }

    /// A menu bar item that runs a page command (the palette registry's id), with the title it
    /// shows until the page describes it, and its key.
    struct PageItem {
        var command: String
        var title: String
        var key: String
        var modifiers: NSEvent.ModifierFlags
    }

    /// The View menu's items. The page takes their keys first, so an item runs only when chosen
    /// with the pointer: never twice.
    static let viewItems = [
        PageItem(
            command: "rail.toggle", title: "Hide Sidebar", key: "s",
            modifiers: [.control, .command])
    ]

    /// Every page item the menu bar has; `shell.setMenuItems` may describe only these.
    static var pageCommands: Set<String> { Set(viewItems.map(\.command)) }

    static let maxTitle = 80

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

        let view = NSMenu(title: "View")
        for page in viewItems {
            let entry = item(
                page.title, #selector(Actions.pageCommand(_:)), page.key, page.modifiers)
            entry.target = Actions.shared
            entry.representedObject = page.command
            if let state = Actions.shared.pageStates[page.command] { entry.title = state.title }
            view.addItem(entry)
        }
        main.addItem(submenu: view, title: "View")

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

    /// What choosing a page item does: the handler gets the `shell.menuCommand` payload,
    /// `{"command": id}`. Every page item is disabled until this is set and the page described it.
    public static func onPageCommand(_ handler: @escaping @MainActor (_ payload: String) -> Void) {
        Actions.shared.runPageCommand = handler
    }

    struct MenuItemsPayload: Decodable {
        struct Item: Decodable {
            var command: String
            var title: String
            var enabled: Bool
        }
        var items: [Item]
    }

    /// `shell.setMenuItems`: the page's titles and enabled states for its items, the whole list
    /// each time. An unknown command or a title that is empty, longer than 80 characters or holds
    /// a control character refuses the whole list and changes nothing. Items the list leaves out
    /// are disabled. The installed menu's titles change at once.
    static func setMenuItems(_ payload: String) throws -> String {
        let items = try ShellPayload.decode(MenuItemsPayload.self, payload).items
        var states: [String: PageItemState] = [:]
        for entry in items {
            guard pageCommands.contains(entry.command) else {
                throw BridgeError.badRequest("the menu bar has no item for \(entry.command)")
            }
            let count = entry.title.count
            guard count >= 1, count <= maxTitle else {
                throw BridgeError.badRequest("a title is 1 to \(maxTitle) characters")
            }
            // Control and format characters (direction overrides and isolates, invisible
            // characters), separators, private-use and unassigned ones, as a feed's version is read.
            guard
                !entry.title.unicodeScalars.contains(where: {
                    switch $0.properties.generalCategory {
                    case .control, .format, .lineSeparator, .paragraphSeparator, .privateUse,
                        .surrogate, .unassigned:
                        true
                    default: false
                    }
                })
            else { throw BridgeError.badRequest("a title holds a control character") }
            states[entry.command] = PageItemState(title: entry.title, enabled: entry.enabled)
        }
        Actions.shared.pageStates = states
        if let menu = NSApplication.shared.mainMenu { applyTitles(in: menu) }
        return "null"
    }

    private static func applyTitles(in menu: NSMenu) {
        for entry in menu.items {
            if let sub = entry.submenu { applyTitles(in: sub) }
            guard entry.action == #selector(Actions.pageCommand(_:)),
                let id = entry.representedObject as? String,
                let state = Actions.shared.pageStates[id]
            else { continue }
            entry.title = state.title
        }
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
