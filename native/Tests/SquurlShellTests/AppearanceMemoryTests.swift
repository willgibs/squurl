import AppKit
import Foundation
import Testing
import WebKit

@testable import SquurlShell

/// A support folder of its own for each test, removed afterwards.
final class AppearanceFolder {
    let url: URL
    var file: URL { AppearanceMemory.file(in: url) }
    var path: String { file.path(percentEncoded: false) }

    init() throws {
        url = FileManager.default.temporaryDirectory.appending(
            path: "am-\(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
    }

    deinit { try? FileManager.default.removeItem(at: url) }

    func write(_ text: String) throws { try Data(text.utf8).write(to: file) }
    func text() -> String? { try? String(contentsOf: file, encoding: .utf8) }
    /// The file's inode: an atomic write replaces it, so an unchanged one means nothing was written.
    func inode() -> Int? {
        (try? FileManager.default.attributesOfItem(atPath: path))?[.systemFileNumber] as? Int
    }
}

/// The appearance `shell.setAppearance` last accepted, kept for the next launch in
/// `appearance.json`. A stand-in records each apply: no test sets the running app's appearance.
@MainActor @Suite struct AppearanceMemoryTests {
    @MainActor final class Box { var events: [String] = [] }

    func body(_ value: Any) -> [String: Any] {
        ["v": 1, "cmd": "shell.setAppearance", "payload": json(["appearance": value])]
    }

    /// NativeCommands as the host wires them, on `folder`; the stand-in apply records each choice
    /// and what the file held at that moment.
    func commands(_ folder: AppearanceFolder) -> (NativeCommands, ShellBridge, Box) {
        let (native, _) = hostCommands()
        let box = Box()
        let file = folder.file
        native.applyAppearance = {
            box.events.append(
                "\($0.rawValue), file \(AppearanceMemory.load(from: file)?.rawValue ?? "none")")
        }
        native.appearanceFile = file
        let bridge = ShellBridge(commandHandler: { _, _ in "null" }, isAllowedOrigin: { _ in true })
        native.register(on: bridge)
        return (native, bridge, box)
    }

    @Test func eachValueAcceptedIsKeptAfterItIsApplied() async throws {
        let folder = try AppearanceFolder()
        let (native, bridge, box) = commands(folder)
        defer { withExtendedLifetime(native) {} }
        for value in ["dark", "light", "system"] {
            let reply = await bridge.handle(body(value))
            #expect(reply.0 as? String == "{}", "\(value)")
            #expect(AppearanceMemory.load(from: folder.file)?.rawValue == value)
            #expect(folder.text() == #"{"appearance":"\#(value)"}"#)
            let mode =
                try FileManager.default.attributesOfItem(atPath: folder.path)[
                    .posixPermissions] as? Int
            #expect(mode == 0o600)
        }
        // Each was applied while the file still held the one before: written after the apply.
        #expect(box.events == ["dark, file none", "light, file dark", "system, file light"])
    }

    @Test func aRefusedValueWritesNothing() async throws {
        let folder = try AppearanceFolder()
        let (native, bridge, box) = commands(folder)
        defer { withExtendedLifetime(native) {} }
        _ = await bridge.handle(body("sepia"))
        #expect(!FileManager.default.fileExists(atPath: folder.path))
        _ = await bridge.handle(body("dark"))
        let inode = folder.inode()
        for value: Any in ["Dark", "auto", 1, ""] { _ = await bridge.handle(body(value)) }
        #expect(folder.inode() == inode)
        #expect(AppearanceMemory.load(from: folder.file) == .dark)
        #expect(box.events == ["dark, file none"])
    }

    @Test func theSameValueTwiceWritesOnce() async throws {
        let folder = try AppearanceFolder()
        let (native, bridge, box) = commands(folder)
        defer { withExtendedLifetime(native) {} }
        _ = await bridge.handle(body("dark"))
        let inode = try #require(folder.inode())
        _ = await bridge.handle(body("dark"))
        #expect(folder.inode() == inode)
        // Applied both times all the same: the page's value always replaces the shell's.
        #expect(box.events == ["dark, file none", "dark, file dark"])
        _ = await bridge.handle(body("light"))
        #expect(folder.inode() != inode)
    }

