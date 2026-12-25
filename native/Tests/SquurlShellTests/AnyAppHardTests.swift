import AppKit
import Foundation
import SquurlModels
import Testing
import WebKit

@testable import SquurlShell

/// Squurl from any app where something goes wrong or comes too early: nothing shown, no key taken.
@MainActor @Suite(.serialized) struct AnyAppHardTests {
    typealias Stage = AnyAppPanelTests.Stage

    let stage = Stage()
    let effects = FakeHostEffects()

    /// A page of the test's own that opens and takes keys as the real one does.
    static let page = """
        <!doctype html><meta charset="utf-8"><input id="field" value="left over">
        <script>
        const tell = (what) => window.squurlBridge.request(what, "{}").catch(() => {});
        window.squurlBridge.subscribe("shell.anyAppOpened", () => {
          field.value = "";
          field.focus();
          tell("shell.anyAppTakesKeys");
        });
        </script>
        """

    func controller(_ url: String = "about:blank#any-app") throws -> AnyAppController {
        AnyAppController(
            AnyAppController.Surroundings(
                url: try #require(URL(string: url)), isAllowedOrigin: { _ in true },
                configuration: { bridge, _ in
                    let configuration = WKWebViewConfiguration()
                    configuration.preferences.inactiveSchedulingPolicy = .none
                    configuration.websiteDataStore = .nonPersistent()
                    bridge.install(in: configuration)
                    return configuration
                }, resolver: NoMediaResolver(), effects: { effects },
                preferences: { [:] }, connect: { nil }, showItem: { _ in }), stage: stage)
    }

    func ask(_ c: AnyAppController, _ command: String, _ payload: String = "{}") async throws {
        let made = try #require(c.made)
        _ = try await made.bridge.answer(BridgeRequest(command: command, payload: payload))
    }

    func opened(_ c: AnyAppController) async throws -> AnyAppPanel {
        c.open()
        try await ask(c, "shell.anyAppReady")
        try await ask(c, "shell.anyAppDrawn")
        return try #require(c.made?.panel)
    }

