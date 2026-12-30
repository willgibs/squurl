import AppKit
import Foundation
import SquurlCore
import SquurlModels
import SquurlStore
import SquurlTestKit
import Testing
import WebKit

@testable import SquurlShell

/// A file that leaves Squurl is called what its item is called, whichever way it goes out: from a
/// library in a temporary folder, with a stand-in for the drag, the pasteboard and the share sheet.
@MainActor @Suite struct OutgoingNameTests {
    let dir: TempDir
    let effects = FakeHostEffects()
    let source = FakeDragSource()
    let webView = ShellWebView(frame: .zero, configuration: WKWebViewConfiguration())

    init() throws { dir = try TempDir() }

    /// Has the library's answers, as the window does.
    func native(_ resolver: any MediaResolver) -> NativeCommands {
        let native = NativeCommands(webView: webView, resolver: resolver, effects: effects)
        native.dragSource = source
        native.dragFiles = DragOutFiles(root: dir.url.appending(path: "out"))
        return native
    }

    /// Adds a file, whose bytes are its own name, under a title.
    func add(_ name: String, _ title: String?, to library: LibraryHost) async throws -> String {
        try dir.write("in/\(name)", Data(name.utf8))
        return try await library.store.addItem(
            fromFile: dir.url.appending(path: "in/\(name)"), options: .init(title: title)
        ).itemID.rawValue
    }

    func withLibrary(_ body: (LibraryHost) async throws -> Void) async throws {
        let library = try await LibraryHost.open(at: dir.url.appending(path: "T.squurllibrary"))
        do { try await body(library) } catch {
            await library.close()
            throw error
        }
        await library.close()
    }

    func dragged() throws -> [URL] {
        try #require(source.begun.last).compactMap { $0.item as? URL }
    }

    @Test func aDragACopyAndThePanelsHaveTheTitle() async throws {
        try await withLibrary { library in
            let chair = try await add("flora-03.jpg", "Teal chair", to: library)
            let radio = try await add("Loop.mp4", "Radio, tuning", to: library)
            let plain = try await add("IMG_2041.png", nil, to: library)
            let names = ["Teal chair.jpg", "Radio, tuning.mp4", "IMG_2041.png"]
            let bytes = ["flora-03.jpg", "Loop.mp4", "IMG_2041.png"].map { Data($0.utf8) }
            let ids = [chair, radio, plain]
            let items = ids.map { ["id": $0, "variant": "original"] }

            let panel = PanelMedia(library.mediaResolver)
            panel.give(ids, notAnyMore: [])
            for resolver in [library.mediaResolver, panel] as [any MediaResolver] {
                let native = native(resolver)
                _ = try await native.beginFileDrag(json(["items": items]))
                #expect(try dragged().map(\.lastPathComponent) == names)
                #expect(try dragged().map { try Data(contentsOf: $0) } == bytes)
                _ = try await native.copyPicture(json(["itemIds": ids]))
                let copied = try #require(effects.copiedFiles.last)
                #expect(copied.map(\.lastPathComponent) == names)
                #expect(try copied.map { try Data(contentsOf: $0) } == bytes)
            }
            // Nothing in the library is called anything else for it.
            let stored = try #require(try await library.store.originalFileURL(for: ItemID(chair)!))
            #expect(stored.lastPathComponent == "teal-chair--\(chair).jpg")
        }
    }

    @Test func theShareSheetHasTheTitleToo() async throws {
        try await withLibrary { library in
            let chair = try await add("flora-03.jpg", "Teal chair", to: library)
            let native = native(library.mediaResolver)
            var shown: [Any] = []
            native.showShareSheet = { items, _, _ in shown = items }
            // The sheet is of a window: one that is never shown.
            let window = NSWindow(
                contentRect: .zero, styleMask: [], backing: .buffered, defer: true)
            window.isReleasedWhenClosed = false
            window.contentView = webView
            _ = try await native.share(
                json([
                    "items": [["id": chair, "variant": "original"]],
                    "urls": ["https://example.com/"], "x": 1, "y": 2,
                ]))
            #expect((shown.first as? URL)?.lastPathComponent == "Teal chair.jpg")
            #expect(shown.count == 2)
        }
    }

