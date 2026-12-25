import AppKit
import SquurlModels
import SquurlShell
import WebKit

/// Files given to the window by a person, each kind the way a drop gives it: by its path, from a
/// pasteboard of its own with a unique name, with the page's own events. A PDF added as data said
/// nothing of a window that refused every one. No pointer moves, no panel opens, and the person's
/// clipboard is not read.
extension ShellSmoke {
    static func checkGivenFiles(
        _ host: ShellHost, _ library: LibraryHost, _ check: (String, Bool, String) -> Void
    ) async throws {
        let folder = FileManager.default.temporaryDirectory.appending(
            path: "squurl-smoke-given-\(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let pasteboard = NSPasteboard(name: .init("com.squurl.smoke.given.\(UUID().uuidString)"))
        defer {
            try? FileManager.default.removeItem(at: folder)
            pasteboard.releaseGlobally()
        }
        func put(_ name: String, _ bytes: Data?) throws -> URL {
            let file = folder.appending(path: name)
            try (bytes ?? Data()).write(to: file)
            return file
        }
        func give(_ files: [URL], _ script: String, _ more: [String: Any]) async throws -> [String:
            Any]
        {
            pasteboard.clearContents()
            pasteboard.writeObjects(files.map { $0 as NSURL })
            (host.webView as? ShellWebView)?.dropped?(pasteboard)
            var given = more
            given["ceiling"] = boardMilliseconds
            given["names"] = files.map(\.lastPathComponent)
            return try await evaluate(in: host, boardTools + dropTools + script, given)
        }
        func text(_ out: [String: Any]) -> String {
            let late = out["timedOut"] as? [String] ?? []
            return out.filter { $0.key != "timedOut" && $0.key != "id" }
                .map { "\($0.key) \($0.value)" }.sorted().joined(separator: ", ")
                + (late.isEmpty ? "" : "; timed out: \(late.joined(separator: ", "))")
        }

        // Its shape is known only once it has been read, which is after it is saved.
        let catalog = try put("Catalog.pdf", onePage(width: 300, height: 420))
        let made = try await evaluate(in: host, boardForDrop, ["ceiling": boardMilliseconds])
        let id = made["board"] as? String ?? ""
        let onBoard = try await give([catalog], dropOnBoard, ["board": id, "own": "0.71"])
        check(
            "a PDF dropped on an open board by its path stands there in its page's shape, drawn",
            onBoard["shape"] as? String == "0.71" && onBoard["drawn"] as? Bool == true
                && onBoard["presented"] as? Bool == true, text(onBoard))
        if let board = BoardID(id) {
            let picture = try await sample(library, API.BoardsPictureParams(id: board))
            let middle = picture.at(picture.width / 2, picture.height / 2)
            check(
                "the board's exported picture shows the PDF's page", near(middle, pageColor),
                "\(picture.width) by \(picture.height), its middle \(middle)")
        }
        _ = try await evaluate(
            in: host, boardAfterDrop, ["ceiling": boardMilliseconds, "board": id])

        let files = [
            try put("Price list.pdf", onePage(width: 310, height: 420)),
            try put("Scan.tiff", paint(width: 400, height: 300)?.tiffRepresentation),
            try put(
                "Photo.png",
                paint(width: 320, height: 200)?.representation(using: .png, properties: [:])),
            try put("Fonts.zip", Data([0x50, 0x4B, 3, 4]) + Data(count: 60)),
        ]
        let dropped = try await give(files, dropOnLibrary, [:])
        check(
            "a PDF and a TIFF dropped by their paths beside a picture are added and drawn, and a ZIP"
                + " is refused in words",
            dropped["title"] as? String == "Added 3 items."
                && dropped["said"] as? String
                    == "Could not add Fonts.zip: only pictures, videos and PDFs can be added."
                && dropped["drawn"] as? String == "Photo.png, Price list.pdf, Scan.tiff",
            text(dropped))
    }

    private static let pageColor: [UInt8] = [0xC6, 0x2D, 0x2D]

    private static func fill(_ context: CGContext, _ box: CGRect) {
        let part = pageColor.map { CGFloat($0) / 255 }
        context.setFillColor(CGColor(srgbRed: part[0], green: part[1], blue: part[2], alpha: 1))
        context.fill(box)
    }

    private static func onePage(width: CGFloat, height: CGFloat) -> Data {
        let data = NSMutableData()
        var box = CGRect(x: 0, y: 0, width: width, height: height)
        guard let consumer = CGDataConsumer(data: data),
            let context = CGContext(consumer: consumer, mediaBox: &box, nil)
        else { return Data() }
        context.beginPDFPage(nil)
        fill(context, box)
        context.endPDFPage()
        context.closePDF()
        return data as Data
    }

    private static func paint(width: Int, height: Int) -> NSBitmapImageRep? {
        let picture = NSBitmapImageRep(
            bitmapDataPlanes: nil, pixelsWide: width, pixelsHigh: height, bitsPerSample: 8,
            samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
            bytesPerRow: 0, bitsPerPixel: 0)
        if let picture, let context = NSGraphicsContext(bitmapImageRep: picture) {
            fill(context.cgContext, CGRect(x: 0, y: 0, width: width, height: height))
        }
        return picture
    }

    private static let dropTools = #"""
        const drop = (el, at) => {
          const data = new DataTransfer();
          for (const name of names) data.items.add(new File(["x"], name));
          for (const type of ["dragenter", "dragover", "drop"]) el?.dispatchEvent(
            new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true, ...at }));
        };

        """#

    private static let dropOnBoard = #"""
        const nodes = async () => (await rpc("boards.get", { id: board })).nodes;
        const open = () => document.querySelector(".sq-board-page:not([data-leaving]) .sq-board");
        drop(open(), { clientX: 400, clientY: 400 });
        await until(async () => (await nodes()).length > 0, "the PDF on the board");
        // On a busy Mac it is put down before its size is known, and gets its own shape when that comes.
        const shape = async () => {
          const [node] = await nodes();
          out.shape = node ? (node.w / node.h).toFixed(2) : "none";
          return out.shape === own;
        };
        await until(shape, "the shape of its page");
        const shown = () => [...(open()?.querySelectorAll("img") ?? [])].some(drawn);
        out.drawn = await until(shown, "its page on the board");
        menu("board.present");
        const presenting = () => document.querySelector("[data-presenting]");
        await until(presenting, "Present");
        out.presented = !!presenting() && await until(shown, "its page in Present");
        (document.activeElement ?? document.body).dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        await until(() => !presenting(), "the end of Present");
        return JSON.stringify(out);
        """#

    private static let dropOnLibrary = #"""
        drop(document.querySelector(".sq-shell-grid"), { clientX: 400, clientY: 400 });
        const toast = () => [...document.querySelectorAll(".sq-toast")]
          .find((el) => /Fonts\.zip/.test(el.textContent));
        await until(toast, "what the window says");
        const lines = [...(toast()?.querySelectorAll("[class*='sq-toast-title'], [class*='sq-toast-description']") ?? [])];
        [out.title, out.said] = lines.map((el) => el.textContent.trim());
        const newest = async () => {
          const { rows } = await rpc("items.query", { sort: "newest", limit: 3 });
          return (await rpc("items.get", { ids: rows.map((r) => r[0]) })).items;
        };
        const items = (await newest()).filter((item) => names.includes(item.fileName));
        const card = (item) => document.querySelector(`.sq-grid img[src*="${item.id}"]`);
        await until(() => items.every((item) => drawn(card(item))), "the three on their cards");
        out.drawn = items.filter((item) => drawn(card(item))).map((item) => item.fileName).sort().join(", ");
        const ids = items.map((item) => item.id);
        if (ids.length > 0) {
          await rpc("items.trash", { ids });
          await rpc("items.deleteForever", { ids });
        }
        return JSON.stringify(out);
        """#
}
