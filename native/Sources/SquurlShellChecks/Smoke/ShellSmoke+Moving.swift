import SquurlShell
import WebKit

/// A saved video on its card, with the real core and the real web view: its still has a sign in the
/// ink its corner gives, it plays from its original under a pointer that rests on it, opens as it
/// plays, is gone through frame by frame and slowly, a part of a frame is pointed at, a frame is
/// kept, and nothing is left playing. The page is given the pointer's events and the keys'; the Mac's
/// own are never touched.
extension ShellSmoke {
    /// One limit for all of the check's waits together, as `checkLiveData` has it, but for the jumps.
    nonisolated private static let movingMilliseconds = 30_000
    /// Each of the ten jumps is waited for so long: the player helps one on its way for up to 7.5 s
    /// (reel.ts), and on a busy Mac a late one is not one that never comes.
    nonisolated private static let jumpMilliseconds = 10_000
    nonisolated static let movingSeconds = (movingMilliseconds + 10 * jumpMilliseconds) / 1000

    static func checkMoving(_ host: ShellHost, _ check: (String, Bool, String) -> Void)
        async throws
    {
        let moving = try await evaluate(
            in: host, movingChecks,
            ["ceiling": movingMilliseconds, "patience": jumpMilliseconds])
        func text(_ key: String) -> String { moving[key].map { "\($0)" } ?? "?" }
        let late = (moving["timedOut"] as? [String] ?? []).joined(separator: ", ")
        let note = late.isEmpty ? "" : "; timed out: \(late); \(text("why"))"
        check(
            "a saved video has its sign, in the ink that reads on its still",
            moving["ink"] as? String == "light", text("ink") + note)
        check(
            "a video plays on its card under a resting pointer, without sound",
            moving["plays"] as? Bool == true && moving["muted"] as? Bool == true,
            "from \(text("start")) s, first seen after \(text("ms")) ms" + note)
        check(
            "a video taken along its track just after it began to play shows that moment, ten times",
            moving["arrived"] as? Int == 10,
            "\(text("arrived")) of 10, \(text("slow")) of them after more than a second: "
                + text("jumps") + note)
        // Its frames are 42 ms long: one passed over, or shown twice, is a whole frame off.
        check(
            "an open video goes one frame on and one back, each the very next",
            (moving["steps"] as? Int ?? 0) >= 20 && moving["astray"] as? String == "",
            "\(text("steps")) steps, key to frame \(text("on")) on, \(text("back")) back; "
                + "astray: \(text("astray"))" + note)
        check(
            "a part of a video is kept with the moment of its frame, and gone to on that frame",
            moving["pointedThere"] as? Bool == true, text("pointed") + note)
        check(
            "played slowly it shows every frame",
            (moving["slowly"] as? Int ?? 0) >= 4 && moving["passed"] as? Int == 0,
            "\(text("slowly")) frames, each for \(text("stays")) of 167 ms, "
                + "\(text("passed")) passed over" + note)
        check(
            "a frame is kept in the video's own size, and undone at once",
            moving["kept"] as? String == "image 1000 by 750 image/png"
                && moving["undone"] as? Bool == true,
            "\(text("kept")) after \(text("keptMs")) ms, \(text("keptTitle")), undone \(text("undone"))"
                + note)
        check(
            "a playing video opens as it plays, and closing leaves none",
            moving["same"] as? Bool == true && moving["left"] as? Int == 0,
            "the same video \(text("same")), left \(text("left"))" + note)
    }

