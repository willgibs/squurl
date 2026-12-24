import CoreGraphics
import Darwin
import Foundation
import SquurlIngest

/// A saved PDF, from the page: its pages are counted by the core and drawn for the address the
/// interface asks by, and the web view decodes them.
extension ShellSmoke {
    /// Two pages, the second on its side and red, as base64 for `items.add`.
    static func pdfOfTwoPages() -> String {
        let data = NSMutableData()
        var box = CGRect(x: 0, y: 0, width: 300, height: 400)
        guard let consumer = CGDataConsumer(data: data),
            let context = CGContext(consumer: consumer, mediaBox: &box, nil)
        else { return "" }
        for size in [box.size, CGSize(width: 400, height: 200)] {
            var page = CGRect(origin: .zero, size: size)
            let media = Data(bytes: &page, count: MemoryLayout<CGRect>.size)
            context.beginPDFPage([kCGPDFContextMediaBox: media] as CFDictionary)
            context.setFillColor(CGColor(red: 1, green: 0, blue: 0, alpha: 1))
            if size != box.size { context.fill(page) }
            context.endPDFPage()
        }
        context.closePDF()
        return (data as Data).base64EncodedString()
    }

    /// The pages just drawn were drawn by the helper: `squurl` of this very app, started by it and
    /// behind its wall. That the app has no way to do it itself is for smoke.sh to say.
    static func checkWhoReadPDFs(
        _ pages: PageArtist?, _ check: (String, Bool, String) -> Void
    ) async {
        guard let helper = await pages?.helper else {
            check("PDFs are read by the helper", false, "there is none")
            return
        }
        var path = [CChar](repeating: 0, count: 4 * Int(MAXPATHLEN))
        proc_pidpath(helper.pid, &path, UInt32(path.count))
        let program = String(decoding: path.prefix { $0 != 0 }.map(UInt8.init), as: UTF8.self)
        let own = Bundle.main.bundleURL.appending(path: "Contents/Helpers/squurl").path
        var facts = proc_bsdinfo()
        proc_pidinfo(
            helper.pid, PROC_PIDTBSDINFO, 0, &facts, Int32(MemoryLayout<proc_bsdinfo>.size))
        check(
            "PDFs are read by the helper, in a process of its own",
            realpath(program) == realpath(own) && facts.pbi_ppid == UInt32(getpid()),
            "\((program as NSString).lastPathComponent), parent \(facts.pbi_ppid) of \(getpid())")
        check("the helper that reads PDFs is behind its wall", helper.walled, "\(helper.walled)")
    }

    private static func realpath(_ path: String) -> String? {
        guard let real = Darwin.realpath(path, nil) else { return nil }
        defer { free(real) }
        return String(cString: real)
    }

    /// Answers `pdf`: "drawn", or what was wrong.
    static let pdfCheck = #"""
        const say = async () => {
          const id = window.__squurlSmokeIds?.pdf;
          if (!id) return "not added";
          const bridge = window.squurlBridge;
          const pages = JSON.parse(await bridge.request("core.request",
            JSON.stringify({ v: 1, id: "smoke-pdf", command: "items.pages", params: { id } }))).result;
          if (pages?.state !== "ready" || pages.count !== 2) return JSON.stringify(pages);
          const at = (variant) => `squurl-media://media/${encodeURIComponent(id)}/${variant}`;
          const whole = await fetch(at("page.2.w600"));
          const type = whole.headers.get("Content-Type");
          const policy = whole.headers.get("Content-Security-Policy") ?? "";
          if (whole.status !== 200 || type !== "image/jpeg" || !policy.startsWith("sandbox")) {
            return `${whole.status} ${type} ${policy}`;
          }
          for (const [variant, width, height] of [["page.2.w600", 600, 300], ["page.2.z4000.100.100.500.200", 500, 200]]) {
            const img = new Image();
            img.crossOrigin = "anonymous";
            img.src = at(variant);
            await img.decode();
            const canvas = document.createElement("canvas");
            canvas.width = canvas.height = 1;
            const pen = canvas.getContext("2d");
            pen.drawImage(img, -20, -20);
            const [r, g, b] = pen.getImageData(0, 0, 1, 1).data;
            if (img.naturalWidth !== width || img.naturalHeight !== height || r < 200 || g > 60 || b > 60) {
              return `${variant}: ${img.naturalWidth} by ${img.naturalHeight}, ${r} ${g} ${b}`;
            }
          }
          const none = await fetch(at("page.3.w600"));
          return none.status === 404 ? "drawn" : `page 3: ${none.status}`;
        };
        return JSON.stringify({ pdf: await say().catch(String) });
        """#
}
