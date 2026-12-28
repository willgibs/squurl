import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  checkProductionBuild,
  ICON_SIZES,
  OPTIONAL_PERMISSIONS,
  PERMISSIONS,
} from "./build-check.ts";
import { CHECK_MS, Indicator, SAVING_AFTER_MS } from "./indicator.ts";
import { describeTarget, type LastSave, outcome, readSession, SESSION } from "./last-save.ts";
import { plain } from "./plain.ts";
import { REASON_LINES, REASONS, shortenMiddle, viewFor } from "./popup-view.ts";
import { askStatus, REPLY_TIMEOUT_MS, save } from "./save.ts";
import {
  CHECK,
  connectionFromStatus,
  type FailReason,
  PROBLEM,
  SAVING,
  type State,
} from "./state.ts";

const IMAGE = {
  srcUrl: "https://cdn.example.org/a/harbor-poster.png",
  pageUrl: "https://journal.example.org/harbor-posters",
};

function last(over: Partial<LastSave> = {}): LastSave {
  return {
    id: "s1",
    phase: "saved",
    kind: "image",
    ...describeTarget("image", IMAGE, "Harbor posters"),
    at: 0,
    retry: { info: IMAGE },
    ...over,
  };
}

/** The popup's state after a save that ends in `state`. */
function after(state: State, connection: "connected" | "closed" | "away" = "connected") {
  return viewFor({ last: last(outcome(state)), connection });
}

describe("what the popup shows for each result of a save", () => {
  test("saved", () => {
    const view = after({ kind: "saved", queued: false });
    expect(view.status).toEqual({ text: "Connected", on: true });
    expect(view.title).toBe("Saved");
    expect(view.lines).toEqual(["It is in your Inbox in Squurl."]);
    expect(view.row).toEqual({ name: "harbor-poster.png", detail: "journal.example.org · image" });
    expect(view.actions).toEqual([]);
    expect(view.foot).toBe("To save one image, video or link, right-click it.");
  });

  test("no answer yet (the badge says so after three seconds)", () => {
    const view = viewFor({ last: last({ phase: "saving" }), connection: "connected" });
    expect(view.title).toBe("Still saving…");
    expect(view.lines[0]).toBe(
      "Squurl is still fetching this image. You can keep browsing; the icon shows a check when it is in.",
    );
  });

  test("kept while Squurl is closed", () => {
    const view = after({ kind: "saved", queued: true }, "closed");
    expect(view.status).toEqual({ text: "Squurl is closed", on: false });
    expect(view.title).toBe("Saved for later");
    expect(view.lines).toEqual(["Squurl is closed. It will add this the next time it opens."]);
  });

  test("kept while Squurl is open and has no time, or was closed and is open by now", () => {
    const view = after({ kind: "saved", queued: true }, "connected");
    expect(view.status).toEqual({ text: "Connected", on: true });
    expect(view.title).toBe("Saved for later");
    expect(view.lines).toEqual(["Squurl is open. It adds this to your Inbox by itself."]);
  });

  test("kept while its library is missing: nobody is told to wait for a Squurl that is open", () => {
    const view = after({ kind: "saved", queued: true, away: true }, "away");
    expect(view.status).toEqual({ text: "The library is away", on: false });
    expect(view.lines).toEqual([
      "Squurl’s library is away. It will add this when the library is back.",
    ]);
  });

  test("a Squurl that is only busy is never told as one whose library is missing", () => {
    const status = (rest: object) =>
      connectionFromStatus({ host: "status", paired: true, spooled: 0, ...rest });
    // It took the connection and had no time to answer, so no library is named.
    expect(status({ app: "running" })).toBe("connected");
    // About to open at another place: there again in a moment.
    expect(status({ app: "closed", why: "moving" })).toBe("connected");
    expect(status({ app: "closed", why: "disk_away" })).toBe("away");
    expect(status({ app: "closed", why: "not_there" })).toBe("away");
    expect(status({ app: "closed" })).toBe("closed");
  });

  test.each(Object.keys(REASONS) as FailReason[])("failed: %s", (reason) => {
    const view = viewFor({
      last: last({ phase: "failed", reason, kind: "link" }),
      connection: "unknown",
    });
    if (REASONS[reason] === "connect") {
      expect(view.title).toBe("Connect to Squurl");
      expect(view.status).toEqual({ text: "Not connected", on: false });
    } else {
      expect(view.title).toBe("Could not save this link");
      expect(view.lines).toEqual([REASON_LINES[REASONS[reason] as keyof typeof REASON_LINES]]);
      // A stream stays one, and its address opens nothing.
      expect(view.actions).toEqual(reason === "streams" ? [] : ["retry", "copy"]);
    }
  });

  test("a not-connected failure once connected again offers Try again", () => {
    const view = viewFor({
      last: last({ phase: "failed", reason: "not_paired" }),
      connection: "connected",
    });
    expect(view.title).toBe("Could not save this image");
    expect(view.lines).toEqual([REASON_LINES.time]);
  });

  test("not connected", () => {
    const view = viewFor({ last: undefined, connection: "not_connected" });
    expect(view.title).toBe("Connect to Squurl");
    expect(view.lines).toEqual(["Squurl needs to let this browser save to it."]);
    expect(view.steps).toEqual([
      "Open Squurl.",
      "Choose Settings, then Browser.",
      "Turn on this browser.",
    ]);
    expect(view.actions).toEqual([]);
    expect(view.foot).toBe("No Squurl on this Mac? It is free at squurl.com.");
  });

  test("nothing saved yet, and a header with no answer says nothing", () => {
    const view = viewFor({ last: undefined, connection: undefined });
    expect(view.status).toBeUndefined();
    expect(view.title).toBe("");
    expect(view.rows).toBe("on");
    expect(view.lines).toEqual(["Items go to your Inbox in Squurl, on this Mac."]);
  });

  test("a save with no address left offers only Try again", () => {
    const view = viewFor({
      last: last({ phase: "failed", reason: "unknown", address: "" }),
      connection: "connected",
    });
    expect(view.actions).toEqual(["retry"]);
  });
});

