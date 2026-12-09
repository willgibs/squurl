import AppKit
import Testing

@testable import SquurlShell

@MainActor @Suite struct MainMenuTests {
    struct Entry: Equatable {
        var title: String
        var action: String?
        var key: String
        var modifiers: NSEvent.ModifierFlags

        init(
            _ title: String, _ action: String?, _ key: String = "",
            _ modifiers: NSEvent.ModifierFlags = []
        ) {
            self.title = title
            self.action = action
            self.key = key
            self.modifiers = modifiers
        }

        static func == (a: Entry, b: Entry) -> Bool {
            a.title == b.title && a.action == b.action && a.key == b.key
                && a.modifiers.rawValue == b.modifiers.rawValue
        }
    }

    func entries(_ menu: NSMenu?) -> [Entry] {
        (menu?.items ?? []).filter { !$0.isSeparatorItem }.map {
            Entry(
                $0.title, $0.action.map(NSStringFromSelector), $0.keyEquivalent,
                $0.keyEquivalent.isEmpty
                    ? [] : $0.keyEquivalentModifierMask.intersection(.deviceIndependentFlagsMask))
        }
    }

    @Test func standardMenusOnly() throws {
        let menu = MainMenu.make()
        #expect(menu.items.map { $0.submenu?.title } == ["Squurl", "File", "Edit", "Window"])
        #expect(
            entries(menu.items[0].submenu) == [
                Entry("About Squurl", "orderFrontStandardAboutPanel:"),
                Entry("Check for Updates…", "checkForUpdates:"),
                Entry("Restart to Update", "restartToUpdate:"),
                Entry("Settings…", "showSettings:", ",", .command),
                Entry("Hide Squurl", "hide:", "h", .command),
                Entry("Hide Others", "hideOtherApplications:", "h", [.command, .option]),
                Entry("Show All", "unhideAllApplications:"),
                Entry("Quit Squurl", "terminate:", "q", .command),
            ])
        #expect(
            entries(menu.items[1].submenu) == [
                Entry("Close Window", "performClose:", "w", .command)
            ]
        )
        #expect(
            entries(menu.items[2].submenu) == [
                Entry("Undo", "undo:", "z", .command),
                Entry("Redo", "redo:", "z", [.command, .shift]),
                Entry("Cut", "cut:", "x", .command),
                Entry("Copy", "copy:", "c", .command),
                Entry("Paste", "paste:", "v", .command),
                Entry("Select All", "selectAll:", "a", .command),
            ])
        #expect(
            entries(menu.items[3].submenu) == [
                Entry("Minimize", "performMiniaturize:", "m", .command),
                Entry("Zoom", "performZoom:"),
                Entry("Bring All to Front", "arrangeInFront:"),
            ])
        // No targets except Settings… and the two update items: every item goes to the first
        // responder.
        let targeted = ["Settings…", "Check for Updates…", "Restart to Update"]
        for item in menu.items.flatMap({ $0.submenu?.items ?? [] })
        where !targeted.contains(item.title) {
            #expect(item.target == nil)
        }
    }

    @Test func settingsSitsAfterAboutBetweenSeparators() throws {
        let app = try #require(MainMenu.make().items[0].submenu)
        #expect(
            app.items.map { $0.isSeparatorItem ? "-" : $0.title } == [
                "About Squurl", "Check for Updates\u{2026}", "Restart to Update", "-",
                "Settings\u{2026}", "-", "Hide Squurl", "Hide Others",
                "Show All", "-", "Quit Squurl",
            ])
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
}
