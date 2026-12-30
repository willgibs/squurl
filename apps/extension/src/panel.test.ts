// The panel: the two rows, the capture, Show in Squurl, Open Squurl and the items waiting.
import { RequestEnvelope } from "@squurl/api";
import { describe, expect, test } from "vitest";
import { type CaptureFn, JPEG_QUALITY, MAX_BASE64, takePicture, validThumb } from "./capture.ts";
import { describeTarget, type LastSave, outcome, readSession, SESSION } from "./last-save.ts";
import { viewFor, waitingTitle } from "./popup-view.ts";
import { buildCapture, buildSave } from "./request.ts";
import { askHost, askStatus, oneAtATime, save, saveCapture } from "./save.ts";
import { type State, stateFromSave } from "./state.ts";

const PAGE = { pageUrl: "https://journal.example.org/spring-type" };
const TITLE = "Spring type specimens";
const ITEM = "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E";
const THUMB = "data:image/jpeg;base64,/9j/AAAA";

function port(reply: unknown | ((m: unknown) => unknown)) {
  const sent: unknown[] = [];
  const send = async (message: unknown) => {
    sent.push(message);
    if (reply instanceof Error) throw reply;
    return typeof reply === "function" ? (reply as (m: unknown) => unknown)(message) : reply;
  };
  return { sent, send };
}

/** Answers an `items.add` with one outcome for its own id. */
const answers = (outcomeOf: unknown) => (m: unknown) => ({
  v: 1,
  id: (m as { id: string }).id,
  status: "ok",
  result: { outcomes: [outcomeOf] },
});

const capture = (kind: LastSave["kind"], over: Partial<LastSave> = {}): LastSave => ({
  id: "s1",
  phase: "saved",
  kind,
  ...describeTarget(kind, PAGE, TITLE),
  at: 0,
  retry: { info: PAGE, title: TITLE },
  ...over,
});

const pngOf = (length: number) => `data:image/png;base64,${"A".repeat(length)}`;
const jpegOf = (length: number) => `data:image/jpeg;base64,${"B".repeat(length)}`;