describe("the reason table", () => {
  test("every failure has a line or the three steps, and every line is used", () => {
    expect(Object.keys(REASONS).sort()).toEqual(
      [
        "app_not_running",
        "app_too_old",
        "bad_reply",
        "capture_refused",
        "capture_too_large",
        "extension_too_old",
        "fetch_failed",
        "file_too_large",
        "not_fetchable",
        "not_installed",
        "not_media",
        "not_paired",
        "page_left",
        "page_moved",
        "refused",
        "revoked",
        "spool_full",
        "streams",
        "timeout",
        "unknown",
        "unsupported_url",
        "url_too_long",
      ].sort(),
    );
    expect(new Set(Object.values(REASONS))).toEqual(
      new Set([...Object.keys(REASON_LINES), "connect"]),
    );
  });

  test("the save flow's real failures land on the expected lines", async () => {
    const reply = (error: object) => async (m: unknown) => ({
      v: 1,
      id: (m as { id: string }).id,
      status: "ok",
      result: { outcomes: [{ status: "failed", error }] },
    });
    const line = async (send: (m: unknown) => Promise<unknown>, info = IMAGE) => {
      const state = await save(send, "image", info, undefined, 50);
      return state.kind === "problem" ? REASONS[state.reason] : state.kind;
    };
    expect(await line(reply({ code: "FETCH_FAILED", retryable: true }))).toBe("site");
    expect(await line(reply({ code: "ACCESS_DENIED", details: { reason: "not_paired" } }))).toBe(
      "connect",
    );
    expect(await line(reply({ code: "APP_NOT_RUNNING", details: { reason: "spool_full" } }))).toBe(
      "waiting",
    );
    expect(await line(reply({}), { ...IMAGE, srcUrl: "data:image/png;base64,AAAA" })).toBe(
      "address",
    );
    expect(await line(() => new Promise(() => {}))).toBe("time");
    expect(
      await line(() => Promise.reject(new Error("Specified native messaging host not found."))),
    ).toBe("connect");
  });
});

