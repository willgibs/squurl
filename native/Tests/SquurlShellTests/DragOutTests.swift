import AppKit
import Foundation
import Testing
import WebKit

@testable import SquurlShell

/// Files by item id and variant; anything else has none.
final class MapResolver: MediaResolver, @unchecked Sendable {
    private let lock = NSLock()
    private var calls = 0
    let files: [String: URL]

    init(_ files: [String: URL]) { self.files = files }

    var count: Int { lock.withLock { calls } }

    func resolve(_ ref: MediaRef) async -> URL? {
        lock.withLock { calls += 1 }
        return files["\(ref.id)/\(ref.variant)"]
    }
}

/// Stands in for the web view as the drag's source: no session ever begins.
@MainActor
final class FakeDragSource: DragOutSource {
    var event: NSEvent? = NSEvent.mouseEvent(
        with: .leftMouseDragged, location: .zero, modifierFlags: [], timestamp: 0,
        windowNumber: 0, context: nil, eventNumber: 0, clickCount: 1, pressure: 1)
    /// What the button reads, one value per read; held once these run out.
    var held: [Bool] = []
    var appearance = NSAppearance(named: .aqua)!
    var isFlipped = true
    var begun: [[NSDraggingItem]] = []
    var holdNext = false
    var hold: CheckedContinuation<NSDragOperation, Never>?
    var answer: NSDragOperation = .copy

    var buttonHeld: Bool { held.isEmpty ? true : held.removeFirst() }
    func recentEvent(maxAge: TimeInterval) throws -> NSEvent? { event }
    func viewPoint(_ event: NSEvent) -> CGPoint { CGPoint(x: 300, y: 200) }

    func begin(_ items: [NSDraggingItem], event: NSEvent) async -> NSDragOperation {
        begun.append(items)
        guard holdNext else { return answer }
        return await withCheckedContinuation { hold = $0 }
    }
}

@MainActor @Suite struct DragOutTests {
    let dir: TempDir
    let resolver: MapResolver
    let source = FakeDragSource()
    let native: NativeCommands

    init() throws {
        dir = try TempDir()
        try dir.write("lib/originals/harbor-festival-poster--a1.png", Data([1, 2, 3]))
        try dir.write("lib/originals/grid-study--b2.jpg", Data([4, 5]))
        let lib = dir.url.appending(path: "lib/originals")
        resolver = MapResolver([
            "a1/original": lib.appending(path: "harbor-festival-poster--a1.png"),
            "b2/original": lib.appending(path: "grid-study--b2.jpg"),
        ])
        native = NativeCommands(
            webView: ShellWebView(frame: .zero, configuration: WKWebViewConfiguration()),
            resolver: resolver, effects: FakeHostEffects())
        native.dragSource = source
        native.dragFiles = DragOutFiles(root: dir.url.appending(path: "out"))
    }

