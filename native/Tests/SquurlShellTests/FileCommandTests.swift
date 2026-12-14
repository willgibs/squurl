import AppKit
import Foundation
import Testing

@testable import SquurlShell

/// A library in a temporary folder with a picture, a video and a file outside it.
@MainActor
private func library(_ dir: TempDir) throws -> (TempDir, NativeCommands, FakeHostEffects) {
    try dir.write("itm_1/original.png", png())
    try dir.write("itm_2/original.mp4", Data([0, 0, 0, 1]))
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

@MainActor @Suite struct DefaultAppTests {
    @Test func answersTheAppsNameOrNull() async throws {
        let dir = try TempDir()
        let (_, native, effects) = try library(dir)
        #expect(try await native.defaultApp(json(["itemId": "itm_1"])) == #"{"name":"Preview"}"#)
        effects.appName = nil
        #expect(try await native.defaultApp(json(["itemId": "itm_1"])) == #"{"name":null}"#)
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
