import AppKit

/// The main menu: the app menu, File, Edit, View, Go, Window and Help. System items send the
/// standard selectors to the first responder, so the web view gets Cut, Copy, Paste and Select
/// All (and the page its `copy` and `paste` events). Page items (`PageItem`) run the page's own
/// commands: the page names each one's title and state (`shell.setMenuItems`) and runs it when
/// chosen (`shell.menuCommand`). WebKit offers each key equivalent to the page first and only runs
/// the menu item when the page did not call `preventDefault()`; the page takes every key it
/// answers, so a page item runs only when chosen with the pointer: never twice.
@MainActor
public enum MainMenu {
    /// The target of the items that are not for the first responder: Settings…, About, What's
    /// New, Squurl Help, the update items, Window › Squurl and the page items. Their handlers are
    /// set by the app; each item is disabled until then. Settings… is also disabled while a sheet
    /// is up (the page gets no keys under a sheet, so its own Cmd+, does nothing there either).
    /// "Check for Updates…" is disabled while updates are off, and hidden in a build without the
    /// update feed; "Restart to Update" is shown only while an update is ready.
    @MainActor
    package final class Actions: NSObject, NSMenuItemValidation, NSMenuDelegate {
        package static let shared = Actions()
        var openSettings: (@MainActor () -> Void)?
        /// Settings on one page: "about" (About Squurl), "whats-new" (Help › What's New).
        var openSettingsPage: (@MainActor (_ page: String) -> Void)?
        var checkForUpdates: (@MainActor () -> Void)?
        var restartToUpdate: (@MainActor () -> Void)?
        var updatePhase: @MainActor () -> UpdateState.Phase = { .off }
        var updateReason: @MainActor () -> UpdateState.Reason? = { nil }
        var sheetUp: @MainActor () -> Bool = Actions.anySheetUp
        /// What choosing a page item does: the app shows the window and emits
        /// `shell.menuCommand` with this payload.
        var runPageCommand: (@MainActor (_ payload: String) -> Void)?
        /// Opens an address in the default browser (Help › Squurl Help), only when chosen.
        var openURL: (@MainActor (_ url: URL) -> Void)?
        /// Whether the main window is open (shown or minimized); closed, the page items are
        /// disabled and Window › Squurl brings it back.
        var windowOpen: @MainActor () -> Bool = { true }
        var showWindow: (@MainActor () -> Void)?
        /// The pictures kept in sight: all to the front, whole and taking clicks, or all closed. They
        /// need no window of Squurl's to be open.
        var bringSightsBack: (@MainActor () -> Void)?
        var closeSights: (@MainActor () -> Void)?
        var hasSights: @MainActor () -> Bool = { false }
        /// Full screen for the window in use, in and out.
        var toggleFullScreen: @MainActor () -> Void = Actions.keyWindowFullScreen
        /// The last `shell.setMenuItems`, by command id. An item not in it is disabled.
        package var pageStates: [String: PageItemState] = [:]
        /// A text field in the page has focus: Undo, Redo and Select All are the field's own, and the
        /// items that act on saves are disabled.
        var editing = false

        static func anySheetUp() -> Bool {
            NSApplication.shared.windows.contains { $0.attachedSheet != nil }
        }

        static func keyWindowFullScreen() {
            NSApplication.shared.keyWindow?.toggleFullScreen(nil)
        }

        func reset() {
            openSettings = nil
            openSettingsPage = nil
            checkForUpdates = nil
            restartToUpdate = nil
            updatePhase = { .off }
            updateReason = { nil }
            sheetUp = Actions.anySheetUp
            runPageCommand = nil
            openURL = nil
            windowOpen = { true }
            showWindow = nil
            bringSightsBack = nil
            closeSights = nil
            hasSights = { false }
            toggleFullScreen = Actions.keyWindowFullScreen
            pageStates = [:]
            editing = false
        }

        /// Whether the page item of `id` can run now. Never while a sheet is up (the open panel of
        /// File › Add, an alert): the page behind it takes no keys, so no item acts on it either.
        func canRun(_ id: String) -> Bool {
            guard let state = pageStates[id], state.enabled, runPageCommand != nil, windowOpen(),
                !sheetUp()
            else { return false }
            return !(editing && MainMenu.savesCommands.contains(id))
        }

        /// Undo, Redo and Select All are the focused field's own: one in the page, or the sheet's.
        var routedToField: Bool { editing || sheetUp() }

        /// A page item: emits its command (the item's `representedObject`) for the page to run.
        @objc func pageCommand(_ sender: Any?) {
            guard let id = (sender as? NSMenuItem)?.representedObject as? String, canRun(id)
            else { return }
            runPageCommand?(ShellPayload.encode(["command": id]))
        }

        @objc func showSettings(_ sender: Any?) {
            guard !sheetUp() else { return }
            openSettings?()
        }

        @objc func showAbout(_ sender: Any?) {
            guard !sheetUp() else { return }
            openSettingsPage?("about")
        }

        @objc func showWhatsNew(_ sender: Any?) {
            guard !sheetUp() else { return }
            openSettingsPage?("whats-new")
        }

        @objc func showHelp(_ sender: Any?) {
            guard let url = URL(string: MainMenu.helpAddress) else { return }
            openURL?(url)
        }

        @objc func showMainWindow(_ sender: Any?) {
            guard !windowOpen() else { return }
            showWindow?()
        }

        @objc func bringBackSights(_ sender: Any?) { bringSightsBack?() }

        @objc func closeAllSights(_ sender: Any?) { closeSights?() }

        @objc func fullScreen(_ sender: Any?) {
            guard !sheetUp() else { return }
            toggleFullScreen()
        }

        @objc func checkForUpdates(_ sender: Any?) {
            guard updatePhase() != .off else { return }
            checkForUpdates?()
        }

        @objc func restartToUpdate(_ sender: Any?) {
            guard updatePhase() == .ready else { return }
            restartToUpdate?()
        }

        /// A build without the update feed has no Check for Updates….
        var updatesHidden: Bool { updatePhase() == .off && updateReason() == .notSetUp }

        /// A menu, before it opens: the items shown only sometimes (set here because a hidden
        /// item is not reliably validated) and the page items' titles and checks.
        package func menuNeedsUpdate(_ menu: NSMenu) {
            MainMenu.refresh(menu)
        }

        package func validateMenuItem(_ item: NSMenuItem) -> Bool {
            switch item.action {
            case #selector(pageCommand(_:)):
                guard let id = item.representedObject as? String else { return false }
                MainMenu.apply(to: item)
                if let action = item.action, action != #selector(pageCommand(_:)) {
                    // Routed to the field just now (a sheet came up): as the field answers.
                    let field = NSApplication.shared.target(forAction: action, to: nil, from: item)
                    return (field as? NSMenuItemValidation)?.validateMenuItem(item)
                        ?? (field != nil)
                }
                return canRun(id)
            case #selector(checkForUpdates(_:)):
                item.isHidden = updatesHidden
                return checkForUpdates != nil && updatePhase() != .off
            case #selector(restartToUpdate(_:)):
                let ready = updatePhase() == .ready
                item.isHidden = !ready
                return ready && restartToUpdate != nil
            case #selector(showAbout(_:)), #selector(showWhatsNew(_:)):
                return openSettingsPage != nil && !sheetUp()
            case #selector(showHelp(_:)):
                return openURL != nil
            case #selector(fullScreen(_:)):
                return !sheetUp()
            case #selector(bringBackSights(_:)), #selector(closeAllSights(_:)):
                return hasSights()
            case #selector(showMainWindow(_:)):
                item.isHidden = windowOpen()
                return showWindow != nil && !windowOpen()
            default:
                return openSettings != nil && !sheetUp()
            }
        }
    }

    /// Keys the focused view takes in the page (zoom to fit, actual size, zoom in and out). No
    /// menu item may have them, or the menu would take them before the page sees them; a View
    /// menu added later needs other keys for its own zoom items.
    static let pageKeys: Set<String> = ["0", "1", "=", "+", "-"]

    /// Help › Squurl Help: the site's guides, opened in the default browser when chosen.
    static let helpAddress = "https://squurl.com/guides"

    /// A page item as the page last described it.
    package struct PageItemState: Equatable {
        package var title: String
        package var enabled: Bool
        package var checked = false
    }

    /// A menu bar item that runs a page command (the palette registry's id), with the title it
    /// shows until the page describes it, and its key.
    struct PageItem {
        var command: String
        var title: String
        var key = ""
        var modifiers: NSEvent.ModifierFlags = .command
        /// While a text field has focus the item is the field's own: this selector, sent to the
        /// first responder (Undo, Redo, Select All).
        var whileEditing: Selector?
        /// Shown only while the page says it can run (View › Most Alike).
        var hiddenWhenOff = false
        /// The SF Symbol beside its title, as the system draws one beside its own items; none
        /// for an item that carries a check.
        var symbol: String?
    }

    private static func page(
        _ command: String, _ title: String, _ key: String = "",
        _ modifiers: NSEvent.ModifierFlags = .command, symbol: String? = nil
    ) -> PageItem {
        PageItem(command: command, title: title, key: key, modifiers: modifiers, symbol: symbol)
    }

    /// The items that act on saves: disabled while a text field has focus (it keeps ⌘⌫ and ⌘A).
    static let savesCommands: Set<String> = [
        "item.openFocused", "selection.reveal", "selection.openFile", "selection.hide",
        "selection.trash", "selection.all", "selection.none", "selection.inSight",
    ]

    /// File's page items, in groups (a separator between two).
    static let fileItems: [[PageItem]] = [
        [
            page("collection.new", "New Collection", "n", symbol: "folder.badge.plus"),
            page(
                "board.new", "New Board", "n", [.command, .shift],
                symbol: "rectangle.3.group"),
            page("search.keep", "Keep Search", "s", symbol: "text.magnifyingglass"),
            page("library.add", "Add…", symbol: "plus"),
            page("library.bringIn", "Bring In a Folder…", symbol: "square.and.arrow.down"),
            page("collection.saveHere", "Save New Items Here", symbol: "tray.and.arrow.down"),
            page(
                "collection.saveFile", "Save Collection as File…", symbol: "square.and.arrow.up"),
        ],
        [
            page("item.openFocused", "Open", symbol: "arrow.up.forward.square"),
            page("selection.reveal", "Show in Finder", symbol: "folder"),
            page("selection.openFile", "Open in Default App", symbol: "arrow.up.forward.app"),
        ],
        [
            page("selection.hide", "Hide", symbol: "eye.slash"),
            page("selection.trash", "Move to Trash", "\u{8}", symbol: "trash"),
        ],
        [page("library.openAnother", "Open Another Library…", symbol: "books.vertical")],
    ]

    static let undoItem = PageItem(
        command: "history.undo", title: "Undo", key: "z", whileEditing: Selector(("undo:")),
        symbol: "arrow.uturn.backward")
    static let redoItem = PageItem(
        command: "history.redo", title: "Redo", key: "z", modifiers: [.command, .shift],
        whileEditing: Selector(("redo:")), symbol: "arrow.uturn.forward")
    static let selectAllItem = PageItem(
        command: "selection.all", title: "Select All", key: "a",
        whileEditing: #selector(NSText.selectAll(_:)), symbol: "checkmark.circle")
    static let editItems: [PageItem] = [
        undoItem, redoItem, selectAllItem, page("selection.none", "Deselect All"),
        page("view.search", "Find…", "f", symbol: "magnifyingglass"),
    ]

    /// View's groups under their section headers (macOS 14 and later; the app needs 26).
    static let viewSections: [(header: String, items: [PageItem])] = [
        (
            "Order",
            [
                PageItem(command: "order.alike", title: "Most Alike", hiddenWhenOff: true),
                PageItem(
                    command: "order.nearest_color", title: "Closest Color", hiddenWhenOff: true),
                PageItem(command: "order.best_match", title: "Best Match", hiddenWhenOff: true),
                page("order.newest", "Newest First"), page("order.oldest", "Oldest First"),
                page("order.by_color", "By Color"),
            ]
        ),
        (
            "Show",
            [
                page("kinds.all", "All Kinds"), page("kinds.image", "Images"),
                page("kinds.gif", "GIFs"), page("kinds.video", "Videos"),
                page("kinds.url", "Links"),
                // Only in a library that holds one.
                PageItem(command: "kinds.post", title: "Posts", hiddenWhenOff: true),
                page("kinds.note", "Notes"), page("kinds.file", "Files"),
            ]
        ),
        (
            "Card Size",
            [
                page("cards.small", "Small"), page("cards.medium", "Medium"),
                page("cards.large", "Large"),
            ]
        ),
    ]
    static let viewItems: [[PageItem]] = [
        [
            page("everything.see", "See Everything"),
            page("everything.keep", "Keep as Picture"),
        ],
        [
            page("focus.inspector", "Show Inspector", "i", symbol: "sidebar.right"),
            page("rail.toggle", "Hide Sidebar", "s", [.control, .command], symbol: "sidebar.left"),
        ],
        // No keys: ⌘+ and ⌘− belong to what is looked at, ⌥⌘+ and ⌥⌘− to the Mac's own Zoom.
        [
            page("text.larger", "Larger Text", symbol: "textformat.size.larger"),
            page("text.smaller", "Smaller Text", symbol: "textformat.size.smaller"),
        ],
        // One key for both: on an open board the one can run, anywhere else the other.
        [
            page("view.play", "Play", "p", [.option, .command], symbol: "play"),
            page("board.present", "Present", "p", [.option, .command], symbol: "play.rectangle"),
        ],
        [page("palette.open", "Command Palette…", "k", symbol: "command")],
    ]

    /// Help's page items, after What's New: the sample library, tried and left.
    static let helpItems: [PageItem] = [
        page("library.sample", "Sample Library", symbol: "photo.on.rectangle")
    ]

    /// Go: the window's three screens (Library has no key: "1" is the focused view's), the rail's
    /// places in the rail's order, sorting the Inbox, then a page of the PDF that is open.
    static let goItems: [[PageItem]] = [
        [
            page("mode.library", "Library"), page("mode.collections", "Collections", "2"),
            page("mode.boards", "Boards", "3"),
        ],
        [
            page("view.all", "All"), page("view.inbox", "Inbox"),
            page("view.rediscover", "Rediscover", "r", [.shift, .command]),
            page("view.hidden", "Hidden"), page("view.trash", "Trash"),
        ],
        [page("inbox.sort", "Sort Into Collections", "i", [.shift, .command])],
        [page("focus.page", "Go to Page…", "g", [.option, .command])],
    ]

    /// Window: what is selected, over the other apps.
    static let inSightItem = page("selection.inSight", "Keep in Sight", symbol: "pip")

    static var allPageItems: [PageItem] {
        fileItems.flatMap { $0 } + editItems + viewSections.flatMap(\.items)
            + viewItems.flatMap { $0 } + goItems.flatMap { $0 } + [inSightItem] + helpItems
    }

    /// Every page item the menu bar has; `shell.setMenuItems` may describe only these.
    package static var pageCommands: Set<String> { Set(allPageItems.map(\.command)) }

    static let maxTitle = 80

    public static func make(appName: String = "Squurl") -> NSMenu {
        let main = NSMenu()
        let actions = Actions.shared

        let app = NSMenu(title: appName)
        app.addItem(
            targeted("About \(appName)", #selector(Actions.showAbout(_:)), symbol: "info.circle"))
        let check = targeted(
            "Check for Updates…", #selector(Actions.checkForUpdates(_:)),
            symbol: "arrow.down.circle")
        check.isHidden = actions.updatesHidden
        app.addItem(check)
        let restart = targeted(
            "Restart to Update", #selector(Actions.restartToUpdate(_:)), symbol: "arrow.clockwise")
        restart.isHidden = actions.updatePhase() != .ready
        app.addItem(restart)
        app.addItem(.separator())
        app.addItem(
            targeted("Settings…", #selector(Actions.showSettings(_:)), ",", symbol: "gearshape"))
        app.addItem(.separator())
        let services = NSMenu(title: "Services")
        app.addItem(submenu: services, title: "Services")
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

        // Closing the window keeps the app (and the library) running; the Dock icon and
        // Window › Squurl reopen it.
        let file = NSMenu(title: "File")
        add(fileItems, to: file)
        file.addItem(.separator())
        file.addItem(item("Close Window", #selector(NSWindow.performClose(_:)), "w"))
        main.addItem(submenu: file, title: "File")

        let edit = NSMenu(title: "Edit")
        edit.addItem(pageEntry(undoItem))
        edit.addItem(pageEntry(redoItem))
        edit.addItem(.separator())
        edit.addItem(item("Cut", #selector(NSText.cut(_:)), "x"))
        edit.addItem(item("Copy", #selector(NSText.copy(_:)), "c"))
        edit.addItem(item("Paste", #selector(NSText.paste(_:)), "v"))
        edit.addItem(pageEntry(selectAllItem))
        edit.addItem(pageEntry(editItems[3]))
        edit.addItem(.separator())
        edit.addItem(pageEntry(editItems[4]))
        main.addItem(submenu: edit, title: "Edit")

        let view = NSMenu(title: "View")
        for (index, section) in viewSections.enumerated() {
            if index > 0 { view.addItem(.separator()) }
            view.addItem(.sectionHeader(title: section.header))
            for page in section.items { view.addItem(pageEntry(page)) }
        }
        view.addItem(.separator())
        add(viewItems, to: view)
        // The system adds its own Enter Full Screen here, with the Globe key alone. This one is
        // never seen: it only answers ⌃⌘F, the key Macs have had for it since before that one.
        let fullScreen = targeted("Full Screen", #selector(Actions.fullScreen(_:)), "f")
        fullScreen.keyEquivalentModifierMask = [.control, .command]
        fullScreen.isHidden = true
        fullScreen.allowsKeyEquivalentWhenHidden = true
        view.addItem(fullScreen)
        main.addItem(submenu: view, title: "View")

        let go = NSMenu(title: "Go")
        add(goItems, to: go)
        main.addItem(submenu: go, title: "Go")

        let window = NSMenu(title: "Window")
        window.addItem(item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"))
        window.addItem(item("Zoom", #selector(NSWindow.performZoom(_:))))
        window.addItem(.separator())
        window.addItem(pageEntry(inSightItem))
        window.addItem(
            targeted(
                "Bring Back Pictures in Sight", #selector(Actions.bringBackSights(_:)),
                symbol: "pip.enter"))
        window.addItem(
            targeted(
                "Close Pictures in Sight", #selector(Actions.closeAllSights(_:)),
                symbol: "pip.remove"))
        window.addItem(.separator())
        let reopen = targeted(appName, #selector(Actions.showMainWindow(_:)))
        reopen.isHidden = actions.windowOpen()
        window.addItem(reopen)
        // Its separator hides with it, so two never stand in a row.
        let gap = NSMenuItem.separator()
        gap.isHidden = reopen.isHidden
        window.addItem(gap)
        window.addItem(item("Bring All to Front", #selector(NSApplication.arrangeInFront(_:))))
        main.addItem(submenu: window, title: "Window")

        let help = NSMenu(title: "Help")
        help.addItem(
            targeted(
                "\(appName) Help", #selector(Actions.showHelp(_:)), symbol: "questionmark.circle"))
        help.addItem(
            targeted("What’s New", #selector(Actions.showWhatsNew(_:)), symbol: "sparkles"))
        for page in helpItems { help.addItem(pageEntry(page)) }
        main.addItem(submenu: help, title: "Help")

        for entry in main.items { entry.submenu?.delegate = actions }
        return main
    }

    /// Makes the menu the app's main menu, with the Window menu holding the window list, the
    /// system's Services submenu and Help's search field.
    public static func install(appName: String = "Squurl") {
        let menu = make(appName: appName)
        let app = NSApplication.shared
        app.mainMenu = menu
        app.windowsMenu = menu.item(withTitle: "Window")?.submenu
        app.servicesMenu = menu.items.first?.submenu?.item(withTitle: "Services")?.submenu
        app.helpMenu = menu.item(withTitle: "Help")?.submenu
        watchSheets()
    }

    private static var sheetWatchers: [NSObjectProtocol] = []

    /// A sheet coming and going turns the page items off and on, and Undo and Select All over to
    /// its fields and back. Once the sheet is attached: the notification comes just before.
    private static func watchSheets() {
        guard sheetWatchers.isEmpty else { return }
        for name in [NSWindow.willBeginSheetNotification, NSWindow.didEndSheetNotification] {
            sheetWatchers.append(
                NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) {
                    _ in
                    DispatchQueue.main.async {
                        MainActor.assumeIsolated {
                            if let menu = NSApplication.shared.mainMenu { refresh(menu) }
                        }
                    }
                })
        }
    }

    /// What "Settings…" (Cmd+,) does: the app asks the page to open Settings, through the same
    /// controls as the page's own Cmd+, (so never over a consent prompt). WebKit offers the key to
    /// the page first and the page takes it, so the item runs only when chosen with the mouse or
    /// when the page did not have the key (the window closed, say): never twice.
    public static func onSettings(_ handler: @escaping @MainActor () -> Void) {
        Actions.shared.openSettings = handler
    }

    /// What About Squurl ("about") and Help › What's New ("whats-new") do: Settings on that page.
    public static func onSettingsPage(_ handler: @escaping @MainActor (_ page: String) -> Void) {
        Actions.shared.openSettingsPage = handler
    }

    /// What "Check for Updates…" and "Restart to Update" do, and the state that enables them.
    public static func onUpdates(
        check: @escaping @MainActor () -> Void, restart: @escaping @MainActor () -> Void,
        phase: @escaping @MainActor () -> UpdateState.Phase,
        reason: @escaping @MainActor () -> UpdateState.Reason? = { nil }
    ) {
        Actions.shared.checkForUpdates = check
        Actions.shared.restartToUpdate = restart
        Actions.shared.updatePhase = phase
        Actions.shared.updateReason = reason
        if let menu = NSApplication.shared.mainMenu { refresh(menu) }
    }

    /// What choosing a page item does: the handler gets the `shell.menuCommand` payload,
    /// `{"command": id}`. Every page item is disabled until this is set and the page described it.
    public static func onPageCommand(_ handler: @escaping @MainActor (_ payload: String) -> Void) {
        Actions.shared.runPageCommand = handler
    }

    /// Help › Squurl Help opens its address with `open`, only when chosen.
    public static func onHelp(_ open: @escaping @MainActor (_ url: URL) -> Void) {
        Actions.shared.openURL = open
    }

    /// Whether the main window is open, and what Window › Squurl does while it is closed.
    public static func onWindow(
        open: @escaping @MainActor () -> Bool, show: @escaping @MainActor () -> Void
    ) {
        Actions.shared.windowOpen = open
        Actions.shared.showWindow = show
    }

    struct MenuItemsPayload: Decodable {
        struct Item: Decodable {
            var command: String
            var title: String
            var enabled: Bool
            var checked: Bool

            enum CodingKeys: String, CodingKey { case command, title, enabled, checked }

            init(from decoder: any Decoder) throws {
                let c = try decoder.container(keyedBy: CodingKeys.self)
                command = try c.decode(String.self, forKey: .command)
                title = try c.decode(String.self, forKey: .title)
                enabled = try c.decode(Bool.self, forKey: .enabled)
                // Optional, but a boolean when present (null is not one).
                checked = c.contains(.checked) ? try c.decode(Bool.self, forKey: .checked) : false
            }
        }
        var items: [Item]
        var editing: Bool

        enum CodingKeys: String, CodingKey { case items, editing }

        init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            items = try c.decode([Item].self, forKey: .items)
            editing = c.contains(.editing) ? try c.decode(Bool.self, forKey: .editing) : false
        }
    }

    /// `shell.setMenuItems`: the page's titles, enabled states and checks for its items, the whole
    /// list each time, and whether a text field has focus (`editing`). An unknown command, a title
    /// that is empty, longer than 80 characters or holds a control character, or a `checked` or
    /// `editing` that is not a boolean refuses the whole list and changes nothing. Items the list
    /// leaves out are disabled. The installed menu changes at once.
    static func setMenuItems(_ payload: String) throws -> String {
        let decoded = try ShellPayload.decode(MenuItemsPayload.self, payload)
        var states: [String: PageItemState] = [:]
        for entry in decoded.items {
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
            states[entry.command] = PageItemState(
                title: entry.title, enabled: entry.enabled, checked: entry.checked)
        }
        Actions.shared.pageStates = states
        Actions.shared.editing = decoded.editing
        if let menu = NSApplication.shared.mainMenu { refresh(menu) }
        return "null"
    }

    /// Brings `menu` and its submenus up to date: the page items' titles, checks, routes and
    /// visibility, Window › Squurl, and the update items.
    static func refresh(_ menu: NSMenu) {
        let actions = Actions.shared
        for entry in menu.items {
            if let sub = entry.submenu { refresh(sub) }
            switch entry.action {
            case #selector(Actions.showMainWindow(_:)):
                entry.isHidden = actions.windowOpen()
                if let gap = menu.item(at: menu.index(of: entry) + 1), gap.isSeparatorItem {
                    gap.isHidden = entry.isHidden
                }
            case #selector(Actions.checkForUpdates(_:)): entry.isHidden = actions.updatesHidden
            case #selector(Actions.restartToUpdate(_:)):
                entry.isHidden = actions.updatePhase() != .ready
            default: apply(to: entry)
            }
        }
    }

    /// A page item as the page last described it: its title and check; Undo and Select All
    /// routed to the field while a text field has focus or a sheet is up; Most Alike shown only
    /// while it can run.
    static func apply(to entry: NSMenuItem) {
        guard let id = entry.representedObject as? String,
            let page = allPageItems.first(where: { $0.command == id })
        else { return }
        let actions = Actions.shared
        if let field = page.whileEditing, actions.routedToField {
            entry.action = field
            entry.target = nil
        } else {
            entry.action = #selector(Actions.pageCommand(_:))
            entry.target = actions
        }
        if let state = actions.pageStates[id] {
            entry.title = state.title
            entry.state = state.checked ? .on : .off
        }
        if page.hiddenWhenOff { entry.isHidden = actions.pageStates[id]?.enabled != true }
    }

    private static func add(_ groups: [[PageItem]], to menu: NSMenu) {
        for (index, group) in groups.enumerated() {
            if index > 0 { menu.addItem(.separator()) }
            for page in group { menu.addItem(pageEntry(page)) }
        }
    }

    private static func pageEntry(_ page: PageItem) -> NSMenuItem {
        let entry = item(page.title, #selector(Actions.pageCommand(_:)), page.key, page.modifiers)
        entry.representedObject = page.command
        entry.image = symbolImage(page.symbol)
        apply(to: entry)
        return entry
    }

    private static func targeted(
        _ title: String, _ action: Selector, _ key: String = "", symbol: String? = nil
    ) -> NSMenuItem {
        let entry = item(title, action, key)
        entry.target = Actions.shared
        entry.image = symbolImage(symbol)
        return entry
    }

    /// The system draws a symbol beside its own items on macOS 26 (the app's floor): the app's
    /// items carry one too, so a menu reads as one list.
    static func symbolImage(_ name: String?) -> NSImage? {
        name.flatMap { NSImage(systemSymbolName: $0, accessibilityDescription: nil) }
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