    func press(
        _ text: String, on panel: AnyAppPanel, code: UInt16, again: Bool = false,
        _ flags: NSEvent.ModifierFlags = []
    ) throws {
        for type in [NSEvent.EventType.keyDown, .keyUp] where !(again && type == .keyUp) {
            panel.sendEvent(
                try #require(
                    NSEvent.keyEvent(
                        with: type, location: .zero, modifierFlags: flags,
                        timestamp: ProcessInfo.processInfo.systemUptime,
                        windowNumber: panel.windowNumber, context: nil, characters: text,
                        charactersIgnoringModifiers: text, isARepeat: again, keyCode: code)))
        }
    }

    /// A person presses the shortcut and types on: the page is not there yet, and on a busy Mac it
    /// comes so late that the panel was shown without it.
    @Test(arguments: [false, true])
    func lettersTypedBeforeThePageIsThereAreInTheField(late: Bool) async throws {
        let html = Data(Self.page.utf8).base64EncodedString()
        let c = try controller("data:text/html;base64,\(html)")
        c.open()
        let made = try #require(c.made)
        made.bridge.requestFrames = {}
        try press(" ", on: made.panel, code: 49, again: true)  // the shortcut's own key, still held
        for (letter, code) in [("r", 15), ("e", 14), ("d", 2)] {
            try press(letter, on: made.panel, code: UInt16(code))
        }
        let web = made.webView
        func value() async throws -> String {
            try await web.callAsyncJavaScript(
                "return document.getElementById('field')?.value ?? 'no page'", arguments: [:],
                in: nil, contentWorld: .page) as? String ?? ""
        }
        for _ in 0..<2000 where try await value() == "no page" {
            try await Task.sleep(for: .milliseconds(10))
        }
        if late { try await ask(c, "shell.anyAppDrawn") }
        try await ask(c, "shell.anyAppReady")
        made.bridge.deliverNextBatch()
        for _ in 0..<300 where try await value() != "red" {
            try await Task.sleep(for: .milliseconds(10))
        }
        #expect(try await value() == "red")
    }

    /// The window goes on, clear, below a small glass: a click there is meant for the app underneath.
    @Test func aClickBelowTheGlassPutsItAway() async throws {
        let c = try controller()
        let panel = try await opened(c)
        panel.setGlassHeight(172)
        func click(_ y: CGFloat) throws {
            panel.sendEvent(
                try #require(
                    NSEvent.mouseEvent(
                        with: .leftMouseDown, location: NSPoint(x: 300, y: y), modifierFlags: [],
                        timestamp: 0, windowNumber: panel.windowNumber, context: nil,
                        eventNumber: 1,
                        clickCount: 1, pressure: 1)))
        }
        try click(400)
        #expect(c.state == .open)
        try click(100)
        #expect(c.state == .away)
    }

    /// What is hidden or in the Trash is not to be had, whatever the page asks: not its record, not its
    /// picture by its address, not a copy or a drag of it.
    @Test func itsSessionAnswersForTheLibraryAlone() async throws {
        struct Files: MediaResolver {
            func resolve(_ ref: MediaRef) async -> URL? { URL(filePath: "/tmp/\(ref.id)") }
        }
        let media = PanelMedia(Files())
        let reading = PanelSession.reading(
            { _, _ in
                #"{"v":1,"id":"a","ok":true,"result":{"items":[{"id":"itm_a"},{"id":"itm_h","hiddenAt":"x"},{"id":"itm_t","trashedAt":"x"}],"missing":[]}}"#
            }, media)
        for scope in [#""hidden""#, #""trash""#, #""all""#, "7", "null"] {
            await #expect(throws: BridgeError.self) {
                try await reading(
                    "core.request",
                    #"{"command":"items.query","params":{"filter":{"scope":\#(scope)}}}"#)
            }
        }
        #expect(await media.resolve(MediaRef(id: "itm_a", variant: "thumb256")) == nil)
        let answer = try await reading("core.request", #"{"command":"items.get"}"#)
        #expect(answer.contains("itm_a"))
        #expect(!answer.contains("itm_h") && !answer.contains("itm_t"))
        #expect(await media.resolve(MediaRef(id: "itm_a", variant: "thumb256")) != nil)
        #expect(await media.resolve(MediaRef(id: "itm_h", variant: "thumb256")) == nil)
        // Hidden while the panel is open: its picture goes with it.
        media.give([], notAnyMore: ["itm_a"])
        #expect(await media.resolve(MediaRef(id: "itm_a", variant: "original")) == nil)
    }

    /// The app a picture was let go on hangs, or the end of the drag is lost: the clear panel does not
    /// keep the person's keys.
    @Test func aDragWhoseEndIsNeverToldEndsByItself() async throws {
        let c = try controller()
        let panel = try await opened(c)
        c.buttonHeld = { true }
        c.dragBegan()
        c.dragMoved(to: NSPoint(x: panel.frame.minX - 50, y: panel.frame.midY))
        c.lookAfterPanel()
        try await Task.sleep(for: AnyAppController.dragEnds)
        c.lookAfterPanel()
        #expect(
            c.state == .dragging(aside: true), "the button is still down, however long it takes")
        c.buttonHeld = { false }
        c.lookAfterPanel()
        #expect(c.state == .dragging(aside: true))
        try await Task.sleep(for: AnyAppController.dragEnds)
        c.lookAfterPanel()
        #expect(c.state == .away)
        c.dragEnded(.copy)
        #expect(c.state == .away)
    }

    /// The display it was on is gone, or the screen is locked.
    @Test func aPanelNobodyCanReachGoes() async throws {
        let c = try controller()
        _ = try await opened(c)
        c.lookAfterPanel()
        #expect(c.state == .open)
        stage.withPerson = false
        c.lookAfterPanel()
        #expect(c.state == .away)

        stage.withPerson = true
        _ = try await opened(c)
        c.dragBegan()
        stage.withPerson = false
        c.buttonHeld = { true }
        c.lookAfterPanel()
        c.dragEnded([])
        #expect(c.state == .away, "a drag given up does not bring it back where nobody is")
    }

    /// Clear until it is drawn, and until then a click is the app's underneath.
    @Test func itIsNotInTheMousesWayBeforeItIsSeen() async throws {
        let c = try controller()
        c.open()
        let panel = try #require(c.made?.panel)
        #expect(panel.ignoresMouseEvents && panel.alphaValue == 0)
        try await ask(c, "shell.anyAppDrawn")
        #expect(!panel.ignoresMouseEvents && panel.alphaValue == 1)
    }

    /// The page dies while the panel is up, in a drag too: the next press has a new one.
    @Test func anotherPageAfterOneThatEnded() async throws {
        let c = try controller()
        _ = try await opened(c)
        let first = try #require(c.made)
        c.dragBegan()
        c.webViewWebContentProcessDidTerminate(first.webView)
        #expect(c.state == .away && c.made == nil)
        c.dragEnded(.copy)
        c.open()
        #expect(c.made != nil && c.made !== first && c.state == .opening)
    }

    /// The library's disk went or came. The page is kept for ten minutes after each use, and with it a
    /// session on the library that was open when it was made, or on none.
    @Test func theNextPressIsOnTheLibraryThatIsOpenNow() async throws {
        let c = try controller()
        _ = try await opened(c)
        let first = try #require(c.made)
        // The panel is up, and is not taken from under the person's hands.
        c.libraryChanged()
        #expect(c.made === first && c.state == .open)
        c.close()
        c.open()
        let second = try #require(c.made)
        #expect(second !== first)
        // It is of the library that is open now, so it is kept.
        c.close()
        c.open()
        #expect(c.made === second)
        c.close()
        c.libraryChanged()
        #expect(c.made == nil && c.state == .away)
    }

    @Test func noneComesUpWhileSquurlQuits() async throws {
        let c = try controller()
        _ = try await opened(c)
        c.tearDown()
        #expect(c.state == .away)
        c.toggle()
        #expect(c.state == .away)
    }

    /// Return, and Escape before the answer has come: the clipboard is left as it was, and Squurl stays
    /// where it is.
    @Test func nothingIsCopiedOnceItIsAway() async throws {
        let c = try controller()
        _ = try await opened(c)
        try await ask(c, "shell.copyText", #"{"text":"one"}"#)
        #expect(effects.copied == ["one"])
        c.close()
        for command in ["shell.copyText", "shell.copyPicture", "shell.beginFileDrag"] {
            await #expect(throws: BridgeError.self) {
                try await ask(c, command, #"{"text":"two"}"#)
            }
        }
        #expect(effects.copied == ["one"])
    }

    /// Return before the panel is seen: it says "Copied" all the same, and gives the keys back.
    @Test func copiedBeforeItWasSeen() async throws {
        let c = try controller()
        c.open()
        try await ask(c, "shell.anyAppCopied")
        #expect(c.state == .copied && stage.asked == ["raise", "show", "give back"])
    }
}