describe("the connection from a status question", () => {
  const send = (reply: unknown) => async () => reply;
  test.each([
    [{ host: "status", paired: true, app: "running" }, "connected"],
    [{ host: "status", paired: true, app: "closed" }, "closed"],
    [{ host: "status", paired: false, app: "running" }, "not_connected"],
    [{ host: "status" }, "unknown"],
  ])("%j is %s", async (reply, connection) => {
    expect((await askStatus(send(reply))).connection).toBe(connection);
  });
  test("no helper installed is not connected", async () => {
    const missing = () => Promise.reject(new Error("Specified native messaging host not found."));
    expect((await askStatus(missing)).connection).toBe("not_connected");
  });
});

describe("hostile names and sites", () => {
  test("direction and control characters are removed, and nothing is markup", () => {
    expect(plain("a\u202Egnp.exe\u0000\nb")).toBe("agnp.exe b");
    const target = describeTarget(
      "page",
      { pageUrl: "https://x.example/" },
      "<img src=x onerror=alert(1)>\u2066\u202E",
    );
    expect(target.name).toBe("<img src=x onerror=alert(1)>");
    expect(plain("\u200Bab\uFEFF\u2060c\u00AD")).toBe("abc");
    // The one rule (packages/api/conformance/invisible-pairs.json): a zero-width space, U+2065,
    // a lone soft hyphen and a direction override go; a line break and a tab become one space.
    expect(plain("mood\u200Bboard\u2065 \u00AD\u202Ef\u202Cinal\n\tcut")).toBe(
      "moodboard final cut",
    );
    // The joiners an emoji needs stay; one between Latin letters goes.
    expect(plain("\u{1F469}\u200D\u{1F3A8} a\u200Db")).toBe("\u{1F469}\u200D\u{1F3A8} ab");
    const invisible = viewFor({
      last: last({ name: "\u200B\u200B\uFEFF", site: "x.example" }),
      connection: "connected",
    });
    expect(invisible.row?.name).toBe("x.example");
  });

  test("long text is shortened in the middle by whole graphemes", () => {
    const flag = "🏳️\u200D🌈";
    const long = `${flag.repeat(30)}end`;
    const short = shortenMiddle(long, 9);
    expect(short).toBe(`${flag.repeat(4)}…${flag}end`);
    expect(shortenMiddle("short", 9)).toBe("short");
    const view = viewFor({
      last: last({ name: "n".repeat(500), site: "s".repeat(500) }),
      connection: "connected",
    });
    expect(Array.from(view.row?.name ?? "").length).toBe(44);
    expect(view.row?.detail.endsWith(" · image")).toBe(true);
  });

  test("names come from the address: an image's file, a link's address, a page's title", () => {
    expect(
      describeTarget("image", { srcUrl: "https://e.example/p/caf%C3%A9.jpg?w=2" }, "t").name,
    ).toBe("café.jpg");
    expect(describeTarget("image", { srcUrl: "https://e.example/p/%E0%A4%A.jpg" }, "t").name).toBe(
      "%E0%A4%A.jpg",
    );
    expect(
      describeTarget("link", { linkUrl: "https://e.example/a?b=1", pageUrl: IMAGE.pageUrl }, "t"),
    ).toEqual({
      name: "e.example/a?b=1",
      site: "journal.example.org",
      address: "https://e.example/a?b=1",
    });
    expect(describeTarget("page", { pageUrl: "https://user:pw@e.example/" }, undefined)).toEqual({
      name: "e.example",
      site: "e.example",
      address: "https://e.example/",
    });
  });

  test("malformed session storage counts as nothing", () => {
    expect(readSession({ [SESSION.last]: { id: 1 }, [SESSION.connection]: "maybe" })).toEqual({
      last: undefined,
      connection: undefined,
    });
  });
});

