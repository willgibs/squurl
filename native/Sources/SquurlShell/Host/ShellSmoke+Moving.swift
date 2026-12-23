import WebKit

/// A saved video on its card, with the real core and the real web view: its still has a sign in the
/// ink its corner gives, it plays from its original under a pointer that rests on it, opens as it
/// plays, and nothing is left playing. The page is given the pointer's events; the Mac's own is
/// never touched.
extension ShellSmoke {
    /// One limit for all of the check's waits together, as `checkLiveData` has it.
    private static let movingMilliseconds = 30_000

    static func checkMoving(_ host: ShellHost, _ check: (String, Bool, String) -> Void)
        async throws
    {
        let moving = try await evaluate(in: host, movingChecks, ["ceiling": movingMilliseconds])
        func text(_ key: String) -> String { moving[key].map { "\($0)" } ?? "?" }
        let late = (moving["timedOut"] as? [String] ?? []).joined(separator: ", ")
        let note = late.isEmpty ? "" : "; timed out: \(late)"
        check(
            "a saved video has its sign, in the ink that reads on its still",
            moving["ink"] as? String == "light", text("ink") + note)
        check(
            "a video plays on its card under a resting pointer, without sound",
            moving["plays"] as? Bool == true && moving["muted"] as? Bool == true,
            "from \(text("start")) s, first seen after \(text("ms")) ms" + note)
        check(
            "a playing video opens as it plays, and closing leaves none",
            moving["same"] as? Bool == true && moving["left"] as? Int == 0,
            "the same video \(text("same")), left \(text("left"))" + note)
    }

    private static let movingChecks = #"""
        const out = { timedOut: [] };
        const end = Date.now() + ceiling;
        const until = async (done, name) => {
          while (!done() && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
          if (!done()) out.timedOut.push(name);
          return !!done();
        };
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
        const { x, y } = at();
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
        const press = () => (document.activeElement ?? document.body).dispatchEvent(
          new KeyboardEvent("keydown",
            { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
        press();
        await until(() => !document.querySelector(".sq-focus-stage") && !video(), "it is closed");
        out.left = document.querySelectorAll("video, .sq-alive").length;
        return JSON.stringify(out);
        """#
}
