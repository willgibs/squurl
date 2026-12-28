import { readFileSync } from "node:fs";
import { ItemsAddParams, RequestEnvelope } from "@squurl/api";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  checkProductionBuild,
  extensionIdFromKey,
  ICON_SIZES,
  OPTIONAL_PERMISSIONS,
  PERMISSIONS,
  pemBody,
} from "./build-check.ts";
import { CHECK_MS, Indicator } from "./indicator.ts";
import { outcome } from "./last-save.ts";
import { REASON_LINES, REASONS } from "./popup-view.ts";
import {
  buildSave,
  cleanTitle,
  cleanUrl,
  MAX_TITLE_CODE_POINTS,
  MAX_URL_LENGTH,
  nextRequestId,
} from "./request.ts";
import {
  askStatus,
  checkStatus,
  HOST_NAME,
  REPLY_TIMEOUT_MS,
  save,
  withExtensionVersion,
} from "./save.ts";
import {
  appVersionFromStatus,
  badgeFor,
  CHECK,
  PROBLEM,
  stateFromSave,
  stateFromStatus,
  TITLES,
} from "./state.ts";

/** A fake native port: records what was sent and answers with a canned reply or error. */
function fakePort(reply: unknown) {
  const sent: unknown[] = [];
  const send = async (message: unknown) => {
    sent.push(message);
    if (reply instanceof Error) throw reply;
    return typeof reply === "function" ? (reply as (m: unknown) => unknown)(message) : reply;
  };
  return { sent, send };
}

const page = "https://example.com/work?x=1";
const valid = (request: unknown) =>
  RequestEnvelope.safeParse(request).success &&
  ItemsAddParams.safeParse((request as { params: unknown }).params).success;