describe("the badge over time", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function setup() {
    const shown: [number, string][] = [];
    const start = Date.now();
    const indicator = new Indicator(async (text) => {
      shown.push([Date.now() - start, text]);
    });
    return { shown, indicator };
  }

  test("nothing, then … from three seconds, then the check for about two seconds", async () => {
    const { shown, indicator } = setup();
    const t = indicator.begin(true);
    await vi.advanceTimersByTimeAsync(SAVING_AFTER_MS - 1);
    expect(shown).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(shown).toEqual([[SAVING_AFTER_MS, SAVING]]);
    await vi.advanceTimersByTimeAsync(2000);
    await indicator.show(t, { kind: "saved", queued: false });
    await vi.advanceTimersByTimeAsync(CHECK_MS);
    expect(shown.map(([, text]) => text)).toEqual([SAVING, CHECK, ""]);
    expect(shown[2]?.[0]).toBe(SAVING_AFTER_MS + 2000 + CHECK_MS);
  });

  test("a quick answer never shows …, and a status check never does", async () => {
    const { shown, indicator } = setup();
    const t = indicator.begin(true);
    await indicator.show(t, { kind: "saved", queued: false });
    indicator.begin();
    await vi.advanceTimersByTimeAsync(REPLY_TIMEOUT_MS);
    expect(shown.map(([, text]) => text)).toEqual([CHECK, ""]);
  });

  test("! stays until the next save, or until the popup opens", async () => {
    const { shown, indicator } = setup();
    await indicator.show(indicator.begin(true), { kind: "problem", reason: "timeout" });
    await vi.advanceTimersByTimeAsync(60_000);
    indicator.begin(true);
    await vi.advanceTimersByTimeAsync(SAVING_AFTER_MS);
    expect(shown.map(([, text]) => text)).toEqual([PROBLEM, SAVING]);

    const second = setup();
    await second.indicator.show(second.indicator.begin(true), {
      kind: "problem",
      reason: "unknown",
    });
    await second.indicator.acknowledge("");
    expect(second.shown.map(([, text]) => text)).toEqual([PROBLEM]);
    await second.indicator.acknowledge(PROBLEM);
    expect(second.shown.map(([, text]) => text)).toEqual([PROBLEM, ""]);
  });

  test("an older save still waiting never hides a later result with …", async () => {
    const { shown, indicator } = setup();
    indicator.begin(true);
    await vi.advanceTimersByTimeAsync(1000);
    await indicator.show(indicator.begin(true), { kind: "problem", reason: "unknown" });
    await vi.advanceTimersByTimeAsync(SAVING_AFTER_MS);
    expect(shown.map(([, text]) => text)).toEqual([PROBLEM]);
  });

  test("a … left by a stopped worker is cleared on start", async () => {
    const { shown, indicator } = setup();
    await indicator.clearStaleCheck(SAVING);
    expect(shown.map(([, text]) => text)).toEqual([""]);
  });
});

describe("the build", () => {
  const icons = Object.fromEntries(ICON_SIZES.map((s) => [s, `icon/${s}.png`]));
  const png = Object.fromEntries(ICON_SIZES.map((s) => [`icon/${s}.png`, "PNG"]));
  const action = { default_popup: "popup.html", default_icon: icons };
  const prod = {
    permissions: [...PERMISSIONS],
    optional_permissions: [...OPTIONAL_PERMISSIONS],
    icons,
    action,
  };
  test("no popup, or local or sync storage, fails it", () => {
    expect(checkProductionBuild({ ...prod, action: { default_icon: icons } }, png)).toHaveLength(1);
    expect(
      checkProductionBuild(prod, { "popup.js": "chrome.storage.local.set()", ...png }),
    ).toHaveLength(1);
    expect(
      checkProductionBuild(prod, { "a.js": "chrome.storage.sync.get()", ...png }),
    ).toHaveLength(1);
    expect(
      checkProductionBuild(prod, { "a.js": "chrome.storage.managed.get()", ...png }),
    ).toHaveLength(1);
  });
});
