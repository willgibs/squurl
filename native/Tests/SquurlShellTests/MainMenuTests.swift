import AppKit
import Testing

@testable import SquurlShell

@MainActor @Suite struct MainMenuTests {
    /// One row of a menu: "-" for a separator, "# Title" for a section header, else the title,
    /// the action, the key with its modifiers and the page command, " · " between them.
    func rows(_ menu: NSMenu?) -> [String] {
        (menu?.items ?? []).map { item in
            if item.isSeparatorItem { return "-" }
            if item.isSectionHeader { return "# \(item.title)" }
            var parts = [item.title]
            if item.submenu == nil, let action = item.action {
                parts.append(NSStringFromSelector(action))
            }
            if !item.keyEquivalent.isEmpty {
                let mask = item.keyEquivalentModifierMask.intersection(.deviceIndependentFlagsMask)
                let marks: [(NSEvent.ModifierFlags, String)] = [
                    (.control, "⌃"), (.option, "⌥"), (.shift, "⇧"), (.command, "⌘"),
                ]
                let key = item.keyEquivalent == "\u{8}" ? "⌫" : item.keyEquivalent.uppercased()
                parts.append(marks.filter { mask.contains($0.0) }.map(\.1).joined() + key)
            }
            if let id = item.representedObject as? String { parts.append(id) }
            if item.submenu != nil { parts.append("▸") }
            return parts.joined(separator: " · ")
        }
    }