describe("building requests", () => {
  test("an image is a url input that expects media, with the page as its source", () => {
    const built = buildSave(
      "image",
      { srcUrl: "https://cdn.example.com/a.png", pageUrl: page },
      "Work — Example",
    );
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.request.command).toBe("items.add");
    expect(built.request.params.inputs).toEqual([
      {
        kind: "url",
        url: "https://cdn.example.com/a.png",
        expect: "media",
        sourceUrl: page,
        sourceTitle: "Work — Example",
      },
    ]);
    // Links and pages stay links: nothing is downloaded for them.
    for (const kind of ["link", "page"] as const) {
      const other = buildSave(kind, { linkUrl: page, pageUrl: page }, "t");
      expect(other.ok && "expect" in (other.request.params.inputs[0] ?? {})).toBe(false);
    }
  });

  // Since contract 0.5.0 a link item keeps its own address in `url`, so the page it was found on
  // goes as its source, as an image's does. The page's title names the page, never the link.
  test("a link is sent with the page it was found on as its source, and no title", () => {
    const link = buildSave("link", { linkUrl: "https://a.test/x", pageUrl: page }, "Page title");
    expect(link.ok && link.request.params.inputs[0]).toEqual({
      kind: "url",
      url: "https://a.test/x",
      sourceUrl: page,
      sourceTitle: "Page title",
    });
    // An unusable page address is left out; the link is still saved.
    const alone = buildSave("link", { linkUrl: "https://a.test/x", pageUrl: "file:///x" }, "T");
    expect(alone.ok && alone.request.params.inputs[0]).toEqual({
      kind: "url",
      url: "https://a.test/x",
    });
  });

  test("a page saves its own address and title, with itself as the source", () => {
    const pg = buildSave("page", { pageUrl: page }, "T");
    expect(pg.ok && pg.request.params.inputs[0]).toEqual({
      kind: "url",
      url: page,
      title: "T",
      sourceUrl: page,
      sourceTitle: "T",
    });
    // Without an activeTab grant Chrome gives no tab title: the save goes without one.
    const untitled = buildSave("page", { pageUrl: page }, undefined);
    expect(untitled.ok && untitled.request.params.inputs[0]).toEqual({
      kind: "url",
      url: page,
      sourceUrl: page,
    });
  });

  test("the page title is the source title of every save, cleaned and capped", () => {
    const hostile = `\u202E${"😀".repeat(600)}\n`;
    for (const kind of ["image", "link", "page"] as const) {
      const built = buildSave(kind, { srcUrl: page, linkUrl: page, pageUrl: page }, hostile);
      const input = built.ok ? built.request.params.inputs[0] : undefined;
      expect(Array.from(input?.sourceTitle ?? "")).toHaveLength(MAX_TITLE_CODE_POINTS);
      expect(input?.sourceTitle?.startsWith("😀")).toBe(true);
      expect(input !== undefined && "title" in input).toBe(kind === "page");
    }
  });

  test("every built request passes the real Core API schemas, odd addresses included", () => {
    const odd = [
      page,
      "https://例え.テスト/パス?q=値#フラグメント",
      "http://[::1]:8080/a b",
      "https://example.com/\u202Egnp.exe",
      "HTTPS://EXAMPLE.COM:443/%zz",
      "https://user:secret@example.com/x",
      "http://192.168.1.1/",
      `https://example.com/${"é".repeat(600)}`,
    ];
    for (const url of odd) {
      for (const kind of ["image", "link", "page"] as const) {
        const built = buildSave(kind, { srcUrl: url, linkUrl: url, pageUrl: url }, "x".repeat(900));
        expect(built.ok, url).toBe(true);
        expect(built.ok && valid(built.request), url).toBe(true);
      }
    }
  });

  test("only http and https are saved", () => {
    for (const bad of [
      "javascript:alert(1)",
      "JaVaScRiPt:alert(1)",
      " javascript:alert(1)",
      "data:image/png;base64,AAAA",
      "blob:https://example.com/1",
      "file:///etc/passwd",
      "chrome://settings",
      "chrome-extension://abc/x.html",
      "filesystem:https://example.com/temporary/a.png",
      "about:blank",
      "ftp://example.com/a",
      "https://",
      "not a url",
      "",
      undefined,
      42,
      { toString: () => "https://example.com/" },
    ]) {
      expect(cleanUrl(bad)).toEqual({ error: "unsupported_url" });
    }
    expect(
      buildSave("image", { srcUrl: "data:image/png;base64,AAAA", pageUrl: page }, "t"),
    ).toEqual({ ok: false, reason: "unsupported_url" });
  });

  test("credentials in an address are removed", () => {
    expect(cleanUrl("https://user:secret@example.com/x")).toEqual({
      url: "https://example.com/x",
    });
  });

  test("an unusable page address only drops the source", () => {
    const built = buildSave(
      "image",
      { srcUrl: "https://a.test/i.png", pageUrl: "chrome://newtab" },
      "t",
    );
    expect(built.ok && built.request.params.inputs[0]).toEqual({
      kind: "url",
      url: "https://a.test/i.png",
      expect: "media",
    });
  });

  test("URLs over the limit are refused, never cut", () => {
    const long = `https://example.com/${"a".repeat(MAX_URL_LENGTH)}`;
    expect(cleanUrl(long)).toEqual({ error: "url_too_long" });
    expect(cleanUrl(`https://example.com/${"a".repeat(1_000_000)}`)).toEqual({
      error: "url_too_long",
    });
    // Short before parsing, too long once percent-encoded.
    expect(cleanUrl(`https://example.com/${"é".repeat(1500)}`)).toEqual({
      error: "url_too_long",
    });
    expect(buildSave("page", { pageUrl: long }, "t")).toEqual({
      ok: false,
      reason: "url_too_long",
    });
  });

  test("titles are plain text, capped at 500 code points", () => {
    expect(cleanTitle("a\u0000b\nc\u202Ed\u2028e\u2066f")).toBe("a b c d e f");
    expect(cleanTitle("   ")).toBeUndefined();
    expect(cleanTitle({ toString: () => "x" })).toBeUndefined();
    const emoji = "😀".repeat(600);
    expect(Array.from(cleanTitle(emoji) ?? "")).toHaveLength(MAX_TITLE_CODE_POINTS);
    // Family emoji keep their joiners.
    expect(cleanTitle("👨\u200D👩\u200D👧")).toBe("👨\u200D👩\u200D👧");
  });

  test("lone surrogates and huge titles are handled", () => {
    expect(cleanTitle("a\uD800b\uDC00c")).toBe("a b c");
    const huge = `${"x".repeat(5_000_000)}`;
    expect(Array.from(cleanTitle(huge) ?? "")).toHaveLength(MAX_TITLE_CODE_POINTS);
    // The cut never splits a surrogate pair.
    const title = cleanTitle(`${"a".repeat(499)}😀😀`) ?? "";
    expect(Array.from(title)).toHaveLength(MAX_TITLE_CODE_POINTS);
    expect(title.endsWith("😀")).toBe(true);
    const built = buildSave("page", { pageUrl: page }, "\uD800".repeat(2000));
    expect(built.ok && valid(built.request)).toBe(true);
  });

  test("a hostile title stays a string in one field", () => {
    const built = buildSave("page", { pageUrl: page }, '"},"command":"items.remove","x":{"');
    expect(built.ok && Object.keys(built.request)).toEqual(["v", "id", "command", "params"]);
    expect(built.ok && built.request.command).toBe("items.add");
  });

  test("request ids are 1 to 64 characters and unique", () => {
    const ids = new Set(Array.from({ length: 1000 }, () => nextRequestId()));
    expect(ids.size).toBe(1000);
    for (const id of ids) expect(id.length).toBeLessThanOrEqual(64);
  });
});