    /// Whatever is in the file's place, launch never blocks, never reads more than the file
    /// could be, never follows a link and never throws: nothing is remembered, so the system's.
    @Test func nothingUsableIsNothingRemembered() throws {
        let folder = try AppearanceFolder()
        let file = folder.file
        #expect(AppearanceMemory.load(from: file) == nil)
        for text in [
            "", "not json", #"{"appearance":1}"#, #"{"appearance":null}"#,
            #"{"appearance":"Dark"}"#,
            #"["dark"]"#, #"{"appearance":{"value":"dark"}}"#, "{}",
        ] {
            try folder.write(text)
            #expect(AppearanceMemory.load(from: file) == nil, "\(text)")
        }
        // Over 4,096 bytes: refused by its size, though it would decode.
        try folder.write(
            #"{"appearance":"dark","pad":""# + String(repeating: "x", count: 4100) + #""}"#)
        #expect(AppearanceMemory.load(from: file) == nil)
        // A link to a good file, and to a device.
        let elsewhere = folder.url.appending(path: "elsewhere.json")
        AppearanceMemory.remember(.dark, in: elsewhere)
        #expect(AppearanceMemory.load(from: elsewhere) == .dark)
        for target in [elsewhere.path(percentEncoded: false), "/dev/zero"] {
            try? FileManager.default.removeItem(at: file)
            try FileManager.default.createSymbolicLink(
                atPath: folder.path, withDestinationPath: target)
            #expect(AppearanceMemory.load(from: file) == nil)
        }
        // Keeping a value replaces the link itself, never what it points to.
        AppearanceMemory.remember(.light, in: file)
        #expect(AppearanceMemory.load(from: file) == .light)
        #expect((try? FileManager.default.destinationOfSymbolicLink(atPath: folder.path)) == nil)
        #expect(AppearanceMemory.load(from: elsewhere) == .dark)
        // A FIFO with no writer: would block a plain read for ever.
        try FileManager.default.removeItem(at: file)
        #expect(mkfifo(folder.path, 0o600) == 0)
        #expect(AppearanceMemory.load(from: file) == nil)
        try FileManager.default.removeItem(at: file)
        // A write that cannot happen (the folder is gone) costs nothing.
        AppearanceMemory.remember(.dark, in: folder.url.appending(path: "gone/appearance.json"))
    }

    /// Hostile bytes in the file's place are nothing remembered, never a near match or a throw.
    @Test func hostileContentIsNothingRemembered() throws {
        let folder = try AppearanceFolder()
        let values = [
            "dark ", " dark", "DARK", "\u{FF44}\u{FF41}\u{FF52}\u{FF4B}", "dark\u{0}", "da\u{7}rk",
            "dark\n", "\u{202E}krad", "\u{200B}dark", "d\u{0430}rk",
            String(repeating: "dark", count: 900),
        ]
        for value in values {
            let data = try JSONEncoder().encode(AppearanceMemory.Stored(appearance: value))
            try data.write(to: folder.file)
            #expect(AppearanceMemory.load(from: folder.file) == nil, "\(value.prefix(12))")
        }
        for bytes: [UInt8] in [
            Array(#"{"appearance":""#.utf8) + [0xFF, 0xFE] + Array(#""}"#.utf8),
            [0xEF, 0xBB, 0xBF] + Array(#"{"appearance":{"appearance":"dark"}}"#.utf8),
            Array(#"{"appearance":"#.utf8) + Array(repeating: UInt8(ascii: "["), count: 2000),
        ] {
            try Data(bytes).write(to: folder.file)
            #expect(AppearanceMemory.load(from: folder.file) == nil)
        }
    }

    /// A newer build's value is not this build's to use, and is left until the page sets one.
    @Test func anUnknownValueIsKeptUntilThePageSetsOne() throws {
        let folder = try AppearanceFolder()
        try folder.write(#"{"appearance":"auto"}"#)
        #expect(AppearanceMemory.load(from: folder.file) == nil)
        #expect(folder.text() == #"{"appearance":"auto"}"#)
        AppearanceMemory.remember(.system, in: folder.file)
        #expect(folder.text() == #"{"appearance":"system"}"#)
    }

    @Test func theFileSitsBesideTheWindowsFile() {
        var configuration = ShellConfiguration(
            interfaceRoot: URL(filePath: "/ui"), mediaResolver: NoMediaResolver(),
            commandHandler: { _, _ in "null" }, isDebugBuild: false)
        #expect(configuration.appearanceFile == nil)
        let folder = URL(filePath: "/support", directoryHint: .isDirectory)
        configuration.windowPlacementFile = WindowPlacement.file(in: folder)
        #expect(configuration.appearanceFile == folder.appending(path: "appearance.json"))
    }
}

/// At launch the remembered appearance is given to the app before the window is made, so the
/// window's first frame is in it. The window is made but never shown; a stand-in records each
/// apply and whether a window existed then: an order of events, not a time.
@MainActor @Suite struct AppearanceBeforeWindowTests {
    @MainActor final class Box { var events: [String] = [] }

    func host(_ folder: URL?) -> (ShellHost, Box) {
        var configuration = ShellConfiguration(
            interfaceRoot: FileManager.default.temporaryDirectory.appending(path: "no-ui"),
            mediaResolver: NoMediaResolver(), commandHandler: { _, _ in "null" },
            isDebugBuild: false)
        configuration.windowPlacementFile = folder.map { WindowPlacement.file(in: $0) }
        configuration.windowOffScreen = true
        configuration.ephemeralDataStore = true
        let host = ShellHost(configuration: configuration)
        let box = Box()
        host.applyAppearance = { [weak host] in
            box.events.append(
                "apply \($0.rawValue), window \(host?.window == nil ? "none" : "made")")
        }
        // The stand-in gives the app nothing, so it is told the test process's own: the system's.
        host.onAppearanceBeforeWindow = { box.events.append("told \($0)") }
        return (host, box)
    }

    func made(_ host: ShellHost) -> Bool {
        let controller = host.makeWindow()
        defer { controller.window.close() }
        return host.window === controller.window && !controller.window.isVisible
    }

    @Test(arguments: ["dark", "light", "system"])
    func theRememberedOneIsAppliedBeforeTheWindow(_ value: String) throws {
        let folder = try AppearanceFolder()
        try folder.write(#"{"appearance":"\#(value)"}"#)
        let (host, box) = host(folder.url)
        #expect(made(host))
        #expect(box.events == ["apply \(value), window none", "told system"])
    }

    @Test(arguments: ["", "not json", #"{"appearance":"auto"}"#, #"{"appearance":true}"#])
    func nothingUsableIsTheSystems(_ text: String) throws {
        let folder = try AppearanceFolder()
        if !text.isEmpty { try folder.write(text) }
        let (host, box) = host(folder.url)
        #expect(made(host))
        #expect(box.events == ["apply system, window none", "told system"])
        #expect(text.isEmpty || folder.text() == text)
    }

    @Test func withoutAWindowFileNothingIsReadOrApplied() {
        let (host, box) = host(nil)
        #expect(made(host))
        #expect(box.events.isEmpty)
    }
}
