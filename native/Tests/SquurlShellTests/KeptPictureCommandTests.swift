import AppKit
import ImageIO
import Synchronization
import Testing
import UniformTypeIdentifiers
import WebKit

@testable import SquurlShell

/// The picture the page drew itself: what is taken for one, and what leaves the app of it. Stand-ins
/// for the panel, the clipboard, the drag and the share picker, and files in a temporary folder.
@MainActor @Suite struct KeptPictureCommandTests {
    let dir: TempDir
    let source = FakeDragSource()
    let effects = FakeHostEffects()
    let native: NativeCommands

    init() throws {
        dir = try TempDir()
        try dir.write("saved/here", Data())
        native = NativeCommands(
            webView: ShellWebView(frame: .zero, configuration: WKWebViewConfiguration()),
            resolver: MapResolver([:]), effects: effects)
        native.dragSource = source
        native.keptPictures = KeptPictureDesk(root: dir.url.appending(path: "out"))
        // Noon in Greenwich, 25 December 2026.
        native.keptPictures.now = { Date(timeIntervalSince1970: 1_798_200_000) }
        native.askWhere = { _, _ in
            Issue.record("a panel was asked for")
            return nil
        }
    }

    /// Left half red, right half blue.
    static func picture(
        _ width: Int = 64, _ height: Int = 32, as type: UTType = .jpeg, count: Int = 1,
        properties: [CFString: Any] = [:]
    ) throws -> Data {
        let space = try #require(CGColorSpace(name: CGColorSpace.sRGB))
        let context = try #require(
            CGContext(
                data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue))
        context.setFillColor(CGColor(srgbRed: 1, green: 0, blue: 0, alpha: 1))
        context.fill(CGRect(x: 0, y: 0, width: width / 2, height: height))
        context.setFillColor(CGColor(srgbRed: 0, green: 0, blue: 1, alpha: 1))
        context.fill(CGRect(x: width / 2, y: 0, width: width - width / 2, height: height))
        let image = try #require(context.makeImage())
        let data = NSMutableData()
        let out = try #require(
            CGImageDestinationCreateWithData(data, type.identifier as CFString, count, nil))
        for _ in 0..<count { CGImageDestinationAddImage(out, image, properties as CFDictionary) }
        #expect(CGImageDestinationFinalize(out))
        return data as Data
    }

    static func payload(_ bytes: Data) -> String {
        #"{"jpeg":"\#(bytes.base64EncodedString())"}"#
    }
    func give(_ bytes: Data) async throws -> String {
        try await native.giveKeptPicture(Self.payload(bytes))
    }

    var out: [URL] {
        let url = dir.url.appending(path: "out")
        let found = FileManager.default.enumerator(at: url, includingPropertiesForKeys: nil)
        return (found?.allObjects as? [URL] ?? []).filter { !$0.hasDirectoryPath }
    }

    @Test func isNamedHereAndHoldsThePixelsAndNothingElse() async throws {
        let secret = "drawn in the kitchen"
        let given = try Self.picture(properties: [
            kCGImagePropertyExifDictionary: [kCGImagePropertyExifUserComment: secret],
            kCGImagePropertyTIFFDictionary: [kCGImagePropertyTIFFImageDescription: secret],
        ])
        #expect(given.range(of: Data(secret.utf8)) != nil)
        // Bytes behind the picture's end are no part of it.
        let answer = try await give(given + Data("<script>".utf8))
        #expect(answer.contains(#""width":64"#) && answer.contains(#""height":32"#))
        let file = try #require(out.first)
        #expect(file.lastPathComponent == "Everything, 25 December 2026.jpg")
        let written = try Data(contentsOf: file)
        #expect(written.range(of: Data(secret.utf8)) == nil)
        #expect(written.range(of: Data("<script>".utf8)) == nil)
        let bitmap = try #require(NSBitmapImageRep(data: written))
        let left = try #require(bitmap.colorAt(x: 8, y: 16)?.usingColorSpace(.sRGB))
        let right = try #require(bitmap.colorAt(x: 56, y: 16)?.usingColorSpace(.sRGB))
        #expect(left.redComponent > 0.9 && left.blueComponent < 0.1)
        #expect(right.blueComponent > 0.9 && right.redComponent < 0.1)
    }

    @Test func takesNothingButOnePlainJPEGWithinItsBounds() async throws {
        let whole = try Self.picture()
        let refused: [Data] = [
            Data(), Data("<svg xmlns='http://www.w3.org/2000/svg'/>".utf8), Data("%PDF-1.7".utf8),
            Data([0xFF, 0xD8, 0xFF]), whole.prefix(20),
            try Self.picture(as: .png), try Self.picture(as: .tiff, count: 2),
            try Self.picture(KeptPicture.maxSide + 1, 1),
            Data([0xFF, 0xD8, 0xFF]) + Data(count: KeptPicture.maxBytes),
        ]
        for bytes in refused {
            await #expect(throws: BridgeError.self) { _ = try await give(bytes) }
        }
        for payload in [#"{"jpeg":"not base64!"}"#, #"{"path":"/etc/hosts"}"#, "{}", "[]"] {
            await #expect(throws: BridgeError.self) {
                _ = try await native.giveKeptPicture(payload)
            }
        }
        #expect(out.isEmpty)
        #expect(throws: BridgeError.self) { _ = try native.copyKeptPicture() }
        await #expect(throws: BridgeError.self) { _ = try await native.saveKeptPicture() }
        #expect(effects.copiedFiles.isEmpty)
    }

    @Test func isSavedWhereThePersonSaysAndCopied() async throws {
        _ = try await give(try Self.picture())
        let place = dir.url.appending(path: "saved/Wall.jpg")
        native.askWhere = { name, _ in
            #expect(name == "Everything, 25 December 2026.jpg")
            return place
        }
        #expect(try await native.saveKeptPicture() == #"{"saved":true}"#)
        #expect(NSImage(contentsOf: place) != nil)
        native.askWhere = { _, _ in nil }
        #expect(try await native.saveKeptPicture() == #"{"saved":false}"#)
        #expect(try native.copyKeptPicture() == #"{"copied":true}"#)
        // The temporary folder has two names on a Mac, one through a link.
        let copied = effects.copiedFiles.first?.first?.resolvingSymlinksInPath()
        #expect(copied != nil && copied == out.first?.resolvingSymlinksInPath())
    }

    @Test func whatIsTakenBackWhileItIsWrittenIsNotLeftLying() async throws {
        let desk = native.keptPictures
        let first = desk.begin()
        let made = try await KeptPicture.make(
            Self.payload(Self.picture()), under: desk.root, on: desk.now())
        desk.clear()
        #expect(!desk.put(made.file, of: first))
        #expect(out.isEmpty)
        #expect(throws: BridgeError.self) { _ = try desk.take() }
    }

    /// Each holds its pixels twice over, so they are made one after the other, and those another came
    /// after not at all.
    @Test func ofManyAtOnceTheLastIsMadeAndNoneBeside() async throws {
        let desk = native.keptPictures
        let picture = Self.payload(try Self.picture())
        let begun = Mutex<[Date]>([])
        let isHeld = Mutex(true)
        desk.write = { payload, root, date in
            begun.withLock { $0.append(date) }
            while isHeld.withLock({ $0 }) { await Task.yield() }
            return try await KeptPicture.make(payload, under: root, on: date)
        }
        var given: [Task<Bool, Never>] = []
        for day in 0..<4 {
            desk.now = { Date(timeIntervalSince1970: 1_798_200_000 + Double(day) * 86_400) }
            given.append(Task { (try? await desk.make(picture)) != nil })
            for _ in 0..<50 { await Task.yield() }
        }
        #expect(begun.withLock { $0.count } == 1)
        isHeld.withLock { $0 = false }
        var made: [Bool] = []
        for one in given { made.append(await one.value) }
        #expect(made == [false, false, false, true])
        #expect(begun.withLock { $0.count } == 2)
        #expect(out.map(\.lastPathComponent) == ["Everything, 28 December 2026.jpg"])
    }

    @Test func inOtherColorsItComesOutInPlainOnes() async throws {
        let context = try #require(
            CGContext(
                data: nil, width: 64, height: 32, bitsPerComponent: 8, bytesPerRow: 0,
                space: CGColorSpaceCreateDeviceCMYK(), bitmapInfo: CGImageAlphaInfo.none.rawValue))
        context.setFillColor(CGColor(genericCMYKCyan: 0, magenta: 0, yellow: 1, black: 0, alpha: 1))
        context.fill(CGRect(x: 0, y: 0, width: 64, height: 32))
        let data = NSMutableData()
        let file = try #require(
            CGImageDestinationCreateWithData(data, UTType.jpeg.identifier as CFString, 1, nil))
        let yellow = try #require(context.makeImage())
        CGImageDestinationAddImage(file, yellow, nil)
        #expect(CGImageDestinationFinalize(file))
        _ = try await give(data as Data)
        let made = try #require(out.first)
        let written = try #require(NSBitmapImageRep(data: Data(contentsOf: made)))
        #expect(written.colorSpace.colorSpaceModel == .rgb)
        let color = try #require(written.colorAt(x: 30, y: 16)?.usingColorSpace(.sRGB))
        #expect(color.redComponent > 0.8 && color.greenComponent > 0.7)
        #expect(color.blueComponent < 0.4)
    }

    @Test func whatNobodyTookGoesAndWhatSomeoneTookStays() async throws {
        _ = try await give(try Self.picture())
        _ = try await give(try Self.picture(80, 40))
        #expect(out.count == 1)
        _ = try native.copyKeptPicture()
        #expect(try await native.giveKeptPicture("null") == "null")
        #expect(out.count == 1)
        _ = try await give(try Self.picture())
        #expect(try await native.giveKeptPicture("null") == "null")
        #expect(out.count == 1)
    }
}