describe("state mapping", () => {
  const id = "x-1";
  const ok = (outcome: unknown) => ({ status: "ok", id, result: { outcomes: [outcome] } });
  const err = (code: string, reason?: string, rid: string | null = id) => ({
    status: "error",
    id: rid,
    error: { code, message: "ignored", ...(reason ? { details: { reason } } : {}) },
  });
  const problem = (reason: string) => ({ kind: "problem", reason });

  test("added and duplicate are saved", () => {
    const saved = { kind: "saved", queued: false };
    expect(stateFromSave(ok({ status: "added", index: 0, id: "itm_1" }), id)).toEqual(saved);
    // An app from before contract 1.1.0 does not say where it is.
    expect(stateFromSave(ok({ status: "duplicate", index: 0, id: "itm_1" }), id)).toEqual({
      ...saved,
      there: true,
    });
  });

  test("queued is saved, to be added when the app opens", () => {
    expect(stateFromSave({ host: "queued", id, entry: "01J" }, id)).toEqual({
      kind: "saved",
      queued: true,
    });
    // The app is open and its library is on a disk that is away.
    const away = stateFromSave({ host: "queued", id, entry: "01J", why: "disk_away" }, id);
    expect(away).toEqual({ kind: "saved", queued: true, away: true });
    expect(badgeFor(away).title).toBe("Saved. Squurl will add it when its library is back.");
    // About to open at another place, it is no more than busy.
    const moving = stateFromSave({ host: "queued", id, entry: "01J", why: "moving" }, id);
    expect(moving).toEqual({ kind: "saved", queued: true });
    expect(badgeFor(moving).title).toBe("Saved. Squurl will add it as soon as it can.");
    // It is on the disk, and that is the end of it here: nothing is asked again, or given up.
    expect(outcome(moving)).toMatchObject({ phase: "queued" });
    expect(stateFromSave({ host: "queued", id: "other", entry: "01J" }, id)).toEqual(
      problem("bad_reply"),
    );
    expect(stateFromSave({ host: "queued", id }, id)).toEqual(problem("bad_reply"));
  });

  test("errors", () => {
    expect(stateFromSave(err("APP_NOT_RUNNING"), id)).toEqual(problem("app_not_running"));
    expect(stateFromSave(err("APP_NOT_RUNNING", "spool_full"), id)).toEqual(problem("spool_full"));
    expect(stateFromSave(err("APP_NOT_RUNNING", "spool_unwritable"), id)).toEqual(
      problem("spool_full"),
    );
    expect(stateFromSave(err("APP_NOT_RUNNING", "not_paired"), id)).toEqual(
      problem("app_not_running"),
    );
    expect(stateFromSave(err("ACCESS_DENIED", "not_paired"), id)).toEqual(problem("not_paired"));
    expect(stateFromSave(err("ACCESS_DENIED", "revoked"), id)).toEqual(problem("revoked"));
    expect(stateFromSave(err("ACCESS_DENIED", "spool_full"), id)).toEqual(problem("refused"));
    expect(stateFromSave(err("ACCESS_DENIED", "paused"), id)).toEqual(problem("refused"));
    expect(stateFromSave(err("NOT_A_CODE"), id)).toEqual(problem("unknown"));
    expect(stateFromSave(err("toString"), id)).toEqual(problem("unknown"));
    expect(stateFromSave(err("SCOPE_DENIED", "command_not_allowed"), id)).toEqual(
      problem("refused"),
    );
    expect(stateFromSave(err("INVALID", "too_large", null), id)).toEqual(problem("unknown"));
    expect(stateFromSave(ok({ status: "failed", index: 0, error: {} }), id)).toEqual(
      problem("unknown"),
    );
  });

  test("a failed download: refused or permanent says so, retryable says try again", () => {
    const fetchFailed = (reason: string, retryable?: boolean) =>
      ok({
        status: "failed",
        index: 0,
        error: {
          code: "FETCH_FAILED",
          message: "ignored",
          ...(retryable === undefined ? {} : { retryable }),
          details: { reason },
        },
      });
    for (const reason of ["blocked_address", "http_status", "too_many_redirects", "unreachable"]) {
      const state = stateFromSave(fetchFailed(reason), id);
      expect(state, reason).toEqual(problem("not_fetchable"));
      expect(badgeFor(state).title).toBe("Could not save this address.");
    }
    // Two say more, since what a person can do differs.
    expect(stateFromSave(fetchFailed("too_large"), id)).toEqual(problem("file_too_large"));
    expect(stateFromSave(fetchFailed("not_media"), id)).toEqual(problem("not_media"));
    // A refused address stays refused even if a reply claims otherwise about other fields.
    expect(stateFromSave(fetchFailed("blocked_address", false), id)).toEqual(
      problem("not_fetchable"),
    );
    for (const reason of ["unreachable", "timed_out", "http_status"]) {
      const state = stateFromSave(fetchFailed(reason, true), id);
      expect(state, reason).toEqual(problem("fetch_failed"));
      expect(badgeFor(state).title).toBe("Could not save. Try again.");
    }
    // Only a literal true counts as retryable.
    expect(stateFromSave(fetchFailed("timed_out", "yes" as never), id)).toEqual(
      problem("not_fetchable"),
    );
  });

  test("malformed or mismatched replies are failures, never trusted", () => {
    for (const bad of [
      null,
      undefined,
      3,
      "ok",
      [],
      {},
      { status: "ok" },
      { status: "ok", id, result: {} },
      { status: "ok", id: "zzz", result: { outcomes: [] } },
      { status: "ok", id, result: { outcomes: [] } },
      {
        status: "ok",
        id,
        result: { outcomes: [{ status: "added" }, { status: "added" }] },
      },
      ok({ status: 42 }),
      ok(null),
      { status: "error", id, error: "x" },
      err("INVALID", undefined, "other"),
      JSON.parse('{"__proto__":{"status":"ok"}}'),
      { __proto__: { status: "ok" } },
    ]) {
      expect(stateFromSave(bad, id)).toEqual(problem("bad_reply"));
    }
  });

  test("a reason that is an Object.prototype key is not looked up", () => {
    expect(stateFromSave(err("ACCESS_DENIED", "constructor"), id)).toEqual(problem("refused"));
    expect(stateFromSave(err("APP_NOT_RUNNING", "__proto__"), id)).toEqual(
      problem("app_not_running"),
    );
  });

  test("status replies: at rest whether the app is open or closed", () => {
    expect(stateFromStatus({ host: "status", app: "running", paired: true })).toEqual({
      kind: "idle",
    });
    expect(stateFromStatus({ host: "status", app: "closed", paired: true, spooled: 3 })).toEqual({
      kind: "idle",
    });
    expect(stateFromStatus({ host: "status", app: "running", paired: false })).toEqual(
      problem("not_paired"),
    );
    expect(stateFromStatus({ host: "status", app: "??", paired: true })).toEqual(
      problem("bad_reply"),
    );
    expect(stateFromStatus({ host: "nope" })).toEqual(problem("bad_reply"));
  });

  test("the badge: nothing at rest, a check after a save, ! for a problem", () => {
    expect(badgeFor({ kind: "idle" })).toEqual({ text: "", title: TITLES.idle });
    expect(badgeFor({ kind: "saved", queued: false })).toEqual({
      text: CHECK,
      title: "Saved to Squurl",
    });
    expect(badgeFor({ kind: "saved", queued: true })).toEqual({
      text: CHECK,
      title: "Saved. Squurl will add it as soon as it can.",
    });
    expect(badgeFor({ kind: "problem", reason: "not_installed" })).toEqual({
      text: PROBLEM,
      title: "Squurl is not installed, or has not been opened yet",
    });
    expect(badgeFor({ kind: "problem", reason: "unknown" })).toEqual({
      text: PROBLEM,
      title: "Could not save. Try again.",
    });
  });
});