    /// A picture saved from a page under another kind's ending, once ingest has read it.
    @Test func aPictureLeavesAsWhatItIs() async throws {
        let picture = NSBitmapImageRep(
            bitmapDataPlanes: nil, pixelsWide: 8, pixelsHigh: 8, bitsPerSample: 8,
            samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
            bytesPerRow: 0, bitsPerPixel: 0)
        try dir.write(
            "in/flora-03.jpg", try #require(picture?.representation(using: .png, properties: [:])))
        try await withLibrary { library in
            let app = try await library.openAppSession()
            let file = dir.url.appending(path: "in/flora-03.jpg").path(percentEncoded: false)
            let answer = try BoardPictureConsentTests.object(
                await app.handle(
                    Data(
                        json([
                            "v": 1, "id": "a", "command": "items.add",
                            "params": [
                                "inputs": [["kind": "file", "path": file, "title": "Teal chair"]]
                            ],
                        ]).utf8)))
            let outcomes = (answer["result"] as? [String: Any])?["outcomes"] as? [[String: Any]]
            let id = try #require(outcomes?.first?["id"] as? String, "\(answer)")
            #expect(await library.waitUntilIngestIdle())
            _ = try await native(library.mediaResolver).copyPicture(json(["itemIds": [id]]))
            #expect(effects.copiedFiles.last?.map(\.lastPathComponent) == ["Teal chair.png"])
        }
    }

    /// macOS's note of where a file came from goes along, and so does no ending that only its sender
    /// gave it.
    @Test func whatCameFromElsewhereLeavesAsThat() async throws {
        try await withLibrary { library in
            let agent = try await library.core.openSession(
                id: .generate(), name: "Agent", kind: .agent, scopes: [.add])
            let picture = NSBitmapImageRep(
                bitmapDataPlanes: nil, pixelsWide: 8, pixelsHigh: 8, bitsPerSample: 8,
                samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
                bytesPerRow: 0, bitsPerPixel: 0)
            let png = try #require(picture?.representation(using: .png, properties: [:]))
            let inputs = [("image/jpeg", png), ("text/html", Data("only words".utf8))].map {
                ["kind": "data", "mime": $0, "base64": $1.base64EncodedString(), "title": "Chair"]
            }
            let answer = try BoardPictureConsentTests.object(
                await agent.handle(
                    Data(
                        json([
                            "v": 1, "id": "a", "command": "items.add", "params": ["inputs": inputs],
                        ]).utf8)))
            let outcomes = (answer["result"] as? [String: Any])?["outcomes"] as? [[String: Any]]
            let ids = (outcomes ?? []).compactMap { $0["id"] as? String }
            try #require(ids.count == 2, "\(answer)")
            let native = native(library.mediaResolver)
            _ = try await native.beginFileDrag(
                json(["items": ids.map { ["id": $0, "variant": "original"] }]))
            _ = try await native.copyPicture(json(["itemIds": ids]))
            for files in [try dragged(), try #require(effects.copiedFiles.last)] {
                #expect(files.map(\.lastPathComponent) == ["Chair.png", "Chair"])
                #expect(files.allSatisfy { FromElsewhere.isNoted($0.path) })
            }
        }
    }

    /// A file has no ending when its bytes bear none out, and its title or the name it came with
    /// does not give it one after all.
    @Test func aFileWithoutAnEndingGetsNoneFromItsName() throws {
        try dir.write("stored", Data("only words".utf8))
        let stored = dir.url.appending(path: "stored")
        func name(_ item: OriginalNames) -> String { OutgoingName(item, stored: stored).text() }
        #expect(name(.init(title: "Chair.command")) == "Chair-command")
        #expect(name(.init(title: "Chair.tar.gz ")) == "Chair.tar-gz")
        #expect(name(.init(fileName: "Chair.command.unknown")) == "Chair-command")
        // Also where the name is cut.
        let long = String(repeating: "a", count: 247) + ".command and more"
        #expect((name(.init(title: long)) as NSString).pathExtension.isEmpty)
        // Numbers and sentences are no endings.
        #expect(name(.init(title: "Report 2.0")) == "Report 2.0")
        #expect(name(.init(title: "Chair no. 14 by Thonet")) == "Chair no. 14 by Thonet")
    }

    /// The panel's page has the names of what it was given, and of nothing else.
    @Test func thePanelHasNoNameOfAnItemItWasNotGiven() async throws {
        let library = MapResolver([:], names: ["a": .init(title: "A"), "b": .init(title: "B")])
        let panel = PanelMedia(library)
        panel.give(["a"], notAnyMore: [])
        #expect(await panel.names(of: ["a", "b"]) == ["a": .init(title: "A")])
    }

    /// What a paste brings is there after Squurl has quit, and only what Squurl put there is touched.
    /// The pasteboard is one of the test's own.
    @Test func aCopyOutlivesSquurl() throws {
        try dir.write("lib/teal-chair--1.txt", Data("chair".utf8))
        let stored = dir.url.appending(path: "lib/teal-chair--1.txt")
        let files = DragOutFiles(root: dir.url.appending(path: "out"))
        let real = SystemHostEffects()
        real.pasteboard = NSPasteboard(name: .init("squurl-test-\(UUID().uuidString)"))
        defer { real.pasteboard.releaseGlobally() }
        func pasted() -> [URL]? {
            real.pasteboard.readObjects(forClasses: [NSURL.self]) as? [URL]
        }
        func quit() {
            real.leaveOriginals()
            files.removeAll()
        }

        let copies = files.copies([(stored, .init(title: "Teal chair"))])
        #expect(real.copy(files: copies, of: [stored]))
        #expect(pasted()?.map(\.lastPathComponent) == ["Teal chair.txt"])
        quit()
        let left = try #require(pasted()?.first)
        #expect(try Data(contentsOf: left) == Data("chair".utf8))

        #expect(real.copy(files: files.copies([(stored, nil)]), of: [stored]))
        #expect(real.copy("words of another kind"))
        quit()
        #expect(real.pasteboard.string(forType: .string) == "words of another kind")
    }
}

/// The rule itself.
@Suite struct OutgoingNameRuleTests {
    static let stored = URL(filePath: "/library/originals/2026/12/harbor-festival-poster--01JX.png")