    func payload(
        items: [(String, String?, String?)] = [("a1", nil, nil)], links: String = "[]",
        notes: String = "[]"
    ) -> String {
        let list = items.map { id, fileName, title in
            var fields = [#""id":"\#(id)","variant":"original""#]
            if let fileName { fields.append(#""fileName":"\#(fileName)""#) }
            if let title { fields.append(#""title":"\#(title)""#) }
            return "{\(fields.joined(separator: ","))}"
        }
        return #"{"items":[\#(list.joined(separator: ","))],"links":\#(links),"notes":\#(notes)}"#
    }

    @Test func carriesFilesAsNamedClonesLinksAsAddressesNotesAsText() async throws {
        let answer = try await native.beginFileDrag(
            payload(
                items: [("a1", nil, "Harbor Festival poster"), ("b2", "Grid study.jpg", "x")],
                links:
                    #"[{"url":"https://example.com/a","title":"Example"},{"url":"http://example.com/b"}]"#,
                notes: #"["Notes on poster type"]"#))
        #expect(answer == #"{"operation":"copy"}"#)
        let items = try #require(source.begun.first)
        #expect(items.count == 5)
        let files = items.prefix(2).compactMap { $0.item as? URL }
        #expect(files.map(\.lastPathComponent) == ["Harbor Festival poster.png", "Grid study.jpg"])
        for file in files {
            #expect(
                file.path(percentEncoded: false).hasPrefix(
                    dir.url.appending(path: "out").path(percentEncoded: false)))
        }
        #expect(try Data(contentsOf: files[0]) == Data([1, 2, 3]))
        let link = try #require(items[2].item as? NSPasteboardItem)
        #expect(link.string(forType: .URL) == "https://example.com/a")
        #expect(link.string(forType: DragOutWriter.urlName) == "Example")
        let untitled = try #require(items[3].item as? NSPasteboardItem)
        #expect(untitled.types == [.URL])
        #expect(items[4].item as? String == "Notes on poster type")
        // The first item carries the whole stack's picture; the others draw nothing.
        #expect(items[0].draggingFrame.width > 150)
        #expect(items[1].draggingFrame.size == CGSize(width: 1, height: 1))
    }

    @Test func aSecondDragWhileOneIsActiveIsBusy() async throws {
        source.holdNext = true
        let first = Task { try await native.beginFileDrag(payload()) }
        while source.hold == nil { await Task.yield() }
        await #expect(throws: BridgeError.busy("a drag is already in progress")) {
            _ = try await native.beginFileDrag(payload())
        }
        source.hold?.resume(returning: [])
        #expect(try await first.value == #"{"operation":"none"}"#)
    }

    @Test func needsTheButtonHeldAndARecentEvent() async throws {
        let refusal = BridgeError.unavailable("a drag needs the mouse button held down")
        source.held = [false]
        await #expect(throws: refusal) { _ = try await native.beginFileDrag(payload()) }
        source.event = nil
        await #expect(throws: refusal) { _ = try await native.beginFileDrag(payload()) }
        #expect(resolver.count == 0)
        #expect(source.begun.isEmpty)
    }

    @Test func aButtonLetGoWhileFilesResolveAnswersNone() async throws {
        source.held = [true, false]
        #expect(try await native.beginFileDrag(payload()) == #"{"operation":"none"}"#)
        #expect(source.begun.isEmpty)
    }

    @Test func oneToFiveHundredSavesCountingEveryKind() async throws {
        let refusal = BridgeError.badRequest("drag 1 to 500 items")
        await #expect(throws: refusal) { _ = try await native.beginFileDrag(payload(items: [])) }
        let links =
            "["
            + Array(repeating: #"{"url":"https://example.com/"}"#, count: 250)
            .joined(separator: ",") + "]"
        let notes = "[" + Array(repeating: #""n""#, count: 250).joined(separator: ",") + "]"
        await #expect(throws: refusal) {
            _ = try await native.beginFileDrag(payload(links: links, notes: notes))
        }
        #expect(resolver.count == 0)
        #expect(source.begun.isEmpty)
    }

    @Test func aFileOutsideTheLibraryIsRefused() async throws {
        await #expect(throws: BridgeError.badRequest("no file for elsewhere/original")) {
            _ = try await native.beginFileDrag(payload(items: [("elsewhere", nil, nil)]))
        }
        #expect(source.begun.isEmpty)
    }

    @Test func onlyHttpAddressesAndNotesUpToTheLimit() async throws {
        await #expect(throws: BridgeError.badRequest("only http and https addresses open")) {
            _ = try await native.beginFileDrag(
                payload(items: [], links: #"[{"url":"file:///etc/hosts"}]"#))
        }
        let long = String(repeating: "a", count: HostInput.maxText + 1)
        await #expect(throws: BridgeError.badRequest("a note is at most 100000 characters")) {
            _ = try await native.beginFileDrag(payload(items: [], notes: #"["\#(long)"]"#))
        }
        #expect(resolver.count == 0)
        #expect(source.begun.isEmpty)
        let fits = String(repeating: "a", count: HostInput.maxText)
        _ = try await native.beginFileDrag(payload(items: [], notes: #"["\#(fits)"]"#))
        #expect(source.begun.count == 1)
    }

    @Test func thePressedEntryIsDrawnOnTopInAMixedDrag() {
        // Two files, two links, a note; the first link was under the pointer.
        #expect(
            DragOutEntry.shown(items: 2, links: 2, notes: 1, pressed: .link(0)) == [
                .item(0), .item(1), .link(0),
            ])
        // Without the field: notes under links under files, as built.
        #expect(
            DragOutEntry.shown(items: 2, links: 2, notes: 1, pressed: nil) == [
                .link(1), .item(0), .item(1),
            ])
        #expect(
            DragOutEntry.shown(items: 0, links: 1, notes: 2, pressed: .note(0)) == [
                .note(1), .link(0), .note(0),
            ])
    }

    @Test func aPressedLinkInAMixedDragIsCarriedAndAPressedOutOfRangeIsRefused() async throws {
        let links = #"[{"url":"https://example.com/a"},{"url":"https://example.com/b"}]"#
        let mixed = payload(items: [("a1", nil, nil), ("b2", nil, nil)], links: links)
        let pressed = { (p: String) in String(mixed.dropLast()) + #","pressed":\#(p)}"# }
        _ = try await native.beginFileDrag(pressed(#"{"kind":"links","index":0}"#))
        #expect(source.begun.first?.count == 4)
        for bad in [#"{"kind":"links","index":2}"#, #"{"kind":"pages","index":0}"#] {
            await #expect(throws: BridgeError.badRequest("pressed names no entry of the drag")) {
                _ = try await native.beginFileDrag(pressed(bad))
            }
        }
        #expect(source.begun.count == 1)
    }
}

@MainActor @Suite struct DragOutFileTests {
    let stored = URL(filePath: "/library/originals/2026/12/harbor-festival-poster--01JX.png")

    @Test func aFileIsNamedByItsFileNameElseItsTitleElseAsStored() {
        #expect(
            DragOutFiles.name(fileName: "Poster.png", title: "T", stored: stored) == "Poster.png")
        #expect(
            DragOutFiles.name(fileName: nil, title: "Harbor Festival poster", stored: stored)
                == "Harbor Festival poster.png")
        #expect(
            DragOutFiles.name(fileName: " ", title: nil, stored: stored) == stored.lastPathComponent
        )
    }

    @Test func separatorsColonsAndControlCharactersGo() {
        #expect(
            DragOutFiles.name(fileName: "a/b:c\u{0}d\nе.png", title: nil, stored: stored)
                == "abcdе.png")
        #expect(
            DragOutFiles.name(fileName: nil, title: "../../etc/passwd", stored: stored)
                == "etcpasswd.png")
    }

    @Test func dotsCannotLeaveTheFolderOrHideTheFile() {
        #expect(
            DragOutFiles.name(fileName: "..", title: "", stored: stored) == stored.lastPathComponent
        )
        #expect(
            DragOutFiles.name(fileName: "../..", title: "..", stored: stored)
                == stored.lastPathComponent)
        #expect(
            DragOutFiles.name(fileName: ".hidden.png", title: nil, stored: stored) == "hidden.png")
        #expect(
            DragOutFiles.name(fileName: nil, title: ". . .profile", stored: stored)
                == "profile.png")
    }

    @Test func anEmptyNameFallsBackToTheStoredOne() {
        #expect(
            DragOutFiles.name(fileName: "", title: "", stored: stored) == stored.lastPathComponent)
        #expect(
            DragOutFiles.name(fileName: "\u{1}\u{7f}", title: " \n", stored: stored)
                == stored.lastPathComponent)
    }

    @Test func theExtensionIsTheStoredFilesOwnNeverThePages() {
        #expect(
            DragOutFiles.name(fileName: "Poster.exe", title: nil, stored: stored) == "Poster.png")
        #expect(
            DragOutFiles.name(fileName: "Poster.PNG", title: nil, stored: stored) == "Poster.png")
        #expect(DragOutFiles.name(fileName: "Poster", title: nil, stored: stored) == "Poster.png")
        #expect(
            DragOutFiles.name(fileName: nil, title: "Report.app", stored: stored)
                == "Report.app.png")
        let bare = URL(filePath: "/library/originals/2026/12/readme--01JX")
        #expect(DragOutFiles.name(fileName: "readme.sh", title: nil, stored: bare) == "readme")
    }

    @Test func aNameIsCutTo255BytesKeepingTheStoredExtension() {
        let name = DragOutFiles.name(
            fileName: String(repeating: "é", count: 200) + ".jpeg", title: nil, stored: stored)
        #expect(name.utf8.count <= 255)
        #expect(name.hasSuffix("é.png"))
    }

    @Test func directionOverridesAndInvisibleCharactersGo() {
        // A right-to-left override would show "evil.exe.png" as "evilgnp.exe.png" in Finder.
        #expect(
            DragOutFiles.name(fileName: "evil\u{202E}gnp.exe", title: nil, stored: stored)
                == "evilgnp.png")
        #expect(
            DragOutFiles.name(
                fileName: nil, title: "\u{200B}\u{FEFF}Grid\u{2066} study\u{200D}", stored: stored)
                == "Grid study.png")
        #expect(
            DragOutFiles.name(fileName: "\u{200B}\u{202E}", title: nil, stored: stored)
                == stored.lastPathComponent)
    }

    @Test func aNameOfOnlyDotsFallsBackToTheStoredOne() {
        #expect(
            DragOutFiles.name(fileName: "...", title: ". .", stored: stored)
                == stored.lastPathComponent)
    }

    @Test func aLongMultibyteNameIsCutOnACharacterBoundary() {
        // Four bytes a character, and a character of two scalars: no cut lands inside either.
        for unit in ["𝔸", "e\u{301}", "👍🏽"] {
            let name = DragOutFiles.name(
                fileName: nil, title: String(repeating: unit, count: 100), stored: stored)
            #expect(name.utf8.count <= 255)
            #expect(name.hasSuffix(".png"))
            let base = String(name.dropLast(4))
            #expect(base.allSatisfy { String($0) == unit })
            #expect(String(decoding: Array(name.utf8), as: UTF8.self) == name)
        }
    }

    @Test func clashesTakeTwoThenThree() throws {
        let dir = try TempDir()
        try dir.write("lib/a--1.jpg", Data([1]))
        try dir.write("lib/b--2.jpg", Data([2]))
        try dir.write("lib/c--3.jpg", Data([3]))
        let lib = dir.url.appending(path: "lib")
        let files = DragOutFiles(root: dir.url.appending(path: "out"))
        let copies = files.copies([
            (lib.appending(path: "a--1.jpg"), nil, "Grid study"),
            (lib.appending(path: "b--2.jpg"), "grid study.jpg", nil),
            (lib.appending(path: "c--3.jpg"), nil, "Grid study"),
        ])
        #expect(
            copies.map(\.lastPathComponent) == [
                "Grid study.jpg", "grid study 2.jpg", "Grid study 3.jpg",
            ])
        #expect(try copies.map { try Data(contentsOf: $0) } == [Data([1]), Data([2]), Data([3])])
        let folder = copies[0].deletingLastPathComponent().path(percentEncoded: false)
        let mode =
            try FileManager.default.attributesOfItem(atPath: folder)[.posixPermissions] as? Int
        #expect(mode == 0o700)
        files.removeAll()
        #expect(
            !FileManager.default.fileExists(
                atPath: dir.url.appending(path: "out").path(percentEncoded: false)))
    }

    @Test func noNameFromThePagePlacesAFileOutsideTheDragsFolder() throws {
        let dir = try TempDir()
        try dir.write("lib/a--1.jpg", Data([1]))
        try dir.write("lib/b--2.jpg", Data([2]))
        let lib = dir.url.appending(path: "lib")
        let out = dir.url.appending(path: "out")
        let copies = DragOutFiles(root: out).copies([
            (lib.appending(path: "a--1.jpg"), "../../escape.sh", nil),
            (lib.appending(path: "b--2.jpg"), "..", "/tmp/../x"),
        ])
        #expect(copies.map(\.lastPathComponent) == ["escape.jpg", "tmp..x.jpg"])
        for copy in copies {
            let parent = copy.deletingLastPathComponent().deletingLastPathComponent()
            #expect(parent.standardizedFileURL.path == out.standardizedFileURL.path)
        }
    }

    @Test func aFileThatCannotBeClonedGoesAsStored() throws {
        let dir = try TempDir()
        try dir.write("lib/a--1.jpg", Data([1]))
        // The copies' folder cannot be made: a file stands where it would go.
        try dir.write("out", Data([0]))
        let original = dir.url.appending(path: "lib/a--1.jpg")
        let copies = DragOutFiles(root: dir.url.appending(path: "out")).copies([
            (original, nil, "Grid")
        ])
        #expect(copies == [original])
    }

    @Test func theFolderIsInsideThePastedFilesRemovedAtQuit() {
        let root = DragOutFiles.defaultRoot().path(percentEncoded: false)
        #expect(root.hasPrefix(FileIntake.defaultTemporaryRoot().path(percentEncoded: false)))
    }
}
