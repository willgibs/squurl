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
            // Beside the library and never in it: they are made anew on each Mac.
            #expect(paths.caches.path(percentEncoded: false) == folder + "/Caches/")
            #expect(
                FileManager.default.fileExists(
                    atPath: folder + "/browsers/Google/Chrome"))
            #expect(
                ServicePaths.sessionLibrary(environment: ["SQUURL_SUPPORT": folder])?
                    .path(percentEncoded: false).hasPrefix(folder + "/Main.squurllibrary") == true)
        #else
            #expect(paths.browserRoot.path(percentEncoded: false).hasPrefix("/Users/u/Library/"))
            #expect(
                paths.caches.path(percentEncoded: false)
                    == "/Users/u/Library/Caches/com.squurl.app/")
        #endif
    }

    /// Without `SQUURL_SUPPORT` a debug build still keeps out of the person's folders: its own
    /// support folder, browser folders and library. A release build uses the real ones.
    @Test func withoutTheOverrideADebugBuildUsesItsOwnFolder() throws {
        let home = FileManager.default.temporaryDirectory.appending(
            path: "sqh\(UUID().uuidString.prefix(6))", directoryHint: .isDirectory)
        defer { try? FileManager.default.removeItem(at: home) }
        let homePath = home.path(percentEncoded: false).replacing(/\/$/, with: "")
        let paths = ServicePaths.standard(
            bundle: URL(filePath: "/A/Squurl.app"), home: home, environment: [:])
        #expect(paths.helper.path(percentEncoded: false) == "/A/Squurl.app/Contents/Helpers/squurl")
        #if DEBUG
            let own = homePath + "/Library/Application Support/Squurl Debug"
            #expect(paths.socket.supportFolder == own)
            #expect(paths.socket.fallbackFolder == nil)
            #expect(paths.inbox.path(percentEncoded: false).hasPrefix(own + "/Inbox"))
            #expect(paths.browserRoot.path(percentEncoded: false).hasPrefix(own + "/browsers"))
            #expect(
                ServicePaths.sessionLibrary(environment: [:], home: home)?
                    .path(percentEncoded: false).hasPrefix(own + "/Main.squurllibrary") == true)
        #else
            #expect(
                paths.browserRoot.path(percentEncoded: false)
                    == homePath + "/Library/Application Support/")
            #expect(ServicePaths.sessionLibrary(environment: [:], home: home) == nil)
        #endif
    }
}