describe("saving through a fake port", () => {
  test("sends exactly one items.add to the host and reports saved", async () => {
    const port = fakePort((m: unknown) => ({
      status: "ok",
      id: (m as { id: string }).id,
      result: { outcomes: [{ status: "added", index: 0, id: "itm_1" }] },
    }));
    const state = await save(port.send, "page", { pageUrl: page }, "T");
    expect(state).toEqual({ kind: "saved", queued: false });
    expect(port.sent).toHaveLength(1);
    expect(port.sent[0]).toMatchObject({ command: "items.add" });
    expect(HOST_NAME).toBe("com.squurl.host");
  });

  test("an unsaveable address never reaches the port", async () => {
    const port = fakePort({});
    expect(await save(port.send, "image", { srcUrl: "data:,x", pageUrl: page }, "T")).toEqual({
      kind: "problem",
      reason: "unsupported_url",
    });
    expect(port.sent).toHaveLength(0);
  });

  test("host not installed, crashed, or throwing synchronously", async () => {
    const notFound = new Error("Specified native messaging host not found.");
    expect(await save(fakePort(notFound).send, "page", { pageUrl: page }, "T")).toEqual({
      kind: "problem",
      reason: "not_installed",
    });
    const forbidden = new Error("Access to the specified native messaging host is forbidden.");
    expect((await checkStatus(fakePort(forbidden).send)).kind).toBe("problem");
    expect(await checkStatus(fakePort(new Error("Native host has exited.")).send)).toEqual({
      kind: "problem",
      reason: "unknown",
    });
    const throws = () => {
      throw new Error("Error when communicating with the native messaging host.");
    };
    expect(await save(throws, "page", { pageUrl: page }, "T")).toEqual({
      kind: "problem",
      reason: "unknown",
    });
  });

  test("status asks the host and maps the answer", async () => {
    const port = fakePort({ host: "status", app: "closed", paired: true, spooled: 0 });
    expect(await checkStatus(port.send)).toEqual({ kind: "idle" });
    expect(port.sent).toEqual([{ host: "status" }]);
  });

  describe("a host that never answers", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    test("times out into a problem instead of hanging", async () => {
      const silent = () => new Promise<unknown>(() => undefined);
      const pending = save(silent, "page", { pageUrl: page }, "T");
      await vi.advanceTimersByTimeAsync(REPLY_TIMEOUT_MS);
      expect(await pending).toEqual({ kind: "problem", reason: "timeout" });
      const status = checkStatus(silent);
      await vi.advanceTimersByTimeAsync(REPLY_TIMEOUT_MS);
      expect(await status).toEqual({ kind: "problem", reason: "timeout" });
    });
  });
});

