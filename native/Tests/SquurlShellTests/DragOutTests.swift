import AppKit
import Foundation
import SquurlStore
import Testing
import WebKit

@testable import SquurlShell

/// Files by item id and variant, and what their items are called; anything else has none.
final class MapResolver: MediaResolver, @unchecked Sendable {
    private let lock = NSLock()
    private var calls = 0
    let files: [String: URL]
    let names: [String: OriginalNames]

    init(_ files: [String: URL], names: [String: OriginalNames] = [:]) {
        self.files = files
        self.names = names
    }

    func names(of ids: [String]) async -> [String: OriginalNames] {
        names.filter { ids.contains($0.key) }
    }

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
    var zoom: CGFloat = 1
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
        resolver = MapResolver(
            [
                "a1/original": lib.appending(path: "harbor-festival-poster--a1.png"),
                "b2/original": lib.appending(path: "grid-study--b2.jpg"),
            ],
            names: [
                "a1": OriginalNames(title: "Harbor Festival poster", fileName: "scan 4.png"),
                "b2": OriginalNames(fileName: "Grid study.jpg"),
            ])
        native = NativeCommands(
            webView: ShellWebView(frame: .zero, configuration: WKWebViewConfiguration()),
            resolver: resolver, effects: FakeHostEffects())
        native.dragSource = source
        native.dragFiles = DragOutFiles(root: dir.url.appending(path: "out"))
    }

    func payload(items: [String] = ["a1"], links: String = "[]", notes: String = "[]") -> String {
        let list = items.map { #"{"id":"\#($0)","variant":"original"}"# }
        return #"{"items":[\#(list.joined(separator: ","))],"links":\#(links),"notes":\#(notes)}"#
    }

    @Test func carriesFilesAsNamedClonesLinksAsAddressesNotesAsText() async throws {
        let answer = try await native.beginFileDrag(
            payload(
                items: ["a1", "b2"],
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
            _ = try await native.beginFileDrag(payload(items: ["elsewhere"]))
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
        let mixed = payload(items: ["a1", "b2"], links: links)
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
    /// A folder with a library's files, and the copies made of them in another.
    let dir: TempDir
    var out: URL { dir.url.appending(path: "out") }

    init() throws { dir = try TempDir() }

    func copies(_ items: [(stored: String, item: OriginalNames?)]) throws -> [URL] {
        let files = try items.map { stored, item in
            try dir.write("lib/\(stored)", Data(stored.utf8))
            return (stored: dir.url.appending(path: "lib/\(stored)"), item: item)
        }
        return DragOutFiles(root: out).copies(files)
    }

    @Test func filesOfOneNameAllArriveNumbered() throws {
        let stored = ["a--1.jpg", "b--2.jpg", "c--3.jpg", "d--4.jpg", "e--5.png", "f--6.jpg"]
        let titles = [
            "Teal chair", "teal chair", "Teal chair 2", "Teal chair", "Teal chair", "Teal chair",
        ]
        let made = try copies(zip(stored, titles).map { ($0, OriginalNames(title: $1)) })
        #expect(
            made.map(\.lastPathComponent) == [
                "Teal chair.jpg", "teal chair 2.jpg", "Teal chair 2 2.jpg", "Teal chair 3.jpg",
                "Teal chair.png", "Teal chair 4.jpg",
            ])
        #expect(try made.map { try Data(contentsOf: $0) } == stored.map { Data($0.utf8) })
    }

    /// The number has its place in a name that fills all the room there is.
    @Test func longNamesAreNumberedToo() throws {
        let title = String(repeating: "Radio tuning ", count: 40)
        let made = try copies(
            ["a--1.jpg", "b--2.jpg", "c--3.jpg"].map { ($0, .init(title: title)) })
        let names = made.map(\.lastPathComponent)
        #expect(names.allSatisfy { $0.utf8.count <= 255 && $0.hasPrefix("Radio tuning Radio") })
        #expect(names[1].hasSuffix(" 2.jpg") && names[2].hasSuffix(" 3.jpg"))
        #expect(Set(names).count == 3)
    }

    /// The file system folds more letters than case has.
    @Test func namesTheFileSystemTakesForOneBothArrive() throws {
        let made = try copies([
            ("a--1.jpg", .init(title: "Straße")), ("b--2.jpg", .init(title: "STRASSE")),
            ("c--3.jpg", .init(title: "Caf\u{e9}")),
            ("d--4.jpg", .init(fileName: "Cafe\u{301}.jpg")),
        ])
        #expect(
            made.map(\.lastPathComponent) == [
                "Straße.jpg", "STRASSE 2.jpg", "Caf\u{e9}.jpg", "Cafe\u{301} 2.jpg",
            ])
        #expect(
            try made.map { String(decoding: try Data(contentsOf: $0), as: UTF8.self) }
                == ["a--1.jpg", "b--2.jpg", "c--3.jpg", "d--4.jpg"])
    }

    @Test func fiveHundredOfOneNameAreMadeAtOnce() throws {
        let made = try copies((1...500).map { ("n--\($0).jpg", OriginalNames(title: "Untitled")) })
        #expect(Set(made.map(\.lastPathComponent)).count == 500)
        #expect(made.last?.lastPathComponent == "Untitled 500.jpg")
    }

    @Test func theFolderIsThePersonsAloneAndGoes() throws {
        let made = try copies([("a--1.jpg", nil)])
        #expect(made.map(\.lastPathComponent) == ["a--1.jpg"])
        let folder = made[0].deletingLastPathComponent().path(percentEncoded: false)
        let mode =
            try FileManager.default.attributesOfItem(atPath: folder)[.posixPermissions] as? Int
        #expect(mode == 0o700)
        DragOutFiles(root: out).removeAll()
        #expect(!FileManager.default.fileExists(atPath: out.path(percentEncoded: false)))
    }

    @Test func noNamePlacesAFileOutsideItsFolder() throws {
        let made = try copies([
            ("a--1.jpg", .init(fileName: "../../escape.sh")),
            ("b--2.jpg", .init(title: "/tmp/../x")),
            ("c--3.jpg", .init(title: "..", fileName: "/")),
        ])
        #expect(made.map(\.lastPathComponent) == ["escape.jpg", "tmp .. x.jpg", "c--3.jpg"])
        for copy in made {
            let parent = copy.deletingLastPathComponent().deletingLastPathComponent()
            #expect(parent.standardizedFileURL.path == out.standardizedFileURL.path)
        }
    }

    @Test func aFileThatCannotBeClonedGoesAsStored() throws {
        // The copies' folder cannot be made: a file stands where it would go.
        try dir.write("out", Data([0]))
        let made = try copies([("a--1.jpg", .init(title: "Grid"))])
        #expect(made == [dir.url.appending(path: "lib/a--1.jpg")])
    }

    @Test func theFolderIsInsideThePastedFilesRemovedAtQuit() {
        let root = DragOutFiles.defaultRoot().path(percentEncoded: false)
        #expect(root.hasPrefix(FileIntake.defaultTemporaryRoot().path(percentEncoded: false)))
    }
}