    @Test func standardMenusOnly() throws {
        defer { MainMenu.Actions.shared.reset() }
        let menu = MainMenu.make()
        #expect(
            menu.items.map { $0.submenu?.title } == [
                "Squurl", "File", "Edit", "View", "Go", "Window", "Help",
            ])
        #expect(
            rows(menu.items[0].submenu) == [
                "About Squurl · showAbout:", "Check for Updates… · checkForUpdates:",
                "Restart to Update · restartToUpdate:", "-", "Settings… · showSettings: · ⌘,", "-",
                "Services · ▸", "-", "Hide Squurl · hide: · ⌘H",
                "Hide Others · hideOtherApplications: · ⌥⌘H", "Show All · unhideAllApplications:",
                "-", "Quit Squurl · terminate: · ⌘Q",
            ])
        #expect(
            rows(menu.items[1].submenu) == [
                "New Collection · pageCommand: · ⌘N · collection.new",
                "New Board · pageCommand: · ⇧⌘N · board.new",
                "Keep Search · pageCommand: · ⌘S · search.keep",
                "Add… · pageCommand: · library.add",
                "Bring In a Folder… · pageCommand: · library.bringIn",
                "Save New Items Here · pageCommand: · collection.saveHere",
                "Save Collection as File… · pageCommand: · collection.saveFile", "-",
                "Open · pageCommand: · item.openFocused",
                "Show in Finder · pageCommand: · selection.reveal",
                "Open in Default App · pageCommand: · selection.openFile", "-",
                "Hide · pageCommand: · selection.hide",
                "Move to Trash · pageCommand: · ⌘⌫ · selection.trash", "-",
                "Open Another Library… · pageCommand: · library.openAnother", "-",
                "Close Window · performClose: · ⌘W",
            ])
        #expect(
            rows(menu.items[2].submenu) == [
                "Undo · pageCommand: · ⌘Z · history.undo",
                "Redo · pageCommand: · ⇧⌘Z · history.redo",
                "-",
                "Cut · cut: · ⌘X", "Copy · copy: · ⌘C", "Paste · paste: · ⌘V",
                "Select All · pageCommand: · ⌘A · selection.all",
                "Deselect All · pageCommand: · selection.none", "-",
                "Find… · pageCommand: · ⌘F · view.search",
            ])
        #expect(
            rows(menu.items[3].submenu) == [
                "# Order", "Most Alike · pageCommand: · order.alike",
                "Closest Color · pageCommand: · order.nearest_color",
                "Best Match · pageCommand: · order.best_match",
                "Newest First · pageCommand: · order.newest",
                "Oldest First · pageCommand: · order.oldest",
                "By Color · pageCommand: · order.by_color", "-",
                "# Show", "All Kinds · pageCommand: · kinds.all",
                "Images · pageCommand: · kinds.image", "GIFs · pageCommand: · kinds.gif",
                "Videos · pageCommand: · kinds.video", "Links · pageCommand: · kinds.url",
                "Posts · pageCommand: · kinds.post", "Notes · pageCommand: · kinds.note",
                "Files · pageCommand: · kinds.file", "-",
                "# Card Size", "Small · pageCommand: · cards.small",
                "Medium · pageCommand: · cards.medium", "Large · pageCommand: · cards.large", "-",
                "See Everything · pageCommand: · everything.see",
                "Keep as Picture · pageCommand: · everything.keep", "-",
                "Show Inspector · pageCommand: · ⌘I · focus.inspector",
                "Hide Sidebar · pageCommand: · ⌃⌘S · rail.toggle", "-",
                "Larger Text · pageCommand: · text.larger",
                "Smaller Text · pageCommand: · text.smaller", "-",
                "Play · pageCommand: · ⌥⌘P · view.play",
                "Present · pageCommand: · ⌥⌘P · board.present", "-",
                "Command Palette… · pageCommand: · ⌘K · palette.open",
                "Full Screen · fullScreen: · ⌃⌘F",
            ])
        #expect(
            rows(menu.items[4].submenu) == [
                "Library · pageCommand: · mode.library",
                "Collections · pageCommand: · ⌘2 · mode.collections",
                "Boards · pageCommand: · ⌘3 · mode.boards", "-",
                "All · pageCommand: · view.all", "Inbox · pageCommand: · view.inbox",
                "Rediscover · pageCommand: · ⇧⌘R · view.rediscover",
                "Hidden · pageCommand: · view.hidden", "Trash · pageCommand: · view.trash", "-",
                "Sort Into Collections · pageCommand: · ⇧⌘I · inbox.sort", "-",
                "Go to Page… · pageCommand: · ⌥⌘G · focus.page",
            ])
        #expect(
            rows(menu.items[5].submenu) == [
                "Minimize · performMiniaturize: · ⌘M", "Zoom · performZoom:", "-",
                "Keep in Sight · pageCommand: · selection.inSight",
                "Bring Back Pictures in Sight · bringBackSights:",
                "Close Pictures in Sight · closeAllSights:", "-",
                "Squurl · showMainWindow:", "-", "Bring All to Front · arrangeInFront:",
            ])
        #expect(
            rows(menu.items[6].submenu) == [
                "Squurl Help · showHelp:", "What’s New · showWhatsNew:",
                "Sample Library · pageCommand: · library.sample",
            ])
        // The system's items go to the first responder; the app's and the page's to `Actions`.
        for item in menu.items.flatMap({ $0.submenu?.items ?? [] }) {
            let ours = item.action.map { MainMenu.Actions.shared.responds(to: $0) } ?? false
            #expect((item.target === MainMenu.Actions.shared) == ours, "\(item.title)")
        }
        // Shown only sometimes: Restart to Update, Most Alike, Closest Color, Best Match, Posts,
        // Window › Squurl. Never shown, there for its key: Full Screen.
        let hidden = menu.items.flatMap { $0.submenu?.items ?? [] }.filter(\.isHidden)
        #expect(
            hidden.map { $0.isSeparatorItem ? "-" : $0.title } == [
                "Restart to Update", "Most Alike", "Closest Color", "Best Match", "Posts",
                "Full Screen", "Squurl", "-",
            ])
    }

    @Test func installHandsTheSystemItsWindowServicesAndHelpMenus() throws {
        let app = NSApplication.shared
        defer {
            app.mainMenu = nil
            app.servicesMenu = nil
            app.helpMenu = nil
        }
        MainMenu.install()
        let menu = try #require(app.mainMenu)
        #expect(app.windowsMenu === menu.item(withTitle: "Window")?.submenu)
        #expect(
            app.servicesMenu === menu.items.first?.submenu?.item(withTitle: "Services")?.submenu)
        #expect(app.helpMenu === menu.item(withTitle: "Help")?.submenu)
    }

    @Test func theDebugBuildsNameReplacesSquurl() {
        let menu = MainMenu.make(appName: "Squurl Debug")
        let titles = menu.items.flatMap { $0.submenu?.items ?? [] }.map(\.title)
        for title in [
            "About Squurl Debug", "Hide Squurl Debug", "Quit Squurl Debug", "Squurl Debug Help",
        ] {
            #expect(titles.contains(title))
        }
        #expect(menu.items[5].submenu?.items[7].title == "Squurl Debug")
    }

    /// ⌃⌘F, as the menu bar gets it once the page has let it pass; not under a sheet.
    @Test func controlCommandFIsFullScreen() throws {
        defer { MainMenu.Actions.shared.reset() }
        var toggled = 0
        MainMenu.Actions.shared.toggleFullScreen = { toggled += 1 }
        let menu = MainMenu.make()
        func press(_ modifiers: NSEvent.ModifierFlags) throws -> Bool {
            menu.performKeyEquivalent(
                with: try #require(
                    NSEvent.keyEvent(
                        with: .keyDown, location: .zero, modifierFlags: modifiers, timestamp: 0,
                        windowNumber: 0, context: nil,
                        characters: modifiers.contains(.control) ? "\u{6}" : "f",
                        charactersIgnoringModifiers: "f", isARepeat: false, keyCode: 3)))
        }
        #expect(try press([.control, .command]))
        #expect(toggled == 1)
        _ = try press(.command)
        #expect(toggled == 1, "Find's key is not full screen's")
        MainMenu.Actions.shared.sheetUp = { true }
        _ = try press([.control, .command])
        #expect(toggled == 1)
    }

    @Test func settingsItemRunsTheHandler() throws {
        defer { MainMenu.Actions.shared.reset() }
        var opened = 0
        let item = try #require(
            MainMenu.make().items[0].submenu?.items.first { $0.title == "Settings\u{2026}" })
        let target = try #require(item.target as? MainMenu.Actions)
        #expect(!target.validateMenuItem(item), "disabled until the app sets a handler")
        MainMenu.onSettings { opened += 1 }
        #expect(target.validateMenuItem(item))
        target.showSettings(item)
        #expect(opened == 1)
    }

    /// The page gets no keys while a sheet (a file chooser, an alert) is up, so its Cmd+, does
    /// nothing there; the menu item matches it instead of opening Settings behind the sheet.
    @Test func settingsIsDisabledWhileASheetIsUp() throws {
        defer { MainMenu.Actions.shared.reset() }
        var opened = 0
        MainMenu.onSettings { opened += 1 }
        let target = MainMenu.Actions.shared
        target.sheetUp = { true }
        let item = NSMenuItem(title: "Settings\u{2026}", action: nil, keyEquivalent: ",")
        #expect(!target.validateMenuItem(item))
        target.showSettings(item)
        #expect(opened == 0)
    }

    /// ⌘0, ⌘1, ⌘= (⌘⇧= types "+") and ⌘- reach the focused view in the page: the web view offers
    /// a key to the page before the main menu, and no menu item claims these keys, with or
    /// without other modifiers.
    @Test func noItemTakesTheFocusedViewsKeys() {
        func all(_ menu: NSMenu) -> [NSMenuItem] {
            menu.items.flatMap { [$0] + ($0.submenu.map(all) ?? []) }
        }
        let taken = all(MainMenu.make()).filter { MainMenu.pageKeys.contains($0.keyEquivalent) }
        #expect(taken.map(\.title) == [])
        #expect(MainMenu.pageKeys == ["0", "1", "=", "+", "-"])
    }

    // MARK: The View menu's page item

    func hideSidebar() throws -> NSMenuItem {
        try #require(
            MainMenu.make().items.first { $0.title == "View" }?.submenu?.items.first {
                $0.representedObject as? String == "rail.toggle"
            })
    }

    func items(_ list: [[String: Any]]) -> String { json(["items": list]) }

    @Test func pageItemIsDisabledUntilThePageDescribesIt() throws {
        defer { MainMenu.Actions.shared.reset() }
        let item = try hideSidebar()
        let target = try #require(item.target as? MainMenu.Actions)
        MainMenu.onPageCommand { _ in }
        #expect(!target.validateMenuItem(item), "not described yet")
        _ = try MainMenu.setMenuItems(
            items([["command": "rail.toggle", "title": "Show Sidebar", "enabled": true]]))
        #expect(target.validateMenuItem(item))
        #expect(item.title == "Show Sidebar")
        _ = try MainMenu.setMenuItems(
            items([["command": "rail.toggle", "title": "Hide Sidebar", "enabled": false]]))
        #expect(!target.validateMenuItem(item))
        #expect(item.title == "Hide Sidebar")
        _ = try MainMenu.setMenuItems(items([]))
        #expect(!target.validateMenuItem(item), "left out of the list: disabled")
    }

    @Test(arguments: [
        #"{"items":[{"command":"rail.nope","title":"Hide Sidebar","enabled":true}]}"#,
        #"{"items":[{"command":"rail.toggle","title":"","enabled":true}]}"#,
        #"{"items":[{"command":"rail.toggle","title":""# + String(repeating: "a", count: 81)
            + #"","enabled":true}]}"#,
        #"{"items":[{"command":"rail.toggle","title":"Hide\u0007","enabled":true}]}"#,
        #"{"items":[{"command":"rail.toggle","title":"Hide\nSidebar","enabled":true}]}"#,
        #"{"items":[{"command":"rail.toggle","title":"Hide \u202eSidebar","enabled":true}]}"#,
        #"{"items":[{"command":"rail.toggle","title":"Hide \u2067Sidebar","enabled":true}]}"#,
        #"{"items":[{"command":"rail.toggle","title":"Hide \u061cSidebar","enabled":true}]}"#,
        #"{"items":[{"command":"rail.toggle","title":"Hide\u200bSidebar","enabled":true}]}"#,
        #"{"items":[{"command":"rail.toggle","title":"Hide\u2028Sidebar","enabled":true}]}"#,
        #"{"items":[{"command":"selection.openFile","title":"Open in A\ud83d\udc69\u200d\ud83d\udcbb","enabled":true}]}"#,
        #"{"items":[{"command":"rail.toggle","title":7,"enabled":true}]}"#,
        #"{"items":[{"command":7,"title":"Hide Sidebar","enabled":true}]}"#,
        #"{"items":[{"command":"rail.toggle","title":"Hide Sidebar"}]}"#,
        #"{"items":[{"command":"rail.toggle","title":"Hide Sidebar","enabled":"yes"}]}"#,
        #"{"items":[{"command":"rail.toggle","title":"Hide Sidebar","enabled":true,"checked":"yes"}]}"#,
        #"{"items":[{"command":"rail.toggle","title":"Hide Sidebar","enabled":true,"checked":null}]}"#,
        #"{"items":[{"command":"rail.toggle","title":"Hide Sidebar","enabled":true}],"editing":1}"#,
        #"{"items":[{"command":"rail.toggle","title":"Hide Sidebar","enabled":true}],"editing":null}"#,
        #"{"items":[],"editing":"true"}"#,
        #"{"items":[{"command":"rail.toggle","title":"","enabled":true}],"editing":true}"#,
        #"{"items":{}}"#, "{}", "[]", "null", "not json",
    ])
    func setMenuItemsRefusesAndChangesNothing(_ payload: String) throws {
        defer { MainMenu.Actions.shared.reset() }
        _ = try MainMenu.setMenuItems(
            items([["command": "rail.toggle", "title": "Show Sidebar", "enabled": true]]))
        let before = MainMenu.Actions.shared.pageStates
        #expect(throws: BridgeError.self) { try MainMenu.setMenuItems(payload) }
        do { _ = try MainMenu.setMenuItems(payload) } catch let error as BridgeError {
            #expect(error.code == "bad_request")
        }
        #expect(MainMenu.Actions.shared.pageStates == before)
        #expect(!MainMenu.Actions.shared.editing)
    }

    @Test func setMenuItemsTakesEightyCharacters() throws {
        defer { MainMenu.Actions.shared.reset() }
        let title = String(repeating: "a", count: 80)
        #expect(
            try MainMenu.setMenuItems(
                items([["command": "rail.toggle", "title": title, "enabled": true]])) == "null")
        #expect(MainMenu.Actions.shared.pageStates["rail.toggle"]?.title == title)
        // Characters as the person sees them; a look-alike letter is a letter, shown as named.
        for name in [String(repeating: "\u{1F1EB}\u{1F1F7}", count: 72), "Pr\u{0435}view"] {
            let open = "Open in " + name
            _ = try MainMenu.setMenuItems(
                items([["command": "selection.openFile", "title": open, "enabled": true]]))
            #expect(MainMenu.Actions.shared.pageStates["selection.openFile"]?.title == open)
        }
    }

    @Test func pageItemEmitsItsCommand() throws {
        defer { MainMenu.Actions.shared.reset() }
        var sent: [String] = []
        MainMenu.onPageCommand { sent.append($0) }
        let item = try hideSidebar()
        let target = try #require(item.target as? MainMenu.Actions)
        target.pageCommand(item)
        #expect(sent.isEmpty, "not described yet")
        _ = try MainMenu.setMenuItems(
            items([["command": "rail.toggle", "title": "Hide Sidebar", "enabled": true]]))
        #expect(NSApplication.shared.sendAction(item.action!, to: item.target, from: item))
        #expect(sent == [#"{"command":"rail.toggle"}"#])
    }

    // MARK: Every page item

    func pageItems(_ menu: NSMenu) -> [NSMenuItem] {
        menu.items.flatMap { $0.submenu?.items ?? [] }.filter { $0.representedObject is String }
    }

    func describe(
        _ ids: some Sequence<String>, enabled: Bool = true, checked: Set<String> = [],
        editing: Bool = false
    ) throws {
        let list: [[String: Any]] = ids.map {
            [
                "command": $0, "title": "T \($0)", "enabled": enabled,
                "checked": checked.contains($0),
            ]
        }
        _ = try MainMenu.setMenuItems(json(["items": list, "editing": editing]))
    }

    @Test func everyPageItemIsDisabledUntilDescribedThenAsDescribed() throws {
        defer { MainMenu.Actions.shared.reset() }
        let target = MainMenu.Actions.shared
        MainMenu.onPageCommand { _ in }
        let items = pageItems(MainMenu.make())
        #expect(Set(items.compactMap { $0.representedObject as? String }) == MainMenu.pageCommands)
        #expect(items.count == MainMenu.pageCommands.count, "each command once")
        for item in items { #expect(!target.validateMenuItem(item), "\(item.title)") }
        let on: Set = ["order.oldest", "kinds.gif", "cards.large", "mode.library", "view.all"]
        try describe(MainMenu.pageCommands, checked: on)
        for item in items {
            let id = try #require(item.representedObject as? String)
            #expect(target.validateMenuItem(item), "\(id)")
            #expect(item.title == "T \(id)")
            #expect(item.state == (on.contains(id) ? .on : .off), "\(id)")
        }
        try describe(MainMenu.pageCommands, enabled: false)
        for item in items { #expect(!target.validateMenuItem(item)) }
        // Closed, the window takes no page command.
        try describe(MainMenu.pageCommands)
        MainMenu.onWindow(open: { false }, show: {})
        for item in items { #expect(!target.validateMenuItem(item)) }
    }

    @Test func editingRoutesUndoRedoAndSelectAllToTheFieldAndDisablesTheSaveItems() throws {
        defer { MainMenu.Actions.shared.reset() }
        let target = MainMenu.Actions.shared
        var sent: [String] = []
        MainMenu.onPageCommand { sent.append($0) }
        let menu = MainMenu.make()
        NSApplication.shared.mainMenu = menu
        defer { NSApplication.shared.mainMenu = nil }
        let edit = try #require(menu.item(withTitle: "Edit")?.submenu)
        let undo = try #require(edit.item(withTitle: "Undo"))
        let redo = try #require(edit.item(withTitle: "Redo"))
        let all = try #require(edit.item(withTitle: "Select All"))
        try describe(MainMenu.pageCommands)
        #expect(
            undo.action == #selector(MainMenu.Actions.pageCommand(_:)) && undo.target === target)
        #expect(all.action == #selector(MainMenu.Actions.pageCommand(_:)))
        try describe(MainMenu.pageCommands, editing: true)
        #expect(undo.action == Selector(("undo:")) && undo.target == nil)
        #expect(redo.action == Selector(("redo:")) && redo.target == nil)
        #expect(all.action == #selector(NSText.selectAll(_:)) && all.target == nil)
        #expect(undo.title == "T history.undo")
        for item in pageItems(menu) where item.action == #selector(MainMenu.Actions.pageCommand(_:))
        {
            let id = try #require(item.representedObject as? String)
            #expect(target.validateMenuItem(item) == !MainMenu.savesCommands.contains(id), "\(id)")
            target.pageCommand(item)
        }
        #expect(!sent.contains(#"{"command":"selection.trash"}"#))
        #expect(sent.contains(#"{"command":"view.search"}"#))
        #expect(
            MainMenu.savesCommands == [
                "item.openFocused", "selection.reveal", "selection.openFile", "selection.hide",
                "selection.trash", "selection.all", "selection.none", "selection.inSight",
            ])
        try describe(MainMenu.pageCommands, editing: false)
        #expect(
            undo.action == #selector(MainMenu.Actions.pageCommand(_:)) && undo.target === target)
        #expect(all.target === target)
    }

    /// File › Add's open panel is a sheet: behind it no page item runs (File › Move to Trash
    /// once acted on the library behind the panel), Undo and Select All are the panel's fields',
    /// and everything comes back once it has gone. Settings… and About are off under it too.
    @Test func aSheetTurnsThePageItemsOffAndGivesTheFieldItsEditItems() throws {
        defer { MainMenu.Actions.shared.reset() }
        let target = MainMenu.Actions.shared
        var sent: [String] = []
        MainMenu.onPageCommand { sent.append($0) }
        MainMenu.onSettings {}
        MainMenu.onSettingsPage { _ in }
        let menu = MainMenu.make()
        NSApplication.shared.mainMenu = menu
        defer { NSApplication.shared.mainMenu = nil }
        let edit = try #require(menu.item(withTitle: "Edit")?.submenu)
        let undo = try #require(edit.item(withTitle: "Undo"))
        let all = try #require(edit.item(withTitle: "Select All"))
        let trash = try #require(
            pageItems(menu).first { $0.representedObject as? String == "selection.trash" })
        try describe(MainMenu.pageCommands)
        #expect(target.validateMenuItem(trash))

        var up = true
        target.sheetUp = { up }
        // Not refreshed yet (the menu bar validates before the sheet's notice is handled).
        #expect(!target.validateMenuItem(trash))
        target.pageCommand(trash)
        MainMenu.refresh(menu)
        #expect(undo.action == Selector(("undo:")) && undo.target == nil)
        #expect(all.action == #selector(NSText.selectAll(_:)) && all.target == nil)
        for item in pageItems(menu) where item.action == #selector(MainMenu.Actions.pageCommand(_:))
        {
            #expect(!target.validateMenuItem(item), "\(item.representedObject ?? "")")
            target.pageCommand(item)
        }
        #expect(sent.isEmpty)
        let about = NSMenuItem(
            title: "About", action: #selector(MainMenu.Actions.showAbout(_:)), keyEquivalent: "")
        #expect(!target.validateMenuItem(about))

        up = false
        MainMenu.refresh(menu)
        #expect(
            undo.action == #selector(MainMenu.Actions.pageCommand(_:)) && undo.target === target)
        #expect(all.action == #selector(MainMenu.Actions.pageCommand(_:)))
        #expect(target.validateMenuItem(trash))
        target.pageCommand(trash)
        #expect(sent == [#"{"command":"selection.trash"}"#])
        #expect(target.validateMenuItem(about))
    }

    @Test func mostAlikeShowsOnlyWhileItCanRun() throws {
        defer { MainMenu.Actions.shared.reset() }
        let menu = MainMenu.make()
        NSApplication.shared.mainMenu = menu
        defer { NSApplication.shared.mainMenu = nil }
        let alike = try #require(pageItems(menu).first { $0.title == "Most Alike" })
        #expect(alike.isHidden)
        try describe(["order.alike"])
        #expect(!alike.isHidden)
        try describe(["order.alike"], enabled: false)
        #expect(alike.isHidden)
        // Closest Color the same: under a Color chip only, in Most Alike's place.
        let closest = try #require(pageItems(menu).first { $0.title == "Closest Color" })
        #expect(closest.isHidden)
        try describe(["order.nearest_color"], checked: ["order.nearest_color"])
        #expect(!closest.isHidden && closest.state == .on)
        try describe(["order.nearest_color"], enabled: false)
        #expect(closest.isHidden)
        // And Best Match, while a search has words.
        let best = try #require(pageItems(menu).first { $0.title == "Best Match" })
        #expect(best.isHidden)
        try describe(["order.best_match"], checked: ["order.best_match"])
        #expect(!best.isHidden && best.state == .on)
        try describe(["order.best_match"], enabled: false)
        #expect(best.isHidden)
        // And Posts, once the library holds one.
        let posts = try #require(pageItems(menu).first { $0.title == "Posts" })
        #expect(posts.isHidden)
        try describe(["kinds.post"])
        #expect(!posts.isHidden)
    }

    /// The app's items carry a symbol as the system's do; the system's items are left to it, and
    /// an item that carries a check has none.
    @Test func theAppsItemsCarryTheirSymbols() throws {
        defer { MainMenu.Actions.shared.reset() }
        let symbols: [String: String] = [
            "About Squurl": "info.circle", "Check for Updates…": "arrow.down.circle",
            "Restart to Update": "arrow.clockwise", "Settings…": "gearshape",
            "New Collection": "folder.badge.plus", "New Board": "rectangle.3.group",
            "Keep Search": "text.magnifyingglass",
            "Add…": "plus", "Bring In a Folder…": "square.and.arrow.down",
            "Save Collection as File…": "square.and.arrow.up",
            "Open": "arrow.up.forward.square", "Show in Finder": "folder",
            "Open in Default App": "arrow.up.forward.app", "Hide": "eye.slash",
            "Save New Items Here": "tray.and.arrow.down", "Move to Trash": "trash",
            "Undo": "arrow.uturn.backward", "Redo": "arrow.uturn.forward",
            "Select All": "checkmark.circle",
            "Find…": "magnifyingglass", "Show Inspector": "sidebar.right",
            "Hide Sidebar": "sidebar.left", "Larger Text": "textformat.size.larger",
            "Smaller Text": "textformat.size.smaller", "Play": "play",
            "Present": "play.rectangle", "Command Palette…": "command",
            "Open Another Library…": "books.vertical",
            "Squurl Help": "questionmark.circle", "What’s New": "sparkles",
            "Sample Library": "photo.on.rectangle", "Keep in Sight": "pip",
            "Bring Back Pictures in Sight": "pip.enter", "Close Pictures in Sight": "pip.remove",
        ]
        for name in Set(symbols.values) {
            #expect(
                NSImage(systemSymbolName: name, accessibilityDescription: nil) != nil, "\(name)")
        }
        let menu = MainMenu.make()
        var seen: Set<String> = []
        for item in menu.items.flatMap({ $0.submenu?.items ?? [] }) where !item.isSeparatorItem {
            guard let name = symbols[item.title] else {
                // The system gives its own items theirs; the app's other items have none.
                if item.target === MainMenu.Actions.shared {
                    #expect(item.image == nil, "\(item.title)")
                }
                continue
            }
            seen.insert(item.title)
            let want = try #require(MainMenu.symbolImage(name))
            let image = try #require(item.image, "\(item.title)")
            #expect(image.tiffRepresentation == want.tiffRepresentation, "\(item.title): \(name)")
        }
        #expect(seen == Set(symbols.keys))
    }

    /// They need no page and no window: a picture may be all there is of Squurl on the screen.
    @Test func picturesInSightAreBroughtBackAndClosedWithoutAWindow() throws {
        defer { MainMenu.Actions.shared.reset() }
        let target = MainMenu.Actions.shared
        MainMenu.onWindow(open: { false }, show: {})
        let window = try #require(MainMenu.make().item(withTitle: "Window")?.submenu)
        let items = try ["Bring Back Pictures in Sight", "Close Pictures in Sight"].map {
            try #require(window.item(withTitle: $0))
        }
        #expect(!items.contains(where: target.validateMenuItem))
        var done: [String] = []
        target.hasSights = { true }
        target.bringSightsBack = { done.append("back") }
        target.closeSights = { done.append("closed") }
        #expect(items.allSatisfy(target.validateMenuItem))
        for item in items { target.perform(try #require(item.action), with: item) }
        #expect(done == ["back", "closed"])
    }

    @Test func windowSquurlShowsOnlyWhileTheWindowIsClosed() throws {
        defer { MainMenu.Actions.shared.reset() }
        let target = MainMenu.Actions.shared
        var open = true
        var shown = 0
        MainMenu.onWindow(open: { open }, show: { shown += 1 })
        let window = try #require(MainMenu.make().item(withTitle: "Window")?.submenu)
        let reopen = try #require(window.items.first { $0.title == "Squurl" })
        let sights = [
            "Keep in Sight", "Bring Back Pictures in Sight", "Close Pictures in Sight",
        ]
        // What shows: never two separators in a row.
        func visible() -> [String] {
            window.items.filter { !$0.isHidden }.map { $0.isSeparatorItem ? "-" : $0.title }
        }
        #expect(visible() == ["Minimize", "Zoom", "-"] + sights + ["-", "Bring All to Front"])
        #expect(reopen.isHidden)
        #expect(!target.validateMenuItem(reopen))
        target.showMainWindow(reopen)
        #expect(shown == 0)
        open = false
        target.menuNeedsUpdate(window)
        #expect(
            visible() == ["Minimize", "Zoom", "-"] + sights + [
                "-", "Squurl", "-", "Bring All to Front",
            ])
        #expect(!reopen.isHidden)
        #expect(target.validateMenuItem(reopen))
        target.showMainWindow(reopen)
        #expect(shown == 1)
        open = true
        target.menuNeedsUpdate(window)
        #expect(reopen.isHidden)
        #expect(visible() == ["Minimize", "Zoom", "-"] + sights + ["-", "Bring All to Front"])
    }

    @Test func checkForUpdatesIsHiddenWithoutTheFeedOnly() throws {
        defer { MainMenu.Actions.shared.reset() }
        let target = MainMenu.Actions.shared
        var reason: UpdateState.Reason? = .notSetUp
        MainMenu.onUpdates(check: {}, restart: {}, phase: { .off }, reason: { reason })
        let app = try #require(MainMenu.make().items.first?.submenu)
        let check = try #require(app.item(withTitle: "Check for Updates…"))
        #expect(check.isHidden)
        reason = .notInApplications
        target.menuNeedsUpdate(app)
        #expect(!check.isHidden)
        #expect(!target.validateMenuItem(check), "disabled while off, as built")
    }

    @Test func aboutWhatsNewAndHelp() throws {
        defer { MainMenu.Actions.shared.reset() }
        let target = MainMenu.Actions.shared
        var pages: [String] = []
        var opened: [URL] = []
        let menu = MainMenu.make()
        let about = try #require(menu.items.first?.submenu?.items.first)
        let help = try #require(menu.item(withTitle: "Help")?.submenu)
        #expect(!target.validateMenuItem(about), "disabled until the app sets a handler")
        #expect(!target.validateMenuItem(help.items[0]))
        MainMenu.onSettingsPage { pages.append($0) }
        MainMenu.onHelp { opened.append($0) }
        for item in [about, help.items[0], help.items[1]] {
            #expect(target.validateMenuItem(item))
            #expect(NSApplication.shared.sendAction(item.action!, to: item.target, from: item))
        }
        #expect(pages == ["about", "whats-new"])
        #expect(opened == [URL(string: "https://squurl.com/guides")!])
        target.sheetUp = { true }
        #expect(!target.validateMenuItem(about))
    }
}