describe("the indicator", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function setup() {
    const shown: string[] = [];
    const indicator = new Indicator(async (text) => {
      shown.push(text);
    });
    return { shown, indicator };
  }
  const saved = { kind: "saved", queued: false } as const;
  const failed = { kind: "problem", reason: "unknown" } as const;

  test("the check mark goes back to rest after about two seconds", async () => {
    const { shown, indicator } = setup();
    await indicator.show(indicator.begin(), saved);
    expect(shown).toEqual([CHECK]);
    await vi.advanceTimersByTimeAsync(CHECK_MS);
    expect(shown).toEqual([CHECK, ""]);
  });

  test("a problem stays", async () => {
    const { shown, indicator } = setup();
    await indicator.show(indicator.begin(), failed);
    await vi.advanceTimersByTimeAsync(CHECK_MS * 10);
    expect(shown).toEqual([PROBLEM]);
  });

  test("an earlier save's success never hides a later failure", async () => {
    const { shown, indicator } = setup();
    const a = indicator.begin();
    const b = indicator.begin();
    await indicator.show(b, failed);
    await indicator.show(a, saved);
    expect(shown).toEqual([PROBLEM]);
  });

  test("a failure that arrives late still shows, and outlives an earlier check mark", async () => {
    const { shown, indicator } = setup();
    const a = indicator.begin();
    const b = indicator.begin();
    await indicator.show(b, saved);
    await indicator.show(a, failed);
    await vi.advanceTimersByTimeAsync(CHECK_MS);
    expect(shown).toEqual([CHECK, PROBLEM]);
  });

  test("a later save or status check clears a problem", async () => {
    const { shown, indicator } = setup();
    await indicator.show(indicator.begin(), failed);
    await indicator.show(indicator.begin(), { kind: "idle" });
    expect(shown).toEqual([PROBLEM, ""]);
  });

  test("a stale check mark from a stopped worker is cleared on start", async () => {
    const { shown, indicator } = setup();
    await indicator.clearStaleCheck(PROBLEM);
    await indicator.clearStaleCheck("");
    expect(shown).toEqual([]);
    await indicator.clearStaleCheck(CHECK);
    expect(shown).toEqual([""]);
  });

  test("a stale-check clear never overrides something already shown", async () => {
    const { shown, indicator } = setup();
    await indicator.show(indicator.begin(), saved);
    await indicator.clearStaleCheck(CHECK);
    expect(shown).toEqual([CHECK]);
  });
});