    func name(
        _ title: String?, _ fileName: String? = nil, mime: String? = nil, stored: URL = stored
    ) -> String {
        OutgoingName(.init(title: title, fileName: fileName, mime: mime), stored: stored).text()
    }

    @Test func theTitleElseTheFileNameElseTheStoredName() {
        #expect(name("Teal chair", "flora-03.png") == "Teal chair.png")
        #expect(name(nil, "flora-03.png") == "flora-03.png")
        #expect(name("  ", "flora-03.png") == "flora-03.png")
        #expect(name(nil, " ") == Self.stored.lastPathComponent)
        #expect(OutgoingName(nil, stored: Self.stored).text() == Self.stored.lastPathComponent)
    }

    @Test func aTitleThatIsTheFileNameAgainChangesNothing() {
        #expect(name("flora-03.png", "flora-03.png") == "flora-03.png")
        #expect(name("flora-03", "flora-03.png") == "flora-03.png")
        // The name's own ending, though the file is of another kind.
        #expect(name("flora-03.jpeg", "flora-03.jpeg") == "flora-03.png")
        #expect(name("  Loop   1.png", "Loop 1.png") == "Loop 1.png")
    }

    @Test func theEndingIsTheFilesOwnNeverAStrangers() {
        #expect(name(nil, "Poster.exe") == "Poster.png")
        #expect(name(nil, "Poster") == "Poster.png")
        #expect(name("Report.app") == "Report.app.png")
        #expect(name("Teal chair.PNG", "flora-03.png") == "Teal chair.png")
        #expect(name("Version 2.0", "flora-03.png") == "Version 2.0.png")
        #expect(name(".png") == "png.png")
        let photo = URL(filePath: "/library/originals/2026/12/photo--01JX.jpg")
        #expect(name("Teal chair.jpeg", stored: photo) == "Teal chair.jpg")
        let bare = URL(filePath: "/library/originals/2026/12/readme--01JX")
        #expect(name(nil, "readme.sh", stored: bare) == "readme")
    }