describe("what the panel shows", () => {
  test("idle: the two rows, the built line with no title, the new foot", () => {
    const view = viewFor({ last: undefined, connection: "connected" });
    expect(view.rows).toBe("on");
    expect(view.title).toBe("");
    expect(view.lines).toEqual(["Items go to your Inbox in Squurl, on this Mac."]);
    expect(view.actions).toEqual([]);
    expect(view.foot).toBe("To save one image, video or link, right-click it.");
  });

  test("saved a picture: the glyph, the row and Show in Squurl", () => {
    const image = {
      ...capture("image", { item: ITEM }),
      ...describeTarget(
        "image",
        { srcUrl: "https://cdn.example.org/harbor-poster.png", ...PAGE },
        TITLE,
      ),
    };
    const view = viewFor({ last: image, connection: "connected" });
    expect(view.title).toBe("Saved");
    expect(view.lines).toEqual([]);
    expect(view.row).toEqual({ name: "harbor-poster.png", detail: "journal.example.org · image" });
    expect(view.actions).toEqual(["show"]);
  });

  test("captured: its own small picture, the tab's title and Show in Squurl", () => {
    const view = viewFor({
      last: capture("capture", { item: ITEM, thumb: THUMB }),
      connection: "connected",
    });
    expect(view.title).toBe("Captured");
    expect(view.lines).toEqual([]);
    expect(view.row).toEqual({
      name: TITLE,
      detail: "journal.example.org · picture of the page",
      thumb: THUMB,
    });
    expect(view.actions).toEqual(["show"]);
  });

  test("a failed capture is tried again only over its own page; a failed save anywhere", () => {
    const failed = { phase: "failed", reason: "capture_refused" } as const;
    for (const kind of ["capture", "whole"] as const) {
      const over = (front?: string) =>
        viewFor({ last: capture(kind, failed), connection: "connected", front });
      expect(over(PAGE.pageUrl).actions).toEqual(["retry", "copy"]);
      expect(over(PAGE.pageUrl).title).toBe("Could not capture this page");
      expect(over().actions).toEqual(["retry", "copy"]);
      expect(over("https://example.com/another").actions).toEqual(["copy"]);
      expect(over("https://example.com/another").title).toBe("Could not capture the page");
    }
    const page = capture("page", { phase: "failed", reason: "fetch_failed" });
    const view = viewFor({ last: page, connection: "connected", front: "https://example.com/b" });
    expect(view.actions).toEqual(["retry", "copy"]);
  });

  test("a save with no item id (an older app) offers no Show", () => {
    expect(viewFor({ last: capture("page"), connection: "connected" }).actions).toEqual([]);
  });

  test("while Squurl is closed every result offers Open Squurl, never Show", () => {
    const view = viewFor({ last: capture("capture", { item: ITEM }), connection: "closed" });
    expect(view.actions).toEqual(["open"]);
    expect(
      viewFor({ last: capture("page", { phase: "queued" }), connection: "connected" }).actions,
    ).toEqual(["open"]);
  });

  test("Squurl closed with items waiting: the count, its line, Open Squurl, the rows working", () => {
    const view = viewFor({ last: undefined, connection: "closed", waiting: 3 });
    expect(view.status).toEqual({ text: "Squurl is closed", on: false });
    expect(view.title).toBe("3 items waiting");
    expect(view.lines).toEqual(["Squurl is closed. They arrive when it opens."]);
    expect(view.actions).toEqual(["open"]);
    expect(view.rows).toBe("on");
    // A save just queued keeps its own state, Saved for later, with Open Squurl under its row.
    const queued = viewFor({
      last: capture("page", { phase: "queued" }),
      connection: "closed",
      waiting: 3,
    });
    expect(queued.title).toBe("Saved for later");
    expect(queued.lines).toEqual(["Squurl is closed. It will add this the next time it opens."]);
    expect(queued.row?.name).toBe(TITLE);
    expect(queued.actions).toEqual(["open"]);
    expect(viewFor({ last: undefined, connection: "closed", waiting: 1 }).title).toBe(
      "1 item waiting",
    );
    // None waiting: the closed header over the idle line, as built.
    const none = viewFor({ last: undefined, connection: "closed", waiting: 0 });
    expect(none.lines).toEqual(["Items go to your Inbox in Squurl, on this Mac."]);
    expect(none.actions).toEqual([]);
  });

  test("Squurl open with its library away: saves are kept, and it is not told as closed", () => {
    const waiting = viewFor({ last: undefined, connection: "away", waiting: 2 });
    expect(waiting.status).toEqual({ text: "The library is away", on: false });
    expect(waiting.lines).toEqual(["Squurl’s library is away. They arrive when it is back."]);
    const queued = viewFor({ last: capture("page", { phase: "queued" }), connection: "away" });
    expect(queued.title).toBe("Saved for later");
    expect(queued.lines).toEqual([
      "Squurl’s library is away. It will add this when the library is back.",
    ]);
    expect(queued.actions).toEqual(["open"]);
    expect(queued.rows).toBe("on");
  });

  test("the count's words", () => {
    expect(waitingTitle(1)).toBe("1 item waiting");
    expect(waitingTitle(2)).toBe("2 items waiting");
    expect(waitingTitle(40)).toBe("40 items waiting");
  });

  test("a browser's own page: both rows dimmed and the round's line", () => {
    const view = viewFor({ last: capture("capture"), connection: "connected", tab: "other" });
    expect(view.rows).toBe("off");
    expect(view.title).toBe("");
    expect(view.lines).toEqual(["This is one of the browser’s own pages. Squurl cannot save it."]);
    expect(view.row).toBeUndefined();
  });

  test("not connected: the three steps and no rows", () => {
    const view = viewFor({ last: undefined, connection: "not_connected" });
    expect(view.rows).toBeUndefined();
    expect(view.foot).toBe("No Squurl on this Mac? It is free at squurl.com.");
  });

  test("a capture still being sent says only that it is saving", () => {
    const view = viewFor({
      last: capture("capture", { phase: "saving" }),
      connection: "connected",
    });
    expect(view.title).toBe("Still saving…");
    expect(view.lines).toEqual([]);
  });

  test("the three capture failures, in the built failure form with Try again", () => {
    const failed = (reason: NonNullable<LastSave["reason"]>) =>
      viewFor({ last: capture("capture", { phase: "failed", reason }), connection: "connected" });
    expect(failed("capture_refused").title).toBe("Could not capture this page");
    expect(failed("capture_refused").lines).toEqual([
      "The browser did not allow a picture of this page.",
    ]);
    expect(failed("capture_too_large").lines).toEqual(["This page is too large to capture."]);
    expect(failed("timeout").title).toBe("Could not capture this page");
    expect(failed("timeout").lines).toEqual(["Squurl did not answer in time."]);
    expect(failed("timeout").actions[0]).toBe("retry");
  });
});

