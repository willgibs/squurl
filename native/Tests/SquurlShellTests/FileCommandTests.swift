import AppKit
import Foundation
import Testing

@testable import SquurlShell

/// A library in a temporary folder with a picture, a video and a file outside it.
@MainActor
private func library(_ dir: TempDir) throws -> (TempDir, NativeCommands, FakeHostEffects) {
    try dir.write("itm_1/original.png", png())
    try dir.write("itm_2/original.mp4", Data([0, 0, 0, 0x0C]) + Data("ftypmp42".utf8))
    try dir.write("itm_3/original.jpg", Data([1]))
    let (native, effects) = hostCommands(DirectoryMediaResolver(root: dir.url))
    return (dir, native, effects)
}

private func png() -> Data {
    let rep = NSBitmapImageRep(
        bitmapDataPlanes: nil, pixelsWide: 2, pixelsHigh: 2, bitsPerSample: 8,
        samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
        bytesPerRow: 0, bitsPerPixel: 0)!
    return rep.representation(using: .png, properties: [:])!
}

@MainActor
private func names(_ board: NSPasteboard) -> [String]? {
    (board.readObjects(forClasses: [NSURL.self]) as? [URL])?.map(\.lastPathComponent)
}

private func ids(_ count: Int) -> [String] { (0..<count).map { "itm_\($0)" } }

/// A file outside the library, as a resolver that is not trusted might hand back.
@MainActor
private func outside(_ library: TempDir, _ elsewhere: TempDir) throws -> (
    TempDir, NativeCommands, FakeHostEffects
) {
    try elsewhere.write("secret.png", Data([1]))
    let (native, effects) = hostCommands(
        FixedResolver(file: elsewhere.url.appending(path: "secret.png"), library: library.url))
    return (elsewhere, native, effects)
}

@MainActor @Suite struct CopyPictureTests {
    @Test func copiesTheOriginalsOfKnownIds() async throws {
        let dir = try TempDir()
        let (_, native, effects) = try library(dir)
        let reply = try await native.copyPicture(json(["itemIds": ["itm_1", "itm_2"]]))
        #expect(reply == #"{"copied":true}"#)
        #expect(
            effects.copiedFiles.map { $0.map(\.lastPathComponent) } == [
                ["original.png", "original.mp4"]
            ])
    }

    @Test func anUnknownIdIsRefusedAndNothingIsCopied() async throws {
        let dir = try TempDir()
        let (_, native, effects) = try library(dir)
        await #expect(throws: BridgeError.unavailable("no file to copy for itm_9")) {
            _ = try await native.copyPicture(json(["itemIds": ["itm_1", "itm_9"]]))
        }
        #expect(effects.copiedFiles.isEmpty)
    }

    @Test func aFileOutsideTheLibraryIsRefused() async throws {
        let lib = try TempDir()
        let away = try TempDir()
        let (_, native, effects) = try outside(lib, away)
        await #expect(throws: BridgeError.self) {
            _ = try await native.copyPicture(json(["itemIds": ["itm_1"]]))
        }
        #expect(effects.copiedFiles.isEmpty)
    }

    @Test(arguments: [0, 501])
    func tooFewOrTooManyIdsAreRefused(_ count: Int) async throws {
        let dir = try TempDir()
        let (_, native, effects) = try library(dir)
        await #expect(throws: BridgeError.badRequest("1 to 500 item ids")) {
            _ = try await native.copyPicture(json(["itemIds": ids(count)]))
        }
        #expect(effects.copiedFiles.isEmpty)
    }

    @Test func anIdThatIsAPathIsRefused() async throws {
        let dir = try TempDir()
        let (_, native, _) = try library(dir)
        await #expect(throws: BridgeError.badRequest("an item id is a short token, not a path")) {
            _ = try await native.copyPicture(json(["itemIds": ["../itm_1"]]))
        }
    }

    @Test func aRefusedWriteIsAnError() async throws {
        let dir = try TempDir()
        let (_, native, effects) = try library(dir)
        effects.refuse = true
        await #expect(throws: BridgeError.failed("nothing was copied")) {
            _ = try await native.copyPicture(json(["itemIds": ["itm_1"]]))
        }
    }

    /// The pasteboard is a private one; the general pasteboard is never touched.
    @Test func onePictureGoesWithItsDataAndAVideoOrSeveralWithout() throws {
        let dir = try TempDir()
        _ = try library(dir)
        let board = NSPasteboard(name: .init("squurl-test-\(UUID().uuidString)"))
        defer { board.releaseGlobally() }
        let picture = dir.url.appending(path: "itm_1/original.png")
        let video = dir.url.appending(path: "itm_2/original.mp4")

        #expect(PictureCopy.write([picture], to: board))
        #expect(board.data(forType: .png) == (try Data(contentsOf: picture)))
        #expect(names(board) == ["original.png"])

        #expect(PictureCopy.write([video], to: board))
        #expect(board.data(forType: .png) == nil)
        #expect(names(board) == ["original.mp4"])

        #expect(PictureCopy.write([picture, video], to: board))
        #expect(board.data(forType: .png) == nil)
        #expect(names(board) == ["original.png", "original.mp4"])

        #expect(!PictureCopy.write([], to: board))
    }
}

