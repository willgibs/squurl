import AppKit
import Foundation
import SquurlModels
import Testing
import WebKit

@testable import SquurlShell

/// Squurl from any app, without a key taken, a panel shown or the keyboard asked for.
@MainActor @Suite struct AnyAppShortcutTests {
    let folder = FileManager.default.temporaryDirectory.appending(
        path: "squurl-any-app-\(UUID().uuidString)", directoryHint: .isDirectory)
    let keys = NoShortcuts()

    init() throws {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    }

    func shortcut(_ pressed: @escaping @MainActor () -> Void = {}) -> AnyAppShortcut {
        AnyAppShortcut(
            registrar: keys, file: AnyAppShortcut.file(in: folder), pressed: pressed)
    }

    /// The one that must never fail: a copy that no person started has no way to a key or a screen.
    @Test func onlyAPersonsCopyCanTakeAKeyOrShowThePanel() throws {
        #expect(SystemShortcuts.ofPersonsCopy() == nil)
        #expect(PersonsStage.ofPersonsCopy() == nil)

        let app = URL(filePath: "/Applications/Squurl.app")
        func isOne(
            _ bundle: URL = app, _ policy: NSApplication.ActivationPolicy = .regular,
            quietly: Bool = false, bySystem: Bool = true, _ arguments: [String] = [],
            _ environment: [String: String] = [:]
        ) -> Bool {
            PersonsCopy.isOne(
                bundle: bundle, policy: policy, startedQuietly: quietly, startedBySystem: bySystem,
                arguments: arguments, environment: environment)
        }
        #expect(isOne())
        #expect(!isOne(URL(filePath: "/tmp/SquurlPackageTests.xctest")))
        #expect(!isOne(.init(filePath: "/tmp"), .regular))
        #expect(!isOne(app, .accessory) && !isOne(app, .prohibited))
        #expect(!isOne(quietly: true))
        #expect(!isOne(bySystem: false))
        #expect(!isOne(app, .regular, ["Squurl", "--smoke"]))
        #expect(!isOne(app, .regular, ["Squurl", "--bench-boards"]))
        #expect(!isOne(app, .regular, ["Squurl", "--pictures", "/tmp/x"]))
        #expect(!isOne(app, .regular, ["Squurl", "--off-screen"]))
        #expect(!isOne(app, .regular, ["Squurl", "--smok"]))
        #expect(!isOne(app, .regular, ["Squurl", "--library", "/tmp/x"]))
        #expect(!isOne(app, .regular, ["Squurl", "--help"]))
        #expect(!isOne(app, .regular, [], ["XCTestConfigurationFilePath": "x"]))
    }

    /// The system's call stands in one place, behind that question, and the stage that shows the panel
    /// is made nowhere else.
    @Test func theSystemsCallIsMadeInOnePlace() throws {
        let native = URL(filePath: #filePath).deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        var calls: [String: Int] = [:]
        for folder in ["Sources", "App/Sources"] {
            let files = FileManager.default.enumerator(
                at: native.appending(path: folder), includingPropertiesForKeys: nil)
            while let file = files?.nextObject() as? URL {
                guard file.pathExtension == "swift" else { continue }
                let text = try String(contentsOf: file, encoding: .utf8)
                for call in [
                    "RegisterEventHotKey(", "InstallEventHandler(", "addGlobalMonitorForEvents(",
                    "CGEventTapCreate", "tapCreate(", "SystemShortcuts()", "PersonsStage()",
                ] {
                    let n = text.components(separatedBy: call).count - 1
                    if n > 0 { calls["\(file.lastPathComponent) \(call)", default: 0] += n }
                }
            }
        }
        #expect(
            calls == [
                "ShortcutRegistrar.swift RegisterEventHotKey(": 1,
                "ShortcutRegistrar.swift InstallEventHandler(": 1,
                "ShortcutRegistrar.swift SystemShortcuts()": 1,
                "AnyAppPanel.swift PersonsStage()": 1,
            ])
    }