    private static let movingChecks = #"""
        const out = { timedOut: [] };
        let end = Date.now() + ceiling;
        const until = async (done, name) => {
          while (!done() && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
          if (!done()) out.timedOut.push(name);
          return !!done();
        };
        // The Mac this runs on may ask for less motion, and then nothing plays by itself. That it
        // does not is tested in the browsers; here it is the playing.
        const media = window.matchMedia;
        const still = media.call(window, "(prefers-reduced-motion: reduce)").matches;
        window.matchMedia = (query) => query.includes("prefers-reduced-motion")
          ? { matches: false, media: query, addEventListener() {}, removeEventListener() {} }
          : media.call(window, query);
        // What the videos say, for when one does not play.
        const said = [];
        const hear = (e) => {
          const v = e.target;
          if (v instanceof HTMLVideoElement && said.length < 40)
            said.push(e.type + (v.error ? ` ${v.error.code} ${v.error.message}` : ""));
        };
        const kinds = ["loadstart", "loadedmetadata", "loadeddata", "seeking", "seeked", "play",
          "playing", "pause", "stalled", "error", "emptied"];
        for (const kind of kinds) document.addEventListener(kind, hear, true);
        // One of the app's own sample loops, saved as any other video.
        const bytes = new Uint8Array(await (await fetch("./samples/play/loop-02.mp4")).arrayBuffer());
        let binary = "";
        for (let i = 0; i < bytes.length; i += 0x8000)
          binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        const added = JSON.parse(await window.squurlBridge.request("core.request", JSON.stringify({
          v: 1, id: "smoke-moving-1", command: "items.add",
          params: { inputs: [
            { kind: "data", mime: "video/mp4", base64: btoa(binary), title: "Smoke loop" }] } })));
        if (added.status !== "ok") throw new Error(JSON.stringify(added.error));
        const id = added.result.outcomes[0]?.id;
        const grid = () => window.__squurlShell?.grid;
        const card = () => {
          const idx = grid()?.controller?.rows.indexOf(id) ?? -1;
          return idx < 0 ? null : document.querySelector(`.sq-grid [data-idx="${idx}"]`);
        };
        await until(card, "its card");
        grid().scrollToId(id);
        await until(() => card()?.querySelector(".sq-plays"), "its sign");
        out.ink = card()?.querySelector(".sq-plays")?.dataset.ink;

        const at = () => {
          const r = card().getBoundingClientRect();
          return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
        };
        const point = (type, x, y) => (document.elementFromPoint(x, y) ?? document.body)
          .dispatchEvent(new PointerEvent(type,
            { bubbles: true, clientX: x, clientY: y, pointerType: "mouse", isPrimary: true }));
        // The page forgets the pointer as it scrolls or the cards move, and nobody points again here.
        let [stood, place] = [0, ""];
        await until(() => {
          const now = card() ? JSON.stringify(at()) : "";
          stood = now && now === place ? stood + 1 : 0;
          place = now;
          return stood >= 10;
        }, "its card stands still");
        const { x, y } = at();
        const told = () => {
          const over = document.elementFromPoint(x, y);
          out.why = [`less motion ${still}`,
            `mp4 "${document.createElement("video").canPlayType("video/mp4")}"`,
            `under the pointer ${over?.tagName}.${over?.className} in ${over?.closest("[data-plays]") ? "a" : "no"} card`,
            `the page ${document.visibilityState}, ${document.hasFocus() ? "with" : "without"} focus`,
            `heard ${said.join(" ") || "nothing"}`].join(", ");
          for (const kind of kinds) document.removeEventListener(kind, hear, true);
          window.matchMedia = media;
          return JSON.stringify(out);
        };
        const from = performance.now();
        point("pointermove", x - 6, y);
        point("pointermove", x, y);
        const video = () => document.querySelector("video");
        const shown = await until(() => card()?.dataset.alive === "", "the video on its card");
        out.ms = Math.round(performance.now() - from);
        const start = video()?.currentTime ?? 0;
        out.start = Math.round(start * 100) / 100;
        out.muted = video()?.muted;
        const moved = await until(() => (video()?.currentTime ?? 0) > start + 0.2, "it goes on");
        out.plays = shown && moved && !video().paused;

        const was = video();
        card()?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, clientX: x, clientY: y }));
        await until(() => document.querySelector("video.sq-focus-media[data-shown]"), "it opens");
        out.same = !!was && was === video() && !was.paused;
        const press = (key, type = "keydown", more = {}) =>
          (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent(type,
            { key, code: key, bubbles: true, cancelable: true, ...more }));

        // It takes keys once it has landed, and its controls come then.
        if (!await until(() => document.querySelector(".sq-focus-track"), "its controls"))
          return told();
        // Frame by frame. What is seen is what the engine names, by its time.
        const each = 1 / 24;
        const named = [];
        const v = video();
        const hearFrames = () => v?.requestVideoFrameCallback((now, meta) => {
          named.push({ at: performance.now(), due: meta.expectedDisplayTime,
            frame: Math.round(meta.mediaTime / each) });
          hearFrames();
        });
        hearFrames();
        // The press stops it and asks for another moment at once, a little later after its start each
        // time; let go, it plays on. A jump that never ends must not eat the time of what follows.
        const track = (type, part) => {
          const it = document.querySelector(".sq-focus-track");
          const r = it.getBoundingClientRect();
          it.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1,
            isPrimary: true, pointerType: "mouse", clientX: r.x + r.width * part,
            clientY: r.y + r.height / 2 }));
        };
        const jumps = [];
        // How often the player made it read anew, and how often a seek ended by itself.
        let anew = 0;
        let ended = 0;
        const tracks = v?.videoTracks;
        const onAnew = () => (anew += 1);
        const onEnded = () => (ended += 1);
        tracks?.addEventListener("change", onAnew);
        v?.addEventListener("seeked", onEnded);
        for (let i = 0; i < 10; i++) {
          const began = Date.now();
          track("pointerdown", 0.1);
          track("pointerup", 0.1);
          await until(() => !v.paused && !v.seeking, "it plays on");
          await new Promise((r) => setTimeout(r, 40 + 30 * i));
          named.length = 0;
          anew = ended = 0;
          const from = v.currentTime;
          const pressed = performance.now();
          track("pointerdown", i % 2 ? 0.5 : 0.8);
          const wanted = Math.floor(v.currentTime / each + 0.001);
          const there = () => named.some((f) => Math.abs(f.frame - wanted) <= 1);
          while (!there() && performance.now() - pressed < patience)
            await new Promise((r) => setTimeout(r, 5));
          const how = `${anew} anew`;
          jumps.push(there()
            ? { ms: Math.round(named.at(-1).at - pressed), how: anew ? ` (${how})` : "" }
            : { ms: null, how: ` (from ${from.toFixed(2)} to ${v.currentTime.toFixed(2)} s, `
              + `${v.seeking ? "still seeking" : "seek ended"}, ${ended} ended, ${how}, `
              + `${tracks?.length ?? "no"} tracks, ready ${v.readyState}, `
              + `named ${named.map((f) => f.frame).join(" ") || "none"}, wanted ${wanted})` });
          track("pointerup", i % 2 ? 0.5 : 0.8);
          end += Date.now() - began;
        }
        tracks?.removeEventListener("change", onAnew);
        v?.removeEventListener("seeked", onEnded);
        out.arrived = jumps.filter(({ ms }) => ms !== null).length;
        out.slow = jumps.filter(({ ms }) => ms > 1000).length;
        out.jumps = jumps.map(({ ms, how }) => (ms === null ? "never" : `${ms} ms`) + how).join(", ");
        const number = () =>
          Number(document.querySelector(".sq-focus-bar .sq-focus-number > span")?.textContent) - 1;
        press(".");
        await until(() => number() >= 0, "it stands on a frame");
        await new Promise((r) => setTimeout(r, 300));
        const middle = (all) => all.sort((a, b) => a - b)[Math.floor(all.length / 2)];
        const took = { ".": [], ",": [] };
        const astray = [];
        out.steps = 0;
        for (const key of [...Array(12).fill("."), ...Array(12).fill(",")]) {
          const last = 71;
          const was = number();
          const to = key === "." ? (was === last ? 0 : was + 1) : (was === 0 ? last : was - 1);
          named.length = 0;
          const pressed = performance.now();
          press(key);
          if (!await until(() => number() === to && named.length > 0, "a frame")) break;
          const seen = named.at(-1);
          took[key].push(Math.round(seen.at - pressed));
          if (seen.frame !== to) astray.push(`${seen.frame} for ${to}`);
          out.steps += 1;
        }
        out.astray = astray.join(", ");
        out.on = `${middle(took["."])} ms, at most ${Math.max(...took["."])}`;
        out.back = `${middle(took[","])} ms, at most ${Math.max(...took[","])}`;

        // A part of it is pointed at by the keys, on the frame it stands on; three frames on, a press
        // on its moment in the list goes back to that one.
        const core = window.__squurlBoot.client;
        const pointedAt = number();
        press("d");
        await until(() => document.querySelector(".sq-pointed-mark[data-hand]"), "a frame in the hand");
        press("Enter");
        await until(() => document.activeElement?.localName === "textarea", "a field for its words");
        press("Enter");
        const moment = () => document.querySelector(".sq-pointed-crop");
        await until(moment, "its row");
        const made = (await core.call("items.get", { ids: [id] })).items[0]?.details?.[0]?.place.at;
        for (let i = 0; i < 3; i++) {
          const next = (number() + 1) % 72;
          press(".");
          await until(() => number() === next, "a frame past it");
        }
        named.length = 0;
        moment()?.click();
        await until(() => number() === pointedAt && named.length > 0, "back at the detail");
        out.pointed = `${made} s of frame ${pointedAt}`;
        out.pointedThere = Math.floor(made / each + 0.001) === pointedAt
          && made >= pointedAt * each && named.at(-1)?.frame === pointedAt;
        moment()?.click();

        // Slowly, for as long as S is held.
        named.length = 0;
        press("s");
        await new Promise((r) => setTimeout(r, 1500));
        press("s", "keyup");
        const slow = named.slice(1);
        const gaps = slow.slice(1).map((f, i) => Math.round(f.due - slow[i].due));
        out.slowly = slow.length;
        out.stays = `${Math.min(...gaps)} to ${Math.max(...gaps)}`;
        out.passed = slow.slice(1).filter((f, i) =>
          f.frame !== slow[i].frame + 1 && f.frame !== 0).length;

        // Kept: a picture of its own in the library, until Command-Z.
        const kept = async () => {
          const { rows } = await core.call("items.query", { filter: { text: "Smoke loop", kinds: ["image"] } });
          if (rows.length === 0) return null;
          return (await core.call("items.get", { ids: [rows[0][0]] })).items[0] ?? null;
        };
        const waitFor = async (is, name) => {
          for (;;) {
            const item = await kept();
            if (is(item)) return item;
            if (Date.now() >= end) { out.timedOut.push(name); return item; }
            await new Promise((r) => setTimeout(r, 20));
          }
        };
        const asked = performance.now();
        press("f");
        const frame = await waitFor((item) => item !== null, "the frame that is kept");
        out.keptMs = Math.round(performance.now() - asked);
        out.kept = frame ? `${frame.kind} ${frame.width} by ${frame.height} ${frame.mime}` : "nothing";
        out.keptTitle = frame?.title ?? "";
        await until(() => document.querySelector(".sq-toast"), "it is said");
        press("z", "keydown", { metaKey: true });
        out.undone = await waitFor((item) => item === null, "it is undone") === null;

        press("Escape");
        await until(() => !document.querySelector(".sq-focus-stage") && !video(), "it is closed");
        out.left = document.querySelectorAll("video, .sq-alive").length;
        return told();
        """#
}
