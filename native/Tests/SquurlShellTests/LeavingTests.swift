import AppKit
import Testing
import WebKit

@testable import SquurlShell

/// What somebody is typing as the library closes. A field is saved when it is left, so the page is
/// asked to leave it, and the library waits for what that sends.
@MainActor @Suite(.serialized) struct LeavingTests {
    /// A page with a field in it, in a window that never takes the keys, as a closed one does not.
    /// Leaving the field sends its words; `slow` answers only when it is told to.
    @MainActor private final class Page {
        let window: NSWindow
        let web: ShellWebView
        let bridge: ShellBridge
        var sent: [String] = []

        static let html = """
            <!doctype html><meta charset="utf-8"><textarea></textarea><script>
            const field = document.querySelector("textarea");
            let answers = Promise.resolve();
            field.addEventListener("focusout", () => {
              answers = squurlBridge.request("core.request", field.value);
            });
            window.squurlLeave = async (limit) => {
              document.activeElement.blur();
              const late = new Promise((r) => setTimeout(() => r(["items.update"]), limit));
              return await Promise.race([answers.then(() => []), late]);
            };
            field.focus();
            field.value = "half a thought";
            window.ready = true;
            </script>
            """

        init(answering: @escaping @Sendable (Page?) async -> Void = { _ in }) async throws {
            window = NSWindow(
                contentRect: NSRect(x: 0, y: 0, width: 800, height: 600), styleMask: [.titled],
                backing: .buffered, defer: true)
            window.isReleasedWhenClosed = false
            let configuration = WKWebViewConfiguration()
            configuration.websiteDataStore = .nonPersistent()
            let box = Box()
            bridge = ShellBridge(
                commandHandler: { _, words in
                    await MainActor.run { box.page?.sent.append(words) }
                    await answering(box.page)
                    return "{}"
                }, isAllowedOrigin: { _ in true })
            bridge.install(in: configuration)
            web = ShellWebView(
                frame: NSRect(x: 0, y: 0, width: 800, height: 600), configuration: configuration)
            bridge.attach(to: web)
            window.contentView = web
            box.page = self
            web.loadHTMLString(Self.html, baseURL: nil)
            for _ in 0..<400 {
                let ready = try? await web.callAsyncJavaScript(
                    "return window.ready === true", contentWorld: .page)
                if ready as? Bool == true { return }
                try await Task.sleep(for: .milliseconds(25))
            }
        }

        @MainActor final class Box { weak var page: Page? }
    }

    @Test func theFieldInUseIsLeftAndItsWordsAreAnsweredBeforeTheLibraryCloses() async throws {
        let page = try await Page()
        #expect(page.sent.isEmpty)
        #expect(await page.bridge.leaveFields())
        #expect(page.sent == ["half a thought"])
    }

    @Test func aCoreThatDoesNotAnswerIsWaitedForNoLongerThanTheLimit() async throws {
        let page = try await Page { _ in try? await Task.sleep(for: .seconds(30)) }
        let began = ContinuousClock.now
        #expect(await page.bridge.leaveFields(within: .milliseconds(300)) == false)
        #expect(page.sent == ["half a thought"])
        #expect(ContinuousClock.now - began < .seconds(10))
    }

    @Test func aPageThatHangsHoldsNothingUp() async {
        let bridge = ShellBridge(commandHandler: { _, _ in "{}" }, isAllowedOrigin: { _ in true })
        bridge.leave = { _, _ in }
        #expect(await bridge.leaveFields(within: .milliseconds(50)) == false)
    }

    @Test func anAnswerAfterTheLimitIsNotHeard() async {
        let bridge = ShellBridge(commandHandler: { _, _ in "{}" }, isAllowedOrigin: { _ in true })
        var answer: (([String]?) -> Void)?
        bridge.leave = { _, done in answer = done }
        #expect(await bridge.leaveFields(within: .milliseconds(20)) == false)
        answer?([])
    }

    @Test func thePageGetsALittleLessTimeThanItIsWaitedFor() async {
        let bridge = ShellBridge(commandHandler: { _, _ in "{}" }, isAllowedOrigin: { _ in true })
        var given: Duration?
        bridge.leave = { limit, done in
            given = limit
            done([])
        }
        #expect(await bridge.leaveFields())
        let limit = given ?? .zero
        #expect(limit > .seconds(1) && limit < .seconds(2))
    }

    /// The order of a quit: a library that is closed first can save nothing any more.
    @Test func aQuitLeavesTheFieldsBeforeItClosesTheLibrary() async {
        var configuration = ShellConfiguration(
            interfaceRoot: FileManager.default.temporaryDirectory.appending(path: "no-ui"),
            mediaResolver: NoMediaResolver(), commandHandler: { _, _ in "null" },
            isDebugBuild: false)
        configuration.ephemeralDataStore = true
        let host = ShellHost(configuration: configuration)
        var steps: [String] = []
        host.bridge.leave = { _, done in
            steps.append("fields")
            done([])
        }
        host.onQuit = { steps.append("library") }
        await host.beforeQuitting()
        #expect(steps == ["fields", "library"])
    }
}
