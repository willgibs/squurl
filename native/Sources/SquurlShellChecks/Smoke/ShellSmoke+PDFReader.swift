import CoreGraphics
import CoreText
import Foundation
import SquurlShell
import WebKit

/// A PDF read in the focused view against the real core: opened, turned page by page, looked at
/// closely and closed. Each page is a gray of its own, so a page drawn in another's place shows.
extension ShellSmoke {
    private static let readerPages = 12
    private static let readerMilliseconds = 30_000
    /// A page has to stand there within this, its picture drawn. Told apart from what is measured:
    /// the median is in the line, and a busy Mac does not fail for it.
    private static let turnMilliseconds = 1_000

    /// Page n is n times 20 gray, 300 by 400 points, and full of type: 2,500 characters.
    private static func pdfToRead() -> String {
        let data = NSMutableData()
        var box = CGRect(x: 0, y: 0, width: 300, height: 400)
        guard let consumer = CGDataConsumer(data: data),
            let context = CGContext(consumer: consumer, mediaBox: &box, nil)
        else { return "" }
        for page in 1...readerPages {
            context.beginPDFPage(nil)
            let level = CGFloat(page * 20) / 255
            context.setFillColor(CGColor(srgbRed: level, green: level, blue: level, alpha: 1))
            context.fill(box)
            for line in 0..<40 {
                let words =
                    "Page \(page), line \(line): set small, with a clear space on every side."
                let type = CTLineCreateWithAttributedString(
                    NSAttributedString(
                        string: words,
                        attributes: [
                            .init(kCTFontAttributeName as String):
                                CTFontCreateWithName("Helvetica" as CFString, 7, nil)
                        ]))
                context.textPosition = CGPoint(x: 40, y: 350 - line * 8)
                CTLineDraw(type, context)
            }
            context.endPDFPage()
        }
        context.closePDF()
        return (data as Data).base64EncodedString()
    }

    static func checkPDFReader(_ host: ShellHost, _ check: (String, Bool, String) -> Void)
        async throws
    {
        let read = try await evaluate(
            in: host, readerChecks, ["ceiling": readerMilliseconds, "book": pdfToRead()])
        func text(_ key: String) -> String { read[key].map { "\($0)" } ?? "?" }
        let late = (read["timedOut"] as? [String] ?? []).joined(separator: ", ")
        let note = late.isEmpty ? "" : "; timed out: \(late)"
        check(
            "a PDF's pages turn by key, each its own, and the last is the end",
            read["wrong"] as? String == "none" && read["end"] as? String == "Page 12 of 12"
                && (read["slowest"] as? Double ?? .infinity) < Double(turnMilliseconds),
            "wrong: \(text("wrong")), end: \(text("end")); a page in \(text("median")) ms, "
                + "slowest \(text("slowest")) ms, one never drawn before \(text("cold")) ms" + note)
        check(
            "a PDF's page looked at closely is drawn at the screen's own pixels",
            read["close"] as? String == "sharp", text("close") + note)
        check(
            "a color is picked from a page of a PDF", read["picked"] as? String == "#282828",
            text("picked") + note)
        check(
            "a PDF closes from a later page, and its card stands on more pages",
            read["closed"] as? Bool == true && read["edges"] as? Bool == true,
            "closed \(text("closed")), edges \(text("edges"))" + note)
    }