@MainActor @Suite struct OpenFileTests {
    @Test func opensTheOriginalOfAKnownId() async throws {
        let dir = try TempDir()
        let (_, native, effects) = try library(dir)
        #expect(try await native.openFile(json(["itemId": "itm_2"])) == #"{"opened":true}"#)
        #expect(effects.openedFiles.map(\.lastPathComponent) == ["original.mp4"])
    }

    @Test func refusals() async throws {
        let dir = try TempDir()
        let (_, native, effects) = try library(dir)
        await #expect(throws: BridgeError.unavailable("no file to open for itm_9")) {
            _ = try await native.openFile(json(["itemId": "itm_9"]))
        }
        await #expect(throws: BridgeError.badRequest("an item id is a short token, not a path")) {
            _ = try await native.openFile(json(["itemId": "/etc/hosts"]))
        }
        effects.refuse = true
        await #expect(throws: BridgeError.failed("the file did not open")) {
            _ = try await native.openFile(json(["itemId": "itm_1"]))
        }
        let lib = try TempDir()
        let away = try TempDir()
        let (_, elsewhere, outsideEffects) = try outside(lib, away)
        await #expect(throws: BridgeError.self) {
            _ = try await elsewhere.openFile(json(["itemId": "itm_1"]))
        }
        #expect(outsideEffects.openedFiles.isEmpty)
    }
}

/// A library can hold anything an agent or a web page sent. What is no picture, movie, sound, PDF,
/// font or document by its bytes and its ending alike is shown in Finder, whichever way it is asked
/// for: every one of them ends in `shell.openFile`.
@MainActor @Suite struct FilesThatAreNotOpenedTests {
    let dir: TempDir
    init() throws { dir = try TempDir() }

    @Test(arguments: [
        "original.command", "original.terminal", "original.dmg", "original.pkg", "original.fileloc",
        "original.html", "original.zip", "original", "original.txt",
    ])
    func itIsShownInFinder(_ name: String) async throws {
        // A picture's bytes help none of them: the Mac goes by the ending.
        for (id, bytes) in [("itm_1", png()), ("itm_2", Data("words".utf8))] {
            try dir.write("\(id)/\(name)", bytes)
            let (native, effects) = hostCommands(DirectoryMediaResolver(root: dir.url))
            #expect(try await native.openFile(json(["itemId": id])) == #"{"opened":false}"#)
            #expect(effects.openedFiles.isEmpty)
            #expect(effects.revealed.map(\.lastPathComponent) == [name])
            let answer = try await native.defaultApp(json(["itemId": id]))
            #expect(answer.contains(#""name":null"#) && answer.contains(#""opens":false"#))
        }
    }

    @Test func aPictureThatIsNoneIsShownInFinder() async throws {
        try dir.write("itm_1/original.png", Data("words".utf8))
        let (native, effects) = hostCommands(DirectoryMediaResolver(root: dir.url))
        #expect(try await native.openFile(json(["itemId": "itm_1"])) == #"{"opened":false}"#)
        #expect(effects.openedFiles.isEmpty && effects.revealed.count == 1)
    }