    /// As ingest found them to be.
    @Test func aPictureUnderAnothersEndingLeavesUnderItsOwn() {
        let photo = URL(filePath: "/library/originals/2026/12/photo--01JX.jpg")
        #expect(
            name("Teal chair", "photo.jpg", mime: "image/webp", stored: photo) == "Teal chair.webp")
        #expect(name("photo.jpg", "photo.jpg", mime: "image/webp", stored: photo) == "photo.webp")
        #expect(
            name("Teal chair", "photo.jpg", mime: "image/jpeg", stored: photo) == "Teal chair.jpg")
        let bare = URL(filePath: "/library/originals/2026/12/photo--01JX")
        #expect(name("Teal chair", "photo", mime: "image/png", stored: bare) == "Teal chair.png")
        #expect(name("Teal chair", mime: "application/octet-stream", stored: bare) == "Teal chair")
        // An Illustrator file holds a PDF, and a video's kind is told by its ending.
        let drawing = URL(filePath: "/library/originals/2026/12/logo--01JX.ai")
        #expect(name("Logo", mime: "application/pdf", stored: drawing) == "Logo.ai")
        let video = URL(filePath: "/library/originals/2026/12/loop--01JX.mkv")
        #expect(name("Loop", mime: "video/mp4", stored: video) == "Loop.mkv")
    }

    @Test func whatFinderDoesNotTakeGoes() {
        #expect(name("Before/After, 24/7") == "Before-After, 24-7.png")
        #expect(name("Radio: tuning at 9:41") == "Radio tuning at 9-41.png")
        #expect(name("Home / Work\n\t2026") == "Home Work 2026.png")
        #expect(name("../../etc/passwd") == "etc-passwd.png")
        #expect(name(". . .profile") == "profile.png")
        #expect(name("a\u{0}b\u{7f}\u{2028}c") == "ab c.png")
        #expect(name(nil, "a/b:c\u{0}d\nе.png") == "abcdе.png")
        #expect(name(nil, ".hidden.png") == "hidden.png")
        for nothing in ["", "..", ". .", " \n", "\u{1}\u{7f}", "/", "\u{0301}", "\u{200B}\u{202E}"]
        {
            #expect(name(nothing, nothing) == Self.stored.lastPathComponent)
        }
    }

    @Test func nothingInvisibleOrTurningTheDirectionIsLeft() {
        // A right-to-left override would show "evil.exe.png" as "evilgnp.exe.png" in Finder.
        #expect(name("evil\u{202E}gnp.exe") == "evilgnp.exe.png")
        #expect(name(nil, "evil\u{202E}gnp.exe") == "evilgnp.png")
        #expect(name("\u{200B}\u{FEFF}Grid\u{2066} study\u{200D}") == "Grid study.png")
        // What holds a family or a word together is no such thing.
        #expect(
            name("👨\u{200D}👩\u{200D}👧 می\u{200C}خواهم") == "👨\u{200D}👩\u{200D}👧 می\u{200C}خواهم.png"
        )
    }

    @Test func aLongNameIsCutBetweenWholeCharacters() {
        for unit in ["𝔸", "é", "👍🏽", "👨\u{200D}👩\u{200D}👧"] {
            for made in [
                name(String(repeating: unit, count: 200)),
                name(nil, String(repeating: unit, count: 200) + ".jpeg"),
            ] {
                #expect((230...255).contains(made.utf8.count) && made.hasSuffix(".png"))
                #expect(made.dropLast(4).allSatisfy { String($0) == unit })
            }
        }
        // One letter under more accents than there is room for is no name.
        let letter = "a" + String(repeating: "\u{0301}", count: 300)
        #expect(name(nil, letter) == Self.stored.lastPathComponent)
    }
}