describe("the capture", () => {
  test("a PNG of the tab, sent as one data input with its page as the source", async () => {
    const taken: unknown[] = [];
    const shot: CaptureFn = async (o) => {
      taken.push(o);
      return pngOf(8);
    };
    const host = port(answers({ status: "added", index: 0, id: ITEM }));
    const at = new Date("2026-12-09T10:00:00.000Z");
    const state = await saveCapture(host.send, shot, PAGE, TITLE, undefined, 1000, () => at);
    expect(state).toEqual({ kind: "saved", queued: false, item: ITEM });
    expect(taken).toEqual([{ format: "png" }]);
    const request = host.sent[0] as { params: { inputs: unknown[] } };
    expect(RequestEnvelope.safeParse(request).success).toBe(true);
    expect(request.params.inputs).toEqual([
      {
        kind: "data",
        mime: "image/png",
        base64: "A".repeat(8),
        title: TITLE,
        sourceUrl: PAGE.pageUrl,
        sourceTitle: TITLE,
        capturedAt: "2026-12-09T10:00:00.000Z",
      },
    ]);
  });

  test("over the limit as PNG, a JPEG at 0.92; over again, too large", async () => {
    const calls: unknown[] = [];
    const big: CaptureFn = async (o) => {
      calls.push(o);
      return o.format === "png" ? pngOf(MAX_BASE64 + 4) : jpegOf(MAX_BASE64);
    };
    const taken = await takePicture(big);
    expect(taken.ok && taken.picture.mime).toBe("image/jpeg");
    expect(calls).toEqual([{ format: "png" }, { format: "jpeg", quality: JPEG_QUALITY }]);
    expect(JPEG_QUALITY).toBe(92);
    const huge: CaptureFn = async (o) =>
      o.format === "png" ? pngOf(MAX_BASE64 + 4) : jpegOf(MAX_BASE64 + 4);
    const host = port({});
    expect(await saveCapture(host.send, huge, PAGE, TITLE)).toEqual({
      kind: "problem",
      reason: "capture_too_large",
    });
    expect(host.sent).toEqual([]);
  });

  test("a refused capture sends nothing", async () => {
    const host = port({});
    const refused: CaptureFn = async () => {
      throw new Error("Cannot access contents of the page");
    };
    expect(await saveCapture(host.send, refused, PAGE, TITLE)).toEqual({
      kind: "problem",
      reason: "capture_refused",
    });
    expect(await saveCapture(host.send, async () => "data:text/plain,x", PAGE, TITLE)).toEqual({
      kind: "problem",
      reason: "capture_refused",
    });
    expect(host.sent).toEqual([]);
  });

  test("a capture sent while Squurl is closed is queued like any save", async () => {
    const host = port((m: unknown) => ({
      host: "queued",
      id: (m as { id: string }).id,
      entry: "e",
    }));
    const state = await saveCapture(host.send, async () => pngOf(4), PAGE, TITLE);
    expect(state).toEqual({ kind: "saved", queued: true });
    expect(outcome(state)).toEqual({ phase: "queued" });
  });

  test("a page that is not http or https is never captured into a request", () => {
    const built = buildCapture(
      { mime: "image/png", base64: "AA" },
      { pageUrl: "chrome://settings/" },
      "Settings",
      new Date(0),
    );
    expect(built).toEqual({ ok: false, reason: "unsupported_url" });
  });

  test("only a small JPEG data URL is kept as the small picture", () => {
    expect(validThumb(THUMB)).toBe(THUMB);
    expect(validThumb("https://cdn.example.org/a.png")).toBeUndefined();
    expect(validThumb("data:image/svg+xml;base64,AAAA")).toBeUndefined();
    expect(validThumb(`data:image/jpeg;base64,${"A".repeat(70_000)}`)).toBeUndefined();
  });
});