    private static let readerChecks = #"""
        const out = { timedOut: [], wrong: "none" };
        const last = Date.now() + ceiling;
        const until = async (done, name) => {
          while (!done() && Date.now() < last) await new Promise((r) => setTimeout(r, 4));
          if (!done()) out.timedOut.push(name);
          return !!done();
        };
        const bridge = window.squurlBridge;
        const emit = (event, payload) =>
          bridge._deliver(JSON.stringify([[event, JSON.stringify(payload ?? null)]]));
        const rpc = async (command, params) => {
          const r = JSON.parse(await bridge.request("core.request",
            JSON.stringify({ v: 1, id: `smoke-read-${command}`, command, params })));
          if (r.status !== "ok") throw new Error(`${command}: ${JSON.stringify(r.error)}`);
          return r.result;
        };
        const key = (key, more) => (document.activeElement ?? document.body).dispatchEvent(
          new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more }));
        const sign = () => document.querySelector(".sq-focus-pages > span")?.textContent.trim();
        const shown = (n) => document.querySelector(`.sq-pdf-page[data-shown][data-page="${n}"]`);
        // The page's own picture. Without `:scope` the card's picture under page 1 fits as well: the
        // page is itself the first div where it lies. A PDF just added has none of that yet.
        const drawn = (n) => shown(n)?.querySelector(":scope > div:first-of-type > img");
        const gray = async (img) => {
          const again = await fetch(img.src);
          const data = await again.blob();
          if (again.status !== 200 || !data.size)
            throw new Error(`${img.src} was drawn, and asked again it is ${again.status} with ${data.size} bytes`);
          const bitmap = await createImageBitmap(data);
          const canvas = document.createElement("canvas");
          canvas.width = canvas.height = 1;
          const pen = canvas.getContext("2d");
          pen.drawImage(bitmap, -20, -20);
          return pen.getImageData(0, 0, 1, 1).data[0];
        };
        const look = async (n) => {
          const img = drawn(n);
          const is = img ? await gray(img) : -1;
          if (Math.abs(is - n * 20) > 4) out.wrong = `page ${n} is ${is}, not ${n * 20}`;
        };
        const turn = async (press, n) => {
          const from = performance.now();
          press();
          await until(() => drawn(n), `page ${n}`);
          return Math.round(performance.now() - from);
        };

        const { outcomes } = await rpc("items.add", { inputs: [{ kind: "data",
          mime: "application/pdf", base64: book, fileName: "Reader.pdf", title: "Reader" }] });
        const id = outcomes[0].id;
        const rows = () => window.__squurlShell?.grid?.controller?.rows;
        await until(() => (rows()?.indexOf(id) ?? -1) >= 0, "the PDF in the grid");
        emit("shell.showItem", { id });
        const card = () => document.querySelector('.sq-grid [aria-selected="true"][aria-label*="Reader"]');
        await until(card, "the PDF selected");
        await until(() => card()?.querySelector(".sq-grid-pages"), "its card on more pages");
        out.edges = !!card()?.querySelector(".sq-grid-pages");
        emit("shell.menuCommand", { command: "item.openFocused" });
        await until(() => document.querySelector(".sq-pdf[data-up]") && drawn(1), "the PDF open");
        await look(1);
        // The last page has never been drawn, and nothing is ready ahead of it.
        out.cold = await turn(() => key("End"), 12);
        await look(12);
        await turn(() => key("Home"), 1);

        const times = [];
        for (let n = 2; n <= 12; n++) {
          // Its neighbor is ready ahead, as for a person who reads.
          await until(() => document.querySelector(`.sq-pdf-page[data-page="${n}"] > div:first-of-type > img`),
            `page ${n} ahead`);
          times.push(await turn(() => key("ArrowDown"), n));
          await look(n);
        }
        key("ArrowDown");
        key("PageDown");
        await new Promise((r) => setTimeout(r, 60));
        out.end = sign();
        out.slowest = Math.max(...times, out.cold);
        out.median = [...times].sort((a, b) => a - b)[5];
        await turn(() => key("Home"), 1);
        await turn(() => key("ArrowDown"), 2);

        // Option over the page, left of its words: the lens says the page's own gray, 40. Pointed at
        // anew each time, as the page may still glide to its place.
        await until(() => {
          const corner = drawn(2)?.getBoundingClientRect() ?? new DOMRect();
          const [clientX, clientY] =
            [corner.x + corner.width * 0.05 + (Date.now() % 2), corner.y + corner.height * 0.3];
          (document.elementFromPoint(clientX, clientY) ?? document.body).dispatchEvent(
            new PointerEvent("pointermove", { bubbles: true, clientX, clientY, altKey: true }));
          out.picked = document.querySelector(".sq-pick:not([hidden]) .sq-pick-value")?.textContent;
          return out.picked;
        }, "the lens over page 2");
        window.dispatchEvent(new KeyboardEvent("keyup", { key: "Alt", bubbles: true }));
        await until(() => !document.querySelector(".sq-pick"), "the lens gone with its key");

        for (const k of ["1", "=", "=", "="]) key(k, { metaKey: true });
        const part = () => shown(2)?.querySelector(":scope > div:nth-of-type(2) > img");
        const ratio = () => part() && part().naturalWidth
          / devicePixelRatio / part().getBoundingClientRect().width;
        await until(() => Math.abs((ratio() ?? 0) - 1) < 0.01, "the part looked at closely");
        const at = part() ? await gray(part()) : -1;
        out.close = Math.abs((ratio() ?? 0) - 1) < 0.01 && Math.abs(at - 40) <= 4
          ? "sharp" : `${ratio()} pixels to one, gray ${at}`;

        key("Escape");
        await until(() => document.querySelector('.sq-focus-seg[aria-pressed="true"]')?.textContent === "Fit",
          "back at Fit");
        key("Escape");
        out.closed = await until(() => !document.querySelector(".sq-pdf"), "the PDF closed");
        emit("shell.menuCommand", { command: "selection.none" });
        await rpc("items.trash", { ids: [id] });
        return JSON.stringify(out);
        """#
}
