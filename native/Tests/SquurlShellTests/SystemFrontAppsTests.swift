import SquurlCore
import Testing

@testable import SquurlShell

/// Who counts as the app in front. The system itself is never asked here.
@Suite struct SystemFrontAppsTests {
    private func standing(
        _ name: String?, _ bundle: String?, process: Int32 = 50, isRegular: Bool = true
    ) -> SystemFrontApps.Standing {
        SystemFrontApps.standing(
            name: name, bundle: bundle, process: process, isRegular: isRegular,
            own: ("com.squurl.app", 7))
    }

    @Test func anAppInTheDockIsNamed() {
        #expect(
            standing("Linear", "com.linear") == .app(FrontApp(name: "Linear", process: 50)))
        #expect(
            standing("A script", nil) == .app(FrontApp(name: "A script", process: 50)),
            "an app without an identifier")
    }

    @Test func squurlAndWhatLocksTheScreenNeverAre() {
        #expect(standing("Squurl", "com.squurl.app") == .unnamed, "another copy of it")
        #expect(standing("Squurl", nil, process: 7) == .unnamed)
        #expect(standing("loginwindow", "com.apple.loginwindow", isRegular: false) == .unnamed)
        #expect(standing("Login", "com.apple.loginwindow") == .unnamed)
        #expect(
            standing("Screen Saver", "com.apple.ScreenSaver.Engine", isRegular: false) == .unnamed)
        #expect(standing("In the menu bar", "com.example.bar", isRegular: false) == .unnamed)
        #expect(standing(nil, "com.example.nameless") == .unnamed)
    }

    @Test func theScreenshotToolLeavesTheAppBeforeIt() {
        #expect(standing("Screenshot", "com.apple.screencaptureui", isRegular: false) == .passing)
    }
}