describe("Save This Page", () => {
  test("builds the same request as the menu's Save page to Squurl", () => {
    const menu = { pageUrl: PAGE.pageUrl, srcUrl: undefined, linkUrl: undefined };
    expect(buildSave("page", PAGE, TITLE, "x-1")).toEqual(buildSave("page", menu, TITLE, "x-1"));
  });

  test("its item id is kept for Show in Squurl; an odd id is not", async () => {
    const host = port(
      answers({ status: "duplicate", index: 0, id: ITEM, trashed: false, hidden: false }),
    );
    const state = await save(host.send, "page", PAGE, TITLE);
    expect(outcome(state)).toEqual({ phase: "saved", item: ITEM });
    const odd = answers({ status: "added", index: 0, id: "../../x" })({ id: "a" });
    expect(stateFromSave(odd, "a")).toEqual({ kind: "saved", queued: false } satisfies State);
  });
});

describe("Show in Squurl and Open Squurl", () => {
  test("the host's messages and answers", async () => {
    const yes = port((m: unknown) => ({ host: (m as { host: string }).host, ok: true }));
    expect(await askHost(yes.send, { host: "show", item: ITEM })).toBe(true);
    expect(await askHost(yes.send, { host: "open" })).toBe(true);
    expect(yes.sent).toEqual([{ host: "show", item: ITEM }, { host: "open" }]);
    expect(
      await askHost(port({ host: "show", ok: false }).send, { host: "show", item: ITEM }),
    ).toBe(false);
    expect(await askHost(port({ host: "open", ok: true }).send, { host: "show", item: ITEM })).toBe(
      false,
    );
    expect(await askHost(port(new Error("gone")).send, { host: "open" })).toBe(false);
  });

  test("a double click sends one show and one open", async () => {
    const once = oneAtATime();
    let release = () => {};
    const sent: string[] = [];
    const slow = (what: string) => () =>
      new Promise<void>((done) => {
        sent.push(what);
        release = done;
      });
    const first = once("show:s1", slow("show"));
    void once("show:s1", slow("show"));
    release();
    await first;
    const open = once("open", slow("open"));
    void once("open", slow("open"));
    release();
    await open;
    expect(sent).toEqual(["show", "open"]);
  });

  test("the status keeps how many saves wait; storage reads it back", async () => {
    const reply = { host: "status", app: "closed", paired: true, spooled: 3 };
    expect((await askStatus(port(reply).send)).waiting).toBe(3);
    expect(readSession({ [SESSION.waiting]: 3 }).waiting).toBe(3);
    expect(readSession({ [SESSION.waiting]: -1 }).waiting).toBeUndefined();
    const kept = readSession({ [SESSION.last]: capture("capture", { item: "x", thumb: "y" }) });
    expect(kept.last?.item).toBeUndefined();
    expect(kept.last?.thumb).toBeUndefined();
  });
});
