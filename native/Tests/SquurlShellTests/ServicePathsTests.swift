import Foundation
import Testing

@testable import SquurlShell

/// `ServicePaths.standard` with a debug session's `SQUURL_SUPPORT`: every path under that folder,
/// browsers included. Temporary folders only.
@Suite struct ServicePathsTests {
    @Test func aSessionFolderHoldsEveryPathTheAppServesFrom() throws {
        let root = FileManager.default.temporaryDirectory.appending(
            path: "sqp\(UUID().uuidString.prefix(6))", directoryHint: .isDirectory)
        defer { try? FileManager.default.removeItem(at: root) }
        let folder = root.path(percentEncoded: false).replacing(/\/$/, with: "")
        let home = URL(filePath: "/Users/u", directoryHint: .isDirectory)
        let paths = ServicePaths.standard(
            bundle: URL(filePath: "/A/Squurl.app"), home: home,
            environment: ["SQUURL_SUPPORT": folder])
        #if DEBUG
            #expect(paths.socket.supportFolder == folder)
            #expect(paths.socket.candidates == [folder + "/run/core.sock"])
            #expect(paths.inbox.path(percentEncoded: false).hasPrefix(folder + "/Inbox"))
            #expect(
                paths.originsFile.path(percentEncoded: false).hasPrefix(folder + "/credentials/"))
            #expect(paths.browserRoot.path(percentEncoded: false).hasPrefix(folder + "/browsers"))
            #expect(
                FileManager.default.fileExists(
                    atPath: folder + "/browsers/Google/Chrome"))
            #expect(
                ServicePaths.sessionLibrary(environment: ["SQUURL_SUPPORT": folder])?
                    .path(percentEncoded: false).hasPrefix(folder + "/Main.squurllibrary") == true)
        #else
            #expect(paths.browserRoot.path(percentEncoded: false).hasPrefix("/Users/u/Library/"))
        #endif
    }

    @Test func withoutTheOverrideTheBrowsersAreTheHomes() {
        let paths = ServicePaths.standard(
            bundle: URL(filePath: "/A/Squurl.app"),
            home: URL(filePath: "/Users/u", directoryHint: .isDirectory), environment: [:])
        #expect(
            paths.browserRoot.path(percentEncoded: false)
                .hasPrefix("/Users/u/Library/Application Support"))
        #expect(ServicePaths.sessionLibrary(environment: [:]) == nil)
        #expect(paths.helper.path(percentEncoded: false) == "/A/Squurl.app/Contents/Helpers/squurl")
    }
}