    /// Its panel has a button that opens what it shows.
    @Test func quickLookIsNotGivenThem() async throws {
        let names = ["a.png", "b.command", "c.png", "d.html"]
        for name in names { try dir.write(name, png()) }
        let files = names.map { dir.url.appending(path: $0) }
        for (index, place) in [(0, 0), (1, 1), (2, 1), (3, 1)] {
            let given = await NativeCommands.forQuickLook(files, index: index)
            #expect(given.files.map(\.lastPathComponent) == ["a.png", "c.png"])
            #expect(given.index == place)
        }
        let none = await NativeCommands.forQuickLook([files[1]], index: 0)
        #expect(none.files.isEmpty)
        // Nor what cannot be looked at, whatever it is called.
        let gone = dir.url.appending(path: "gone.png")
        let left = await NativeCommands.forQuickLook([gone, files[0]], index: 0)
        #expect(left.files.map(\.lastPathComponent) == ["a.png"] && left.index == 0)
        #expect(await FileToOpen.wouldOpen(gone) == nil)
        #expect(await FileToOpen.look(at: gone) == nil)
    }
}

@MainActor @Suite struct DefaultAppTests {
    @Test func answersTheAppsNameOrNull() async throws {
        let dir = try TempDir()
        let (_, native, effects) = try library(dir)
        var answer = try await native.defaultApp(json(["itemId": "itm_1"]))
        #expect(answer.contains(#""name":"Preview""#) && answer.contains(#""opens":true"#))
        effects.appName = nil
        answer = try await native.defaultApp(json(["itemId": "itm_1"]))
        #expect(answer.contains(#""name":null"#) && answer.contains(#""opens":true"#))
    }

    @Test func refusesAnUnknownIdOrAFileOutside() async throws {
        let dir = try TempDir()
        let (_, native, _) = try library(dir)
        await #expect(throws: BridgeError.unavailable("no file to open for itm_9")) {
            _ = try await native.defaultApp(json(["itemId": "itm_9"]))
        }
        let lib = try TempDir()
        let away = try TempDir()
        let (_, elsewhere, _) = try outside(lib, away)
        await #expect(throws: BridgeError.self) {
            _ = try await elsewhere.defaultApp(json(["itemId": "itm_1"]))
        }
    }
}

@MainActor @Suite struct RevealSeveralTests {
    @Test func showsEveryOriginalInOneWindow() async throws {
        let dir = try TempDir()
        let (_, native, effects) = try library(dir)
        _ = try await native.reveal(json(["itemIds": ["itm_1", "itm_2", "itm_3"]]))
        #expect(
            effects.revealedTogether.map { $0.map(\.lastPathComponent) } == [
                ["original.png", "original.mp4", "original.jpg"]
            ])
        #expect(effects.revealed.isEmpty)
    }

    @Test(arguments: [
        #"{"itemIds":[]}"#, #"{"itemId":"itm_1","itemIds":["itm_1"]}"#, #"{}"#,
        json(["itemIds": ids(501)]),
    ])
    func refusesNoneBothOrTooMany(_ payload: String) async throws {
        let dir = try TempDir()
        let (_, native, effects) = try library(dir)
        await #expect(throws: BridgeError.self) { _ = try await native.reveal(payload) }
        #expect(effects.revealedTogether.isEmpty && effects.revealed.isEmpty)
    }

    @Test func oneUnknownIdRefusesTheWhole() async throws {
        let dir = try TempDir()
        let (_, native, effects) = try library(dir)
        await #expect(throws: BridgeError.unavailable("no file to show for itm_9")) {
            _ = try await native.reveal(json(["itemIds": ["itm_1", "itm_9"]]))
        }
        #expect(effects.revealedTogether.isEmpty)
    }

    @Test func theNewCommandsAnswerThroughTheBridge() async throws {
        let dir = try TempDir()
        let (_, native, effects) = try library(dir)
        let bridge = ShellBridge(commandHandler: { _, _ in "null" }, isAllowedOrigin: { _ in true })
        native.register(on: bridge)
        for (command, payload) in [
            ("shell.copyPicture", ["itemIds": ["itm_1"]]), ("shell.openFile", ["itemId": "itm_1"]),
            ("shell.defaultApp", ["itemId": "itm_1"]),
        ] as [(String, [String: Any])] {
            let reply = await bridge.handle(["v": 1, "cmd": command, "payload": json(payload)])
            #expect(reply.0 is String, "\(command)")
        }
        #expect(effects.copiedFiles.count == 1 && effects.openedFiles.count == 1)
    }
}
