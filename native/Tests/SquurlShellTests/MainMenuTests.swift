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
        // No targets: every item goes to the first responder (the web view, a text field).
        for item in menu.items.flatMap({ $0.submenu?.items ?? [] }) {
            #expect(item.target == nil)
        }
    }
}