describe("the build", () => {
  const icons = Object.fromEntries(ICON_SIZES.map((s) => [s, `icon/${s}.png`]));
  const iconFiles = Object.fromEntries(ICON_SIZES.map((s) => [`icon/${s}.png`, "PNG"]));
  const prod = {
    manifest_version: 3,
    name: "Squurl",
    permissions: [...PERMISSIONS],
    optional_permissions: [...OPTIONAL_PERMISSIONS],
    icons,
    action: { default_popup: "popup.html", default_icon: icons },
  };

  test("a clean production build passes", () => {
    expect(
      checkProductionBuild(prod, { "background.js": "var background=1", ...iconFiles }),
    ).toEqual([]);
  });

  test("a missing icon size, or a listed icon not in the build, fails it", () => {
    const { "48": _gone, ...three } = icons;
    expect(checkProductionBuild({ ...prod, icons: three }, iconFiles)).toEqual([
      "icons has no 48 px icon",
    ]);
    const { "icon/128.png": _missing, ...fewer } = iconFiles;
    expect(checkProductionBuild(prod, fewer)).toEqual([
      "icons lists icon/128.png, which is not in the build",
      "action.default_icon lists icon/128.png, which is not in the build",
    ]);
    expect(
      checkProductionBuild({ ...prod, action: { default_popup: "popup.html" } }, iconFiles),
    ).toHaveLength(4);
  });

  test("the e2e test hook, a key or extra permissions fail it", () => {
    expect(
      checkProductionBuild(prod, { "background.js": 'x["__squurlTestSave"]=1', ...iconFiles }),
    ).toHaveLength(1);
    expect(checkProductionBuild({ ...prod, key: "MIIB" }, iconFiles)).toHaveLength(1);
    expect(
      checkProductionBuild({ ...prod, permissions: [...PERMISSIONS, "tabs"] }, iconFiles),
    ).toHaveLength(1);
    for (const key of [
      "host_permissions",
      "content_scripts",
      "externally_connectable",
      "web_accessible_resources",
      "optional_host_permissions",
    ]) {
      expect(checkProductionBuild({ ...prod, [key]: [] }, iconFiles)).toHaveLength(1);
    }
  });

  test("the development key pins the documented extension id", () => {
    const pem = readFileSync(new URL("../dev-public-key.txt", import.meta.url), "utf8");
    expect(pem).not.toMatch(/PRIVATE/);
    expect(extensionIdFromKey(pemBody(pem))).toBe("kgeiakilgojlhohfecjofdodmhpgbmaf");
  });
});