    @Test func offUntilChosenThenKeptForTheNextStart() throws {
        let first = shortcut()
        first.start()
        #expect(first.shortcut == nil && keys.held == nil)

        try first.choose(.suggestion)
        #expect(first.works && keys.held == .suggestion)
        let again = NoShortcuts()
        let next = AnyAppShortcut(registrar: again, file: AnyAppShortcut.file(in: folder)) {}
        next.start()
        #expect(next.works && again.held == .suggestion)

        try next.choose(nil)
        #expect(again.held == nil)
        let last = AnyAppShortcut(registrar: keys, file: AnyAppShortcut.file(in: folder)) {}
        last.start()
        #expect(last.shortcut == nil)
    }

    @Test func aRefusedOneChangesNothing() throws {
        let one = shortcut()
        try one.choose(.suggestion)
        keys.system = [SystemShortcut(keyCode: 49, modifiers: UInt32(256))]  // ⌘Space
        func refusal(_ code: String, _ modifiers: Set<PanelShortcut.Modifier>)
            -> PanelShortcut.Refusal?
        {
            do {
                try one.choose(PanelShortcut(code, modifiers))
                return nil
            } catch { return error }
        }
        #expect(refusal("Space", [.command]) == .system)
        #expect(refusal("KeyC", [.command]) == .apps)
        #expect(refusal("KeyZ", [.command, .shift]) == .apps)
        #expect(refusal("KeyS", [.option]) == .modifier)
        #expect(refusal("KeyS", [.shift]) == .modifier)
        #expect(refusal("Enter", [.command]) == .key)
        #expect(refusal("NumpadAdd", [.control]) == .key)
        #expect(one.shortcut == .suggestion && one.works && keys.held == .suggestion)
        keys.gives = false
        #expect(refusal("KeyJ", [.command, .control]) == .refused)
        #expect(one.shortcut == .suggestion && !one.works)
        keys.gives = true
        #expect(refusal("F13", []) == nil)
        #expect(refusal("IntlYen", [.control, .command]) == nil)
    }

    /// While a new one is pressed in Settings the old one opens nothing.
    @Test func pausedItIsAnyOtherKey() throws {
        let one = shortcut()
        try one.choose(.suggestion)
        one.pause(true)
        #expect(keys.held == nil)
        one.pause(false)
        #expect(keys.held == .suggestion && one.works)
        let off = shortcut()
        off.pause(true)
        off.pause(false)
        #expect(off.shortcut == nil)
    }

    /// Another app had the key when Squurl started, and has quit since: opening Settings is enough.
    @Test func aKeyThatIsFreeAgainIsTaken() async throws {
        try shortcut().choose(.suggestion)
        keys.gives = false
        let one = shortcut()
        one.start()
        #expect(one.shortcut == .suggestion && !one.works)
        let bridge = ShellBridge(commandHandler: { _, _ in "null" }, isAllowedOrigin: { _ in true })
        one.register(on: bridge)
        keys.gives = true
        let said = try await bridge.answer(
            BridgeRequest(command: "shell.anyAppShortcut", payload: "{}"))
        #expect(one.works && keys.held == .suggestion && said.contains(#""works":true"#))
    }

    @Test func damageReadsAsOff() throws {
        for text in ["", "[]", #"{"shortcut":{"code":"Space","modifiers":["hyper"]}}"#] {
            try Data(text.utf8).write(to: AnyAppShortcut.file(in: folder))
            #expect(AnyAppShortcut.load(from: AnyAppShortcut.file(in: folder)) == nil)
        }
    }

    @Test func whatSettingsHears() throws {
        let one = shortcut()
        func state(_ text: String) throws -> NSDictionary {
            try #require(JSONSerialization.jsonObject(with: Data(text.utf8)) as? NSDictionary)
        }
        #expect(try state(one.state())["keys"] is NSNull)
        try one.choose(.suggestion)
        let on = try state(one.state(refused: .system))
        #expect(on["keys"] as? [String] == ["⌃", "⇧", "Space"])
        #expect(on["works"] as? Bool == true && on["refused"] as? String == "system")
    }

    @Test func modifiersAreReadEitherWayTheListWritesThem() {
        #expect(SystemShortcuts.known(0x100 | 0x1000) == 0x1100)
        let cocoa = NSEvent.ModifierFlags([.command, .control, .function]).rawValue
        #expect(SystemShortcuts.known(Int(cocoa)) == 0x1100)
    }
}

