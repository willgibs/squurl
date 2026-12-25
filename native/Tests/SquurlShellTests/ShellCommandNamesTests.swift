import Foundation
import SquurlModels
import Testing
import WebKit

@testable import SquurlShell

/// A `shell.` command belongs to the window's host and never to the Core API: every name the
/// host registers on the bridge starts with `shell.` and is not a Core API command, and no Core
/// API command starts with `shell.`. Temporary folders only; no window is made.
@MainActor @Suite struct ShellCommandNamesTests {
    static let coreNames = Set(API.Commands.all.map(\.name))

    /// The bridge as the host fills it, from each piece that registers commands.
    func filledBridge() throws -> ShellBridge {
        let bridge = ShellBridge(commandHandler: { _, _ in "null" }, isAllowedOrigin: { _ in true })
        let root = FileManager.default.temporaryDirectory.appending(
            path: "squurl-names-\(UUID().uuidString)", directoryHint: .isDirectory)
        let webView = ShellWebView(frame: .zero, configuration: WKWebViewConfiguration())
        NativeCommands(webView: webView, resolver: NoMediaResolver(), effects: FakeHostEffects())
            .register(on: bridge)
        FileIntake(webView: webView, temporaryRoot: root.appending(path: "intake"), onQuestion: {})
            .register(on: bridge)
        PreferenceFile(url: PreferenceFile.file(in: root)).register(on: bridge)
        AppUpdates(current: "1.0", off: .notSetUp, engine: nil, file: nil).register(on: bridge)
        OpenedFiles(temporaryRoot: root.appending(path: "opened")).register(on: bridge)
        let library = Task<LibraryHost, any Error> { throw CancellationError() }
        LibraryCopyCommands(copies: LibraryCopies(url: root, library: library)) {}
            .register(on: bridge)
        LibraryFailureCommands(library: library) {}.register(on: bridge)
        LibraryMendedCommands(library: library, effects: FakeHostEffects()).register(on: bridge)
        return bridge
    }

    /// Every `register("shell.…")` written in the host's and the app's sources, so a command
    /// registered where no test can reach it (the window's own, the app delegate's) is held too.
    static func writtenNames() throws -> Set<String> {
        let native = URL(filePath: #filePath).deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        let pattern = try Regex(#"register\(\s*"([^"]+)""#)
        var names = Set<String>()
        for folder in ["Sources", "App/Sources"] {
            let base = native.appending(path: folder)
            let files = FileManager.default.enumerator(at: base, includingPropertiesForKeys: nil)
            while let file = files?.nextObject() as? URL {
                guard file.pathExtension == "swift" else { continue }
                let text = try String(contentsOf: file, encoding: .utf8)
                for match in text.matches(of: pattern) {
                    if let name = match.output[1].substring { names.insert(String(name)) }
                }
            }
        }
        return names
    }

    @Test func everyRegisteredNameIsAShellNameAndNoCoreCommand() throws {
        let names = try filledBridge().registeredCommands
        #expect(names.contains("shell.libraryFailure"))
        #expect(names.contains("shell.libraryCopies"))
        #expect(names.count >= 20)
        for name in names {
            #expect(name.hasPrefix("shell."), "\(name)")
            #expect(!Self.coreNames.contains(name), "\(name)")
        }
    }

    @Test func everyNameWrittenInTheSourcesIsAShellNameAndNoCoreCommand() throws {
        let written = try Self.writtenNames()
        // The window's own commands and the app delegate's are among them.
        #expect(written.contains("shell.ping"))
        #expect(written.contains("shell.setWindowButtons"))
        #expect(written.contains("shell.hideWindowButtons"))
        #expect(written.isSuperset(of: try filledBridge().registeredCommands))
        for name in written {
            #expect(name.hasPrefix("shell."), "\(name)")
            #expect(!Self.coreNames.contains(name), "\(name)")
        }
    }

    @Test func noCoreCommandIsAShellName() {
        #expect(!Self.coreNames.isEmpty)
        for name in Self.coreNames { #expect(!name.hasPrefix("shell."), "\(name)") }
    }
}
