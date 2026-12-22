import Foundation
import ImageIO
import SquurlCore
import SquurlModels
import Synchronization
import Testing
import WebKit

@testable import SquurlShell

/// Boards drawn in a web view of no window (`BoardPainter`), on a page of the test's own that lays
/// out what the interface's would: that the picture is as large as asked to the pixel, that nothing
/// holds it up for ever, who comes first, and what the page can reach. Nothing here shows.
@MainActor @Suite(.serialized) struct BoardPainterTests {
    /// A page whose `lay` is `script`, with the board as `sheet`.
    private struct Page {
        let folder: URL

        init(_ script: String) throws {
            folder = FileManager.default.temporaryDirectory.appending(
                path: "squurl-painter-\(UUID().uuidString)", directoryHint: .isDirectory)
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try """
            <!doctype html><style>html { background: transparent } body { margin: 0 }</style>
            <body><script type="module" src="page.js"></script>
            """.write(
                to: folder.appending(path: "index.html"), atomically: true, encoding: .utf8)
            try """
            window.squurlPicture = Promise.resolve({ lay: async (json) => {
              const sheet = JSON.parse(json);
              \(script)
            } });
            """.write(to: folder.appending(path: "page.js"), atomically: true, encoding: .utf8)
        }

        @MainActor func painter(limit: Duration = BoardPainter.limit) -> BoardPainter {
            BoardPainter(interfaceRoot: folder, resolver: NoMediaResolver(), limit: limit)
        }

        var file: URL { folder.appending(path: "out.png") }
        func remove() { try? FileManager.default.removeItem(at: folder) }
    }

    /// Red from the first pixel to the last of a picture `width` by `height`, at `density`.
    private static func red(_ width: Int, _ height: Int, density: Double) -> String {
        """
        const page = (n) => Math.ceil(n / \(density) / 2 + 1) * 2;
        const at = { page: { w: page(\(width)), h: page(\(height)) }, density: \(density),
          ratio: devicePixelRatio, width: \(width), height: \(height), scale: sheet.scale };
        const box = document.createElement("div");
        box.style.cssText = `width:${\(width) / \(density)}px;height:${\(height) / \(density)}px;` +
          (sheet.background === "none" ? "" : "background:#ff0000");
        document.body.append(box);
        return JSON.stringify(at);
        """
    }

    private func sheet(_ background: API.BoardBackground = .light, scale: Double = 1) -> BoardSheet
    {
        BoardSheet(nodes: [], items: [], records: [], scale: scale, background: background)
    }

    private struct Pixels {
        var width = 0
        var height = 0
        var alpha = CGImageAlphaInfo.none
        var bytes: [UInt8] = []

        init(_ file: URL) throws {
            let source = try #require(CGImageSourceCreateWithURL(file as CFURL, nil))
            let image = try #require(CGImageSourceCreateImageAtIndex(source, 0, nil))
            (width, height, alpha) = (image.width, image.height, image.alphaInfo)
            bytes = [UInt8](repeating: 7, count: width * height * 4)
            let context = CGContext(
                data: &bytes, width: width, height: height, bitsPerComponent: 8,
                bytesPerRow: width * 4, space: try #require(CGColorSpace(name: CGColorSpace.sRGB)),
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
            context?.clear(CGRect(x: 0, y: 0, width: width, height: height))
            context?.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        }

        func at(_ x: Int, _ y: Int) -> [UInt8] {
            Array(bytes[((y * width + x) * 4)..<((y * width + x) * 4 + 4)])
        }
    }

    /// Whatever the screen counts as a pixel, and whether there is one.
    @Test(arguments: [(301, 203, 1.0), (900, 603, 3.0), (777, 401, 1.4771)])
    func thePictureIsAsLargeAsAskedToThePixel(_ width: Int, _ height: Int, _ density: Double)
        async throws
    {
        let page = try Page(Self.red(width, height, density: density))
        defer { page.remove() }
        let drawn = try await page.painter().draw(
            sheet(scale: density), to: page.file, person: true)
        #expect(drawn == DrawnBoard(width: width, height: height, scale: density))
        let picture = try Pixels(page.file)
        #expect(picture.width == width && picture.height == height)
        for (x, y) in [(0, 0), (width - 2, 0), (0, height - 2), (width - 2, height - 2)] {
            #expect(picture.at(x, y) == [255, 0, 0, 255], "\(x), \(y)")
        }
    }

