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
@MainActor @Suite(.serialized, .timeLimit(.minutes(5))) struct BoardPainterTests {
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

    /// A window that is never shown, on a screen with this many pixels to a point.
    private final class Screen: NSWindow {
        private let ratio: CGFloat

        init(ratio: CGFloat) {
            self.ratio = ratio
            super.init(contentRect: .zero, styleMask: .borderless, backing: .buffered, defer: true)
            isReleasedWhenClosed = false
        }
        override var backingScaleFactor: CGFloat { ratio }
    }

    /// The scale is the one that was asked for, down to the far corner, on every kind of screen. A red
    /// box ends a little before the picture does, and how red the pixel at its edge is says where in
    /// that pixel it ends.
    @Test(
        arguments: [
            (777, 401, 1.4771), (301, 203, 1.0), (900, 603, 3.0), (2399, 1203, 1.0003),
            (1203, 2399, 1.9991), (1000, 700, 2.5), (640, 2000, 1.3333),
        ], [1.0, 2.0])
    func everythingStandsWhereTheScalePutsIt(
        _ picture: (width: Int, height: Int, density: Double), _ ratio: Double
    ) async throws {
        let (width, height, density) = picture
        let edge = (x: Int(Double(width) / density) - 3, y: Int(Double(height) / density) - 3)
        let page = try Page(
            """
            if (devicePixelRatio !== \(ratio)) throw new Error(`a ratio of ${devicePixelRatio}`);
            const page = (n) => Math.ceil(n / \(density) / 2 + 1) * 2;
            const at = { page: { w: page(\(width)), h: page(\(height)) }, density: \(density),
              ratio: devicePixelRatio, width: \(width), height: \(height), scale: sheet.scale };
            const ground = document.createElement("div");
            ground.style.cssText = `width:${at.page.w}px;height:${at.page.h}px;background:#0000ff`;
            const box = document.createElement("div");
            box.style.cssText = "width:\(edge.x)px;height:\(edge.y)px;background:#ff0000";
            ground.append(box);
            document.body.append(ground);
            return JSON.stringify(at);
            """)
        defer { page.remove() }
        let screen = Screen(ratio: ratio)
        let painter = page.painter()
        painter.prepare = { screen.contentView?.addSubview($0) }
        _ = try await painter.draw(sheet(scale: density), to: page.file, person: true)
        let pixels = try Pixels(page.file)
        #expect(pixels.width == width && pixels.height == height)
        #expect(pixels.at(width - 1, height - 1) == [0, 0, 255, 255])
        /// Where the red ends along a line of pixels.
        func end(_ count: Int, _ red: (Int) -> UInt8) -> Double {
            (0..<count).reduce(0) { $0 + Double(red($1)) / 255 }
        }
        let x = end(width) { pixels.at($0, 5)[0] }
        let y = end(height) { pixels.at(5, $0)[0] }
        #expect(abs(x - Double(edge.x) * density) < 0.02, "\(x), not \(Double(edge.x) * density)")
        #expect(abs(y - Double(edge.y) * density) < 0.02, "\(y), not \(Double(edge.y) * density)")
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
        let stuck = busy.painter(limit: .milliseconds(300))
        await #expect(throws: BoardArtistError.tookTooLong) {
            try await stuck.draw(sheet(), to: busy.file, person: true)
        }
        // Left alone it keeps a processor at work for as long as the tests run.
        for easel in stuck.leaving { try BoardGivenUpTests.end(easel) }
        await #expect(throws: BoardArtistError.tookTooLong) {
            try await painter.draw(sheet(), to: page.file, person: false)
        }
        #expect(!FileManager.default.fileExists(atPath: page.file.path))
    }

    /// Compressing a large picture takes seconds. The app goes on meanwhile, whoever gave the picture
    /// up hears so at once, the next board is drawn, and the file goes when the machine has done with
    /// it.
    @Test func aPictureIsWrittenBesideTheAppAndLeavesNothingWhenGivenUp() async throws {
        let page = try Page(Self.red(60, 40, density: 1))
        defer { page.remove() }
        let painter = page.painter(limit: .seconds(600))
        let go = Mutex(false)
        let onMain = Mutex<[Bool]>([])
        let first = page.file
        painter.write = { image, file in
            onMain.withLock { $0.append(Thread.isMainThread) }
            while file == first, !go.withLock({ $0 }) { Thread.sleep(forTimeInterval: 0.005) }
            return Easel.write(image, to: file)
        }
        // Given up once it is being written, however long the page took until then on a busy Mac.
        let given = Task {
            while onMain.withLock({ $0.isEmpty }) { try await Task.sleep(for: .milliseconds(5)) }
            painter.easel?.fail(.tookTooLong)
        }
        await #expect(throws: BoardArtistError.tookTooLong) {
            try await painter.draw(sheet(), to: first, person: false)
        }
        given.cancel()
        let second = page.folder.appending(path: "second.png")
        #expect(try await painter.draw(sheet(), to: second, person: true).width == 60)
        #expect(painter.leaving.count == 1)
        #expect(onMain.withLock { $0 } == [false, false])
        go.withLock { $0 = true }
        while !painter.leaving.isEmpty { try await Task.sleep(for: .milliseconds(5)) }
        #expect(FileManager.default.fileExists(atPath: second.path))
        #expect(!FileManager.default.fileExists(atPath: first.path))
    }

    /// The page has the files of its board and of nothing else in the library: another item is no
    /// different to it from one that has no file.
    @Test func thePageReachesOnlyWhatIsOnItsBoard() async throws {
        let ids = ["1", "2", "3"].map { "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4\($0)" }
        let page = try Page(
            """
            const loads = (id) => new Promise((done) => {
              const img = new Image();
              img.onload = () => done("loads");
              img.onerror = () => done("fails");
              img.src = `squurl-media://media/${id}/original`;
            });
            const seen = [];
            for (const id of \(ids)) seen.push(await loads(id));
            throw new Error(seen.join(" "));
            """)
        defer { page.remove() }
        let picture = page.folder.appending(path: "picture.png")
        let red = try Page(Self.red(20, 20, density: 1))
        defer { red.remove() }
        _ = try await red.painter().draw(sheet(), to: picture, person: true)
        // The second is in the library and not on the board; the third has no file at all.
        let library = MapResolver([
            "\(ids[0])/original": picture, "\(ids[1])/original": picture,
        ])
        let nodes = try JSONDecoder().decode(
            [API.BoardNode].self,
            from: Data(
                """
                [{"id":"nod_01JD3R5V8Q2W6Y9Z0A1B2C3D4F","x":0,"y":0,"w":10,"h":10,"z":1,
                  "item":{"itemId":"\(ids[0])"}},
                 {"id":"nod_01JD3R5V8Q2W6Y9Z0A1B2C3D4G","x":0,"y":0,"w":10,"h":10,"z":2,
                  "item":{"itemId":"\(ids[2])"}}]
                """.utf8))
        let painter = BoardPainter(interfaceRoot: page.folder, resolver: library)
        await #expect(throws: BoardArtistError.failed("Error: loads fails fails")) {
            try await painter.draw(
                BoardSheet(nodes: nodes, items: [], records: []), to: page.file, person: true)
        }
        // The library was never asked for the one that is not on the board.
        #expect(library.count == 2)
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