@MainActor @Suite struct AnyAppPanelTests {
    /// Counts what it is asked; shows nothing.
    final class Stage: PanelStage {
        var asked: [String] = []
        var withPerson = true
        func raise(_ panel: AnyAppPanel) {
            asked.append("raise")
            clear(panel)
        }
        func giveBackKeys(_ panel: AnyAppPanel) { asked.append("give back") }
        func show(_ panel: AnyAppPanel) {
            asked.append("show")
            (panel.alphaValue, panel.ignoresMouseEvents) = (1, false)
        }
        func clear(_ panel: AnyAppPanel) {
            (panel.alphaValue, panel.ignoresMouseEvents) = (0, true)
        }
        func isWithPerson(_ panel: AnyAppPanel) -> Bool { withPerson }
    }

    let stage = Stage()
    let effects = FakeHostEffects()

    func controller(shown: @escaping @MainActor (String) -> Void = { _ in }) -> AnyAppController {
        AnyAppController(
            AnyAppController.Surroundings(
                url: URL(string: "about:blank#any-app")!, isAllowedOrigin: { _ in true },
                configuration: { _, _ in WKWebViewConfiguration() }, resolver: NoMediaResolver(),
                effects: { effects }, preferences: { ["a": "b"] }, connect: { nil },
                showItem: shown), stage: stage)
    }

    func ask(_ c: AnyAppController, _ command: String, _ payload: String = "{}") async throws {
        let made = try #require(c.made)
        _ = try await made.bridge.answer(BridgeRequest(command: command, payload: payload))
    }

    /// Opened, drawn, and seen.
    func opened(_ c: AnyAppController) async throws -> AnyAppPanel {
        c.open()
        try await ask(c, "shell.anyAppReady")
        try await ask(c, "shell.anyAppDrawn")
        #expect(c.state == .open)
        return try #require(c.made?.panel)
    }

    @Test func theKeyOpensAndTheKeyCloses() async throws {
        let c = controller()
        c.toggle()
        #expect(c.state == .opening && stage.asked == ["raise"])
        try await ask(c, "shell.anyAppReady")
        try await ask(c, "shell.anyAppDrawn")
        #expect(stage.asked == ["raise", "show"] && c.lastOpening?.cold == true)
        c.toggle()
        #expect(c.state == .away)
        _ = try await opened(c)
        #expect(c.lastOpening?.cold == false)
        try await ask(c, "shell.anyAppClose")
        #expect(c.state == .away)
        c.letGo()
        #expect(c.made == nil)
    }

    /// The panel is out of the way once the picture has left it, gone after a drop, and back as it was
    /// when the drag is given up.
    @Test func aDragFindsTheAppUnderneath() async throws {
        let c = controller()
        let panel = try await opened(c)
        panel.setGlassHeight(200)
        let glass = panel.glassOnScreen
        c.dragBegan()
        c.dragMoved(to: NSPoint(x: glass.midX, y: glass.midY))
        #expect(panel.alphaValue == 1 && !panel.ignoresMouseEvents)
        // Below the glass but still over the clear part of the window: already the app underneath.
        c.dragMoved(to: NSPoint(x: glass.midX, y: glass.minY - 5))
        #expect(panel.alphaValue == 0 && panel.ignoresMouseEvents)
        c.buttonHeld = { true }
        c.toggle()
        #expect(c.state == .dragging(aside: true), "the key does nothing meanwhile")
        c.dragEnded([])
        #expect(c.state == .open && panel.alphaValue == 1 && !panel.ignoresMouseEvents)

        c.dragBegan()
        c.dragMoved(to: NSPoint(x: glass.minX - 50, y: glass.midY))
        c.dragEnded(.copy)
        #expect(c.state == .away)

        // Its end was never told: the key still puts the panel away.
        _ = try await opened(c)
        c.dragBegan()
        c.buttonHeld = { false }
        c.toggle()
        #expect(c.state == .away)
    }

    @Test func aDragGivenUpAfterThePersonWentOnDoesNotComeBack() async throws {
        let c = controller()
        _ = try await opened(c)
        c.dragBegan()
        c.windowDidResignKey(Notification(name: NSWindow.didResignKeyNotification))
        #expect(c.state == .dragging(aside: false))
        c.dragEnded([])
        #expect(c.state == .away)
    }

