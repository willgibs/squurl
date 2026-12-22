import AppKit
import Testing

@testable import SquurlShell

/// What `just smoke` asks of the built app's Info.plist, asked of the file it is built from.
@MainActor @Suite struct QuietLaunchTests {
    @Test func theAppPeopleGetBelongsInTheDock() throws {
        let native = URL(filePath: #filePath).deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
        let info = try NSDictionary(
            contentsOf: native.appending(path: "App/Info.plist"), error: ())
        #expect(info["CFBundleExecutable"] != nil)
        #expect(QuietLaunch.outOfDock(info) == [])
    }

    @Test(arguments: ["LSUIElement", "LSBackgroundOnly"])
    func aKeyThatWouldTakeItOutIsNamed(key: String) {
        #expect(QuietLaunch.outOfDock([key: true, "CFBundleName": "Squurl"]) == [key])
        #expect(QuietLaunch.outOfDock([key: "1"]) == [key])
    }
}