    /// Many things are painted in bands. Nobody can tell: words, shadows and slopes that lie across
    /// them come out as they do in one.
    @Test(arguments: [1.0, 2.0, 3.0]) func aPictureInBandsIsTheSamePicture(_ density: Double)
        async throws
    {
        let page = try Page(
            """
            document.body.innerHTML = `<div style="width:700px;height:901px;position:relative;\
            overflow:hidden;background:linear-gradient(33deg,#fc8,#248)">` +
              Array.from({ length: 90 }, (_, i) => `<p style="position:absolute;margin:0;\
              left:${(i * 37) % 600}px;top:${i * 10.3}px;font:17px serif;color:#fff;border-radius:9px;\
              box-shadow:0 6px 20px rgba(0,0,0,.4)">Words ${i}, on a slope</p>`).join("") + `</div>`;
            const [w, h] = [700 * \(density), 901 * \(density)];
            const page = (n) => Math.ceil(n / \(density) / 2 + 1) * 2;
            return JSON.stringify({ page: { w: page(w), h: page(h) }, density: \(density),
              ratio: devicePixelRatio, width: w, height: h, scale: \(density) });
            """)
        defer { page.remove() }
        let node = try JSONDecoder().decode(
            API.BoardNode.self,
            from: Data(
                ##"{"id":"nod_01JD3R5V8Q2W6Y9Z0A1B2C3D4F","x":0,"y":0,"w":10,"h":10,"z":1,"color":{"color":"#112233"}}"##
                    .utf8))
        var pictures: [Pixels] = []
        for things in [1, 1200, 9000] {
            let sheet = BoardSheet(
                nodes: Array(repeating: node, count: things), items: [], records: [])
            _ = try await page.painter().draw(sheet, to: page.file, person: true)
            pictures.append(try Pixels(page.file))
        }
        #expect(pictures[0].height == Int(901 * density))
        for other in pictures.dropFirst() {
            let far = zip(pictures[0].bytes, other.bytes).map { abs(Int($0) - Int($1)) }
            let row = pictures[0].width * 4
            print(
                "BANDS", density, "max", far.max() ?? 0, "differ", far.count { $0 != 0 }, "of",
                far.count, "over 2:", far.count { $0 > 2 }, "rows",
                Set(far.enumerated().filter { $0.element > 2 }.map { $0.offset / row }).sorted()
                    .prefix(12))
            #expect((far.max() ?? 0) <= 2)
        }
    }

    @Test func onlyAPictureWithoutABackgroundCanBeSeenThrough() async throws {
        let page = try Page(Self.red(60, 40, density: 1))
        defer { page.remove() }
        let painter = page.painter()
        _ = try await painter.draw(sheet(.none), to: page.file, person: true)
        #expect(try Pixels(page.file).at(30, 20) == [0, 0, 0, 0])
        _ = try await painter.draw(sheet(.dark), to: page.file, person: true)
        #expect([.none, .noneSkipLast, .noneSkipFirst].contains(try Pixels(page.file).alpha))
    }

