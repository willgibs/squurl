import AppKit
import SquurlCore
import SquurlModels
import Synchronization
import Testing
import WebKit

@testable import SquurlShell

/// A board's picture saved, copied and dragged out: stand-ins for the drawing, the panel, the
/// clipboard and the drag, and files in a temporary folder.
@MainActor @Suite(.timeLimit(.minutes(5))) struct BoardPictureCommandTests {
    let dir: TempDir
    let source = FakeDragSource()
    let effects = FakeHostEffects()
    let native: NativeCommands
    let drawer: Drawer
    let id = BoardID.generate().rawValue

    /// Writes a small PNG for every picture asked for, after `gate` if there is one.
    final class Drawer: Sendable {
        let asked = Mutex<[API.BoardsPictureParams]>([])
        let error = Mutex<BoardPictureError?>(nil)
        let held = Mutex(false)
        let folder: URL
        init(_ folder: URL) { self.folder = folder }

        func draw(_ params: API.BoardsPictureParams) async throws -> (DrawnBoard, URL) {
            asked.withLock { $0.append(params) }
            while held.withLock({ $0 }) { try await Task.sleep(for: .milliseconds(5)) }
            if let error = error.withLock({ $0 }) { throw error }
            let file = folder.appending(path: "\(UUID().uuidString).png")
            let bitmap = NSBitmapImageRep(
                bitmapDataPlanes: nil, pixelsWide: 40, pixelsHigh: 20, bitsPerSample: 8,
                samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
                bytesPerRow: 0, bitsPerPixel: 0)
            try bitmap?.representation(using: .png, properties: [:])?.write(to: file)
            return (DrawnBoard(width: 40, height: 20, scale: 1), file)
        }
    }

    init() throws {
        dir = try TempDir()
        try dir.write("library/here", Data())
        try dir.write("saved/here", Data())
        drawer = Drawer(dir.url.appending(path: "library"))
        native = NativeCommands(
            webView: ShellWebView(frame: .zero, configuration: WKWebViewConfiguration()),
            resolver: MapResolver([:]), effects: effects)
        native.dragSource = source
        native.boardPictures = BoardPictureDesk(root: dir.url.appending(path: "out"))
        native.boardPictures.make = { [drawer] in try await drawer.draw($0) }
        native.askWhere = { _, _ in
            Issue.record("a panel was asked for")
            return nil
        }
    }

    func picture(_ name: String = "Kitchen", version: String = "1", scale: Double = 2) -> String {
        """
        {"id":"\(id)","scale":\(scale),"background":"dark","name":"\(name)","version":"\(version)"}
        """
    }

    func names(_ folder: String) -> [String] {
        let url = dir.url.appending(path: folder)
        let found = FileManager.default.enumerator(at: url, includingPropertiesForKeys: nil)
        return (found?.allObjects as? [URL] ?? []).filter { !$0.hasDirectoryPath }
            .map(\.lastPathComponent).filter { $0 != "here" }.sorted()
    }

    @Test func oneDrawingServesACopyASaveAndADrag() async throws {
        #expect(
            try await native.readyBoardPicture(picture()).contains(#""width":40"#))
        #expect(try await native.copyBoardPicture(picture()) == #"{"copied":true}"#)
        #expect(effects.copiedFiles.map { $0.map(\.lastPathComponent) } == [["Kitchen.png"]])

        let place = dir.url.appending(path: "saved/Mine.png")
        try Data("before".utf8).write(to: place)
        native.askWhere = { name, _ in
            #expect(name == "Kitchen.png")
            return place
        }
        #expect(try await native.saveBoardPicture(picture()) == #"{"saved":true}"#)
        #expect(NSImage(contentsOf: place)?.representations.first?.pixelsWide == 40)
        #expect(names("saved") == ["Mine.png"])

        let drag = #"{"picture":\#(picture()),"grab":{"x":0.5,"y":0.5}}"#
        #expect(try await native.dragBoardPicture(drag) == #"{"operation":"copy"}"#)
        let held = try #require(source.begun.first)
        #expect(held.count == 1)
        let file = try #require(held.first?.item as? URL)
        #expect(file.lastPathComponent == "Kitchen.png")
        #expect(FileManager.default.fileExists(atPath: file.path(percentEncoded: false)))

        #expect(drawer.asked.withLock { $0.count } == 1)
        let params = try #require(drawer.asked.withLock { $0.first })
        #expect(params.scale == 2 && params.background == .dark && params.frameId == nil)
        #expect(names("library").isEmpty)
        // Handed out, so it stays when the panel closes.
        _ = try await native.readyBoardPicture("null")
        #expect(names("out") == ["Kitchen.png"])
    }

    @Test func aBoardThatChangedIsDrawnAgainAndWhatNobodyTookGoes() async throws {
        _ = try await native.readyBoardPicture(picture())
        _ = try await native.readyBoardPicture(picture(version: "2"))
        #expect(drawer.asked.withLock { $0.count } == 2)
        _ = try await native.readyBoardPicture("null")
        for _ in 0..<200 where !names("out").isEmpty {
            try await Task.sleep(for: .milliseconds(10))
        }
        #expect(names("out").isEmpty && names("library").isEmpty)
    }

    /// The size changed while Copy waits: what was copied is what was asked for.
    @Test func aCopyIsNotLostToTheNextChoice() async throws {
        drawer.held.withLock { $0 = true }
        let copy = Task { try await native.copyBoardPicture(picture()) }
        while drawer.asked.withLock({ $0.isEmpty }) { await Task.yield() }
        let next = Task { try await native.readyBoardPicture(picture(scale: 3)) }
        while drawer.asked.withLock({ $0.count }) < 2 { await Task.yield() }
        drawer.held.withLock { $0 = false }
        #expect(try await copy.value == #"{"copied":true}"#)
        _ = try await next.value
        #expect(effects.copiedFiles.count == 1)
    }

    @Test func aCanceledPanelSavesNothing() async throws {
        native.askWhere = { _, _ in nil }
        #expect(try await native.saveBoardPicture(picture()) == #"{"saved":false}"#)
        #expect(names("saved").isEmpty)
    }

    @Test func whatCannotBeDrawnIsSaidAndTriedAgain() async throws {
        drawer.error.withLock {
            $0 = BoardPictureError(
                error: API.ApiError(code: .conflict, message: "nothing on this board to draw"))
        }
        await #expect(throws: BridgeError.failed("nothing on this board to draw")) {
            _ = try await native.copyBoardPicture(picture())
        }
        #expect(effects.copiedFiles.isEmpty)
        drawer.error.withLock { $0 = nil }
        #expect(try await native.copyBoardPicture(picture()) == #"{"copied":true}"#)
    }

    @Test func theButtonLetGoWhileItIsDrawnBeginsNoDrag() async throws {
        source.held = [true, false]
        let drag = #"{"picture":\#(picture())}"#
        #expect(try await native.dragBoardPicture(drag) == #"{"operation":"none"}"#)
        #expect(source.begun.isEmpty)
    }

    /// The name is the person's text and the rest the page's: neither leaves the folder.
    @Test func namesAndRequestsAreChecked() async throws {
        #expect(BoardPictureDesk.fileName("../../a/b:c\u{0}") == "abc.png")
        // Nothing that could be seen: dots and spaces, marks without a letter, characters that show
        // nothing, and one letter under more accents than a name has room for.
        let accents = String(repeating: "\u{0301}", count: 300)
        for unseen in [
            "", " . ", "\u{0301}\u{0302}", "\u{200B}\u{2060}\u{3164}", "\u{00A0}", "a" + accents,
        ] {
            #expect(
                BoardPictureDesk.fileName(unseen) == "Board.png", "\(unseen.unicodeScalars.count)")
        }
        #expect(BoardPictureDesk.fileName("Plans a" + accents) == "Plans.png")
        #expect(BoardPictureDesk.fileName("É 👩 青") == "É 👩 青.png")
        #expect(BoardPictureDesk.fileName(String(repeating: "é", count: 200)).utf8.count <= 255)
        #expect(BoardPictureDesk.fileName("v1.2") == "v1.2.png")
        for bad in [
            #"{"id":"brd_x","scale":1,"background":"dark","name":"a","version":"1"}"#,
            picture(scale: 40), picture().replacingOccurrences(of: "dark", with: "red"),
        ] {
            await #expect(throws: BridgeError.self) { _ = try await native.copyBoardPicture(bad) }
        }
        #expect(drawer.asked.withLock { $0.isEmpty })
        native.boardPictures.make = nil
        await #expect(throws: BridgeError.unavailable("no library to draw from")) {
            _ = try await native.copyBoardPicture(picture())
        }
    }
}