    @Test func copyingGivesTheKeysBackAndGoes() async throws {
        let c = controller()
        let panel = try await opened(c)
        try await ask(c, "shell.anyAppCopied")
        #expect(c.state == .copied && stage.asked.last == "give back")
        #expect(!panel.canBecomeKey && panel.ignoresMouseEvents)
        // Giving the keys back tells the delegate, which must not take the word away.
        c.windowDidResignKey(Notification(name: NSWindow.didResignKeyNotification))
        #expect(c.state == .copied)
        c.toggle()
        #expect(c.state == .opening && panel.canBecomeKey, "the key opens it anew meanwhile")
    }

    @Test func clickingElsewherePutsItAway() async throws {
        let c = controller()
        _ = try await opened(c)
        c.windowDidResignKey(Notification(name: NSWindow.didResignKeyNotification))
        #expect(c.state == .away)
    }

    @Test func openingInSquurlPutsItAwayFirst() async throws {
        var shown: [String] = []
        let c = controller { shown.append($0) }
        _ = try await opened(c)
        try await ask(c, "shell.anyAppShow", #"{"itemId":"itm_01"}"#)
        #expect(shown == ["itm_01"] && c.state == .away)
        await #expect(throws: BridgeError.self) {
            try await ask(c, "shell.anyAppShow", #"{"itemId":"../x"}"#)
        }
    }

    /// Its page can do no more than the panel needs.
    @Test func itsBridgeIsShort() async throws {
        let c = controller()
        _ = try await opened(c)
        #expect(
            c.made?.bridge.registeredCommands == [
                "shell.anyAppClose", "shell.anyAppCopied", "shell.anyAppDrawn",
                "shell.anyAppHeight", "shell.anyAppReady", "shell.anyAppShow",
                "shell.anyAppTakesKeys", "shell.beginFileDrag", "shell.copyPicture",
                "shell.copyText", "shell.keepInSight", "shell.loadPreferences",
            ])
        let reading = PanelSession.reading({ _, _ in "answered" }, PanelMedia(NoMediaResolver()))
        #expect(try await reading("core.request", #"{"command":"items.query"}"#) == "answered")
        for command in ["items.trash", "items.update", "clients.list", ""] {
            await #expect(throws: BridgeError.self) {
                try await reading("core.request", #"{"command":"\#(command)"}"#)
            }
        }
    }

    /// Squurl's menu bar is not the one the person sees: no key reaches it from the panel.
    @Test func noKeyReachesTheMenuBar() async throws {
        let c = controller()
        let panel = try await opened(c)
        func press(_ key: String, _ flags: NSEvent.ModifierFlags) throws -> Bool {
            let event = try #require(
                NSEvent.keyEvent(
                    with: .keyDown, location: .zero, modifierFlags: flags, timestamp: 0,
                    windowNumber: panel.windowNumber, context: nil, characters: key,
                    charactersIgnoringModifiers: key, isARepeat: false, keyCode: 0))
            return panel.performKeyEquivalent(with: event)
        }
        for key in ["q", "h", ",", "n", "c", "a", "z"] { #expect(try press(key, .command)) }
        #expect(c.state == .open)
        #expect(try press("w", .command))
        #expect(c.state == .away)
    }

    @Test func itsPlaceOnAScreen() {
        let laptop = AnyAppPanel.place(on: CGRect(x: 0, y: 70, width: 1440, height: 800))
        #expect(laptop == CGRect(x: 360, y: 270, width: 720, height: 440))
        let beside = AnyAppPanel.place(on: CGRect(x: -1920, y: 0, width: 1920, height: 1080))
        #expect(beside.midX == -960 && beside.maxY == 864)
        let small = AnyAppPanel.place(on: CGRect(x: 0, y: 0, width: 640, height: 400))
        #expect(small.maxY == 400)
    }

    /// The page's numbers and the window's are the same.
    @Test func thePageIsLaidOutForThisSize() throws {
        let root = URL(filePath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        let page = try String(
            contentsOf: root.appending(path: "packages/app/src/any-app/AnyApp.tsx"), encoding: .utf8
        )
        #expect(page.contains("PANEL = { width: 720, height: 440 }"))
        let tokens = try String(
            contentsOf: root.appending(path: "packages/tokens/src/tokens.css"), encoding: .utf8)
        #expect(tokens.contains("--sq-radius-float: \(Int(AnyAppPanel.radius))px"))
    }
}
