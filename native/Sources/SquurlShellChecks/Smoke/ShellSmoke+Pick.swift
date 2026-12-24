import SquurlShell
import WebKit

/// A color picked from an open picture and from a playing video, with the real core and the real web
/// view: their pixels come from an address of their own, which a page may read only as it asks for
/// them. The page is given the pointer's events and the key's, the Mac's own are never touched, and
/// nothing is copied. A page of a PDF has its own (`checkPDFReader`).
extension ShellSmoke {
    /// For each of the two.
    private static let pickMilliseconds = 15_000

    static func checkPickedColors(_ host: ShellHost, _ check: (String, Bool, String) -> Void)
        async throws
    {
        let picked = try await evaluate(in: host, pickChecks, ["ceiling": pickMilliseconds])
        func text(_ key: String) -> String { picked[key].map { "\($0)" } ?? "?" }
        let late = (picked["timedOut"] as? [String] ?? []).joined(separator: ", ")
        let note = late.isEmpty ? "" : "; timed out: \(late)"
        for (key, what) in [
            ("picture", "a picture"), ("video", "a video's frame"),
        ] {
            check(
                "a color is picked from \(what)", picked["\(key)Is"] as? Bool == true,
                "\(text(key)), there \(text("\(key)There"))\(text("\(key)Why"))" + note)
        }
    }

    private static let pickChecks = #"""
        const out = { timedOut: [] };
        let end = 0;
        const until = async (done, name) => {
          while (!done() && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
          if (!done()) out.timedOut.push(name);
          return !!done();
        };
        const core = window.__squurlBoot.client;
        const emit = (event, payload) => window.squurlBridge._deliver(
          JSON.stringify([[event, JSON.stringify(payload ?? null)]]));
        const press = (type, key, more) => (document.activeElement ?? document.body).dispatchEvent(
          new KeyboardEvent(type, { key, bubbles: true, cancelable: true, ...more }));
        const point = (x, y) => (document.elementFromPoint(x, y) ?? document.body).dispatchEvent(
          new PointerEvent("pointermove", { bubbles: true, clientX: x, clientY: y, altKey: true,
            pointerType: "mouse", isPrimary: true }));
        const lens = () => document.querySelector(".sq-pick:not([hidden]) .sq-pick-value")?.textContent;
        const near = (one, other) => /^#[0-9A-F]{6}$/.test(one ?? "") && [1, 3, 5].every((i) =>
          Math.abs(parseInt(one.slice(i, i + 2), 16) - parseInt(other.slice(i, i + 2), 16)) <= 6);
        const hex = (color) => `#${color.toString(16).padStart(6, "0").toUpperCase()}`;

        // What stood there, for when no lens came.
        const why = (x, y) => {
          const [box, img] = [document.querySelector(".sq-pick"), document.querySelector(".sq-morph-image")];
          const at = document.elementFromPoint(x, y);
          return `; lens ${box ? (box.hidden ? "hidden" : "shown") : "none"}, over ${at?.tagName}.${at?.className}, `
            + `picture ${img?.complete} ${img?.naturalWidth} by ${img?.naturalHeight} ${img?.currentSrc.slice(0, 80)}, `
            + `${document.querySelectorAll("video").length} videos, ${document.hasFocus() ? "with" : "without"} focus`;
        };
        const pick = async (key, title, ready, there) => {
          end = Date.now() + ceiling;
          out[`${key}Why`] = "";
          const { rows } = await core.call("items.query", { filter: { text: title } });
          const id = rows[0]?.[0];
          if (!id) return out.timedOut.push(`${title} is not in the library`);
          emit("shell.showItem", { id });
          await until(() => document.querySelector('.sq-grid [aria-selected="true"]')
            ?.getAttribute("aria-label")?.includes(title), `${title} selected`);
          emit("shell.menuCommand", { command: "item.openFocused" });
          await until(ready, `${title} open`);
          let [x, y] = [0, 0];
          await until(() => {
            const r = ready()?.getBoundingClientRect();
            if (!r) return false;
            // It is moved until the lens is seen: a picture in flight has no colors yet.
            [x, y] = [r.x + r.width * 0.05 + (Date.now() % 2), r.y + r.height * 0.3];
            point(x, y);
            return lens();
          }, `the lens over ${title}`);
          if (!lens()) out[`${key}Why`] = why(x, y);
          out[`${key}There`] = ready() ? await there(id, x, y) : "nothing open";
          out[key] = lens() ?? "no lens";
          out[`${key}Is`] = near(out[key], out[`${key}There`]);
          press("keyup", "Alt");
          await until(() => !document.querySelector(".sq-pick"), "the lens gone with its key");
          // One that opened larger or smaller than at Fit goes there first.
          await until(() => {
            if (!document.querySelector(".sq-focus-stage")) return true;
            press("keydown", "Escape");
            return false;
          }, `${title} closed`);
        };
        await pick("picture", "Smoke red",
          () => document.querySelector(".sq-focus-stage") && document.querySelector(".sq-morph-image"),
          async (id) => {
            const { items } = await core.call("items.get", { ids: [id] });
            return hex(items[0].palette[0].color);
          });
        await pick("video", "Smoke loop",
          () => document.querySelector("video.sq-focus-media[data-shown]"),
          async (_, x, y) => {
            const v = document.querySelector("video");
            v.pause();
            await new Promise((r) => setTimeout(r, 200));
            const r = v.getBoundingClientRect();
            const c = document.createElement("canvas");
            c.width = c.height = 1;
            const g = c.getContext("2d");
            const at = [((x - r.x) / r.width) * v.videoWidth, ((y - r.y) / r.height) * v.videoHeight];
            try {
              g.drawImage(v, Math.floor(at[0]), Math.floor(at[1]), 1, 1, 0, 0, 1, 1);
              const [red, green, blue] = g.getImageData(0, 0, 1, 1).data;
              return hex((red << 16) | (green << 8) | blue);
            } catch (error) {
              return `not to be read: ${error.name}`;
            }
          });
        return JSON.stringify(out);
        """#
}