describe("versions between the extension and the app", () => {
  const id = "v-1";
  const err = (code: string, reason?: string) => ({
    status: "error",
    id,
    error: { code, message: "m", ...(reason ? { details: { reason } } : {}) },
  });

  test("every message carries the extension's version; a request stays a valid envelope", async () => {
    const port = fakePort((m: unknown) =>
      (m as { host?: string }).host === "status"
        ? { host: "status", app: "running", paired: true, spooled: 0 }
        : {
            status: "ok",
            id: (m as { id: string }).id,
            result: { outcomes: [{ status: "added" }] },
          },
    );
    const send = withExtensionVersion(port.send, "1.2.3");
    await askStatus(send);
    await save(send, "page", { pageUrl: page }, "T");
    expect(port.sent[0]).toEqual({ host: "status", extensionVersion: "1.2.3" });
    const request = port.sent[1] as Record<string, unknown>;
    expect(request["extensionVersion"]).toBe("1.2.3");
    expect(request["command"]).toBe("items.add");
    expect(RequestEnvelope.safeParse(request).success).toBe(true);
  });

  test("the app's version is learned from status; a reply without it is an unknown version", async () => {
    const base = { host: "status", app: "running", paired: true, spooled: 0 };
    const known = await askStatus(fakePort({ ...base, appVersion: "1.4.0" }).send);
    expect(known).toEqual({
      state: { kind: "idle" },
      connection: "connected",
      appVersion: "1.4.0",
      waiting: 0,
    });
    const older = await askStatus(fakePort(base).send);
    expect(older).toEqual({
      state: { kind: "idle" },
      connection: "connected",
      appVersion: undefined,
      waiting: 0,
    });
    for (const written of ["0.9", "1.0", "1.4", "1.0.1", "1.4.0"]) {
      expect(appVersionFromStatus({ ...base, appVersion: written })).toBe(written);
    }
    const odds = [7, "", "1", "1.2.3.4", "1.", ".4", "1.4.0<b>", " 1.4", "1.4\n", "12345.0"];
    for (const odd of [...odds, null, { v: 1 }]) {
      expect(appVersionFromStatus({ ...base, appVersion: odd })).toBeUndefined();
      expect(stateFromStatus({ ...base, appVersion: odd })).toEqual({ kind: "idle" });
    }
  });

  test("an app without the command, and an app too new for this extension, each say what to do", () => {
    const missing = stateFromSave(err("UNKNOWN_COMMAND"), id);
    expect(missing).toEqual({ kind: "problem", reason: "app_too_old" });
    expect(REASON_LINES[REASONS.app_too_old as keyof typeof REASON_LINES]).toBe(
      "Update Squurl to use this.",
    );
    const old = stateFromSave(err("INVALID", "extension_too_old"), id);
    expect(old).toEqual({ kind: "problem", reason: "extension_too_old" });
    expect(REASON_LINES[REASONS.extension_too_old as keyof typeof REASON_LINES]).toBe(
      "Update the Squurl extension to keep saving.",
    );
    // An outcome status 1.0 did not have comes from a newer app.
    expect(
      stateFromSave(
        { status: "ok", id, result: { outcomes: [{ status: "postponed", index: 0 }] } },
        id,
      ),
    ).toEqual({
      kind: "problem",
      reason: "extension_too_old",
    });
    expect(stateFromSave(err("INVALID", "too_large"), id)).toEqual({
      kind: "problem",
      reason: "unknown",
    });
  });
});