    @Test func aPageThatNeverAnswersIsGivenUp() async throws {
        let page = try Page("await new Promise(() => {});")
        defer { page.remove() }
        let painter = page.painter(limit: .milliseconds(300))
        await #expect(throws: BoardArtistError.tookTooLong) {
            try await painter.draw(sheet(), to: page.file, person: true)
        }
        // Not even one that never lets go of its thread, and the next board has its turn.
        let busy = try Page("while (true) {}")
        defer { busy.remove() }
        await #expect(throws: BoardArtistError.tookTooLong) {
            try await busy.painter(limit: .milliseconds(300)).draw(
                sheet(), to: busy.file, person: true)
        }
        await #expect(throws: BoardArtistError.tookTooLong) {
            try await painter.draw(sheet(), to: page.file, person: false)
        }
        #expect(!FileManager.default.fileExists(atPath: page.file.path))
    }

    /// Compressing a large picture takes seconds. The app goes on meanwhile, whoever gave the picture
    /// up hears so at once, and the next board waits until the machine has done with it.
    @Test func aPictureIsWrittenBesideTheAppAndLeavesNothingWhenGivenUp() async throws {
        let page = try Page(Self.red(60, 40, density: 1))
        defer { page.remove() }
        let painter = page.painter(limit: .seconds(2))
        let go = Mutex(false)
        let onMain = Mutex<[Bool]>([])
        painter.write = { image, file in
            onMain.withLock { $0.append(Thread.isMainThread) }
            while !go.withLock({ $0 }) { Thread.sleep(forTimeInterval: 0.005) }
            return Easel.write(image, to: file)
        }
        await #expect(throws: BoardArtistError.tookTooLong) {
            try await painter.draw(sheet(), to: page.file, person: false)
        }
        let second = page.folder.appending(path: "second.png")
        let next = Task { try await painter.draw(sheet(), to: second, person: false) }
        try await Task.sleep(for: .milliseconds(100))
        #expect(onMain.withLock { $0 } == [false])
        go.withLock { $0 = true }
        #expect(try await next.value.width == 60)
        #expect(onMain.withLock { $0 } == [false, false])
        #expect(FileManager.default.fileExists(atPath: second.path))
        #expect(!FileManager.default.fileExists(atPath: page.file.path))
    }

    @Test func aPageThatFailsSaysWhy() async throws {
        let page = try Page(#"throw new Error("no such font");"#)
        defer { page.remove() }
        await #expect(throws: BoardArtistError.failed("Error: no such font")) {
            try await page.painter().draw(sheet(), to: page.file, person: true)
        }
        let nowhere = BoardPainter(
            interfaceRoot: page.folder.appending(path: "gone"), resolver: NoMediaResolver())
        await #expect(throws: BoardArtistError.self) {
            try await nowhere.draw(sheet(), to: page.file, person: true)
        }
    }

    @Test func aPersonComesFirstAndAFewProgramsWait() async throws {
        let page = try Page(Self.red(20, 20, density: 1))
        defer { page.remove() }
        let painter = page.painter()
        var order: [String] = []
        func ask(_ name: String, person: Bool) -> Task<Void, Never> {
            let file = page.folder.appending(path: "\(name).png")
            return Task { @MainActor in
                do {
                    _ = try await painter.draw(sheet(), to: file, person: person)
                    order.append(name)
                } catch { order.append("\(name): \(error)") }
            }
        }
        // Each is in line before the next comes: they start in turn on the main actor.
        var all: [Task<Void, Never>] = []
        for name in ["first", "second", "third", "fourth"] {
            all.append(ask(name, person: false))
            await Task.yield()
        }
        all.append(ask("person", person: true))
        for task in all { await task.value }
        #expect(order == ["fourth: busy", "first", "person", "second", "third"])
    }

    @Test func whoGivesUpLeavesTheLine() async throws {
        let page = try Page(Self.red(20, 20, density: 1))
        defer { page.remove() }
        let painter = page.painter()
        let first = Task { try await painter.draw(sheet(), to: page.file, person: false) }
        await Task.yield()
        let second = Task { try await painter.draw(sheet(), to: page.file, person: false) }
        await Task.yield()
        second.cancel()
        await #expect(throws: CancellationError.self) { try await second.value }
        #expect(try await first.value.width == 20)
        #expect(try await painter.draw(sheet(), to: page.file, person: false).width == 20)
    }

    /// What is on a board is other people's: its page has no way to the library, to the Mac or out.
    @Test func thePageReachesNothingButItsFiles() async throws {
        let page = try Page(
            """
            if (window.squurlBridge || window.webkit?.messageHandlers?.squurl)
              throw new Error("the page has the bridge");
            // The reserved name is on no network, so what stops it must say so itself.
            const stopped = new Promise((done) =>
              addEventListener("securitypolicyviolation", (e) => done(e.effectiveDirective)));
            fetch("https://squurl.invalid/").catch(() => {});
            if ((await stopped) !== "connect-src") throw new Error("the page has the network");
            location.href = "https://squurl.invalid/";
            await new Promise((done) => setTimeout(done, 50));
            """ + Self.red(20, 20, density: 1))
        defer { page.remove() }
        #expect(try await page.painter().draw(sheet(), to: page.file, person: true).width == 20)
    }
}
