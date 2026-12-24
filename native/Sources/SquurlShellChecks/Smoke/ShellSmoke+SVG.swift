import Foundation
import SquurlShell

/// An SVG that would keep WebKit busy for hours costs its own picture and nothing else: not the
/// window, not the pictures saved after it.
extension ShellSmoke {
    /// Its helper has four seconds, then ten, and on a busy Mac ten more, twice.
    private static let harmfulMilliseconds = 120_000

    static func checkHarmfulSVG(_ host: ShellHost, _ check: (String, Bool, String) -> Void)
        async throws
    {
        let said = try await evaluate(
            in: host, harmfulChecks, ["ceiling": harmfulMilliseconds])
        func text(_ key: String) -> String { said[key].map { "\($0)" } ?? "?" }
        check(
            "an SVG that keeps its helper busy stands as a file, and opens as one",
            said["harmful"] as? String == "SVG", "its card says \(text("harmful"))")
        check(
            "a picture and an SVG saved after it get theirs",
            said["png"] as? Bool == true && said["logo"] as? Bool == true,
            "a PNG after \(text("pngAfter")) ms, an SVG after \(text("logoAfter")) ms")
        check(
            "the window answers meanwhile", (said["longest"] as? Double ?? .infinity) < 1000,
            "the longest wait for a request and a picture was \(text("longest")) ms")
    }

    private static let harmfulChecks = #"""
        const out = {};
        const bridge = window.squurlBridge;
        let n = 0;
        const rpc = async (command, params) => (JSON.parse(await bridge.request(
          "core.request", JSON.stringify({ v: 1, id: `smoke-svg-${++n}`, command, params })))).result;
        const svg = (body) => btoa(`<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200">${body}</svg>`);
        const busy = svg(`<filter id="f">${'<feMorphology radius="90"/>'.repeat(60)}</filter><rect width="200" height="200" filter="url(#f)"/>`);
        const canvas = document.createElement("canvas");
        [canvas.width, canvas.height] = [90, 60];
        const pen = canvas.getContext("2d");
        pen.fillStyle = "#2a7";
        pen.fillRect(0, 0, 90, 60);
        const add = async (mime, base64, fileName) =>
          (await rpc("items.add", { inputs: [{ kind: "data", mime, base64, fileName }] })).outcomes[0].id;
        const start = performance.now();
        const harmful = await add("image/svg+xml", busy, "Busy.svg");
        const logo = await add("image/svg+xml", svg('<circle cx="100" cy="100" r="80" fill="#a27"/>'), "Logo.svg");
        const png = await add("image/png", canvas.toDataURL("image/png").split(",")[1], "After.png");
        const thumb = async (id) => {
          const img = new Image();
          img.src = `squurl-media://media/${id}/thumb256?${n}`;
          try { await img.decode(); return true; } catch { return false; }
        };
        out.longest = 0;
        const seen = {};
        let gone = false;
        while (performance.now() - start < ceiling && !(gone && seen.logo && seen.png)) {
          const from = performance.now();
          const { items } = await rpc("items.get", { ids: [harmful, logo, png] });
          for (const [name, id] of [["logo", logo], ["png", png]])
            if (!seen[name] && (await thumb(id))) seen[name] = Math.round(performance.now() - start);
          out.longest = Math.max(out.longest, Math.round(performance.now() - from));
          gone = items.find((i) => i.id === harmful)?.analysis !== "pending";
          await new Promise((r) => setTimeout(r, 100));
        }
        Object.assign(out, { logo: !!seen.logo, png: !!seen.png, logoAfter: seen.logo, pngAfter: seen.png });
        const ctl = window.__squurlShell?.grid?.controller;
        const at = ctl?.rows.indexOf(harmful) ?? -1;
        const card = document.querySelector(`.sq-grid [data-idx='${at}'] .sq-grid-words`);
        // A file's card leads with its type, then its name.
        out.harmful = /^SVG(?=Busy)/.exec(card?.textContent ?? "")?.[0] ?? (card ? card.textContent : "nothing");
        return JSON.stringify(out);
        """#
}
