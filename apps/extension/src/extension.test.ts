import { ItemsAddParams, RequestEnvelope } from "@squurl/api";
import { describe, expect, test } from "vitest";
import {
  buildSave,
  cleanTitle,
  cleanUrl,
  MAX_TITLE_CODE_POINTS,
  MAX_URL_LENGTH,
  nextRequestId,
} from "./request.ts";
import { checkStatus, HOST_NAME, save } from "./save.ts";
import { badgeFor, stateFromSave, stateFromStatus } from "./state.ts";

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

describe("building requests", () => {
  test("an image is a url input with the page as its source", () => {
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
        sourceUrl: page,
        sourceTitle: "Work — Example",
      },
    ]);
  });

  test("a link and a page", () => {
    const link = buildSave("link", { linkUrl: "https://a.test/x", pageUrl: page }, "T");
    expect(link.ok && link.request.params.inputs[0]).toMatchObject({
      url: "https://a.test/x",
      sourceUrl: page,
    });
    const pg = buildSave("page", { pageUrl: page }, "T");
    expect(pg.ok && pg.request.params.inputs[0]).toEqual({ kind: "url", url: page, title: "T" });
  });

  test("every built request passes the real Core API schemas", () => {
    for (const kind of ["image", "link", "page"] as const) {
      const built = buildSave(
        kind,
        { srcUrl: page, linkUrl: page, pageUrl: page },
        "x".repeat(900),
      );
      expect(built.ok).toBe(true);
      if (!built.ok) continue;
      expect(RequestEnvelope.safeParse(built.request).success).toBe(true);
      expect(ItemsAddParams.safeParse(built.request.params).success).toBe(true);
    }
  });

  test("only http and https are saved", () => {
    for (const bad of [
      "javascript:alert(1)",
      "data:image/png;base64,AAAA",
      "blob:https://example.com/1",
      "file:///etc/passwd",
      "chrome://settings",
      "ftp://example.com/a",
      "not a url",
      "",
      undefined,
      42,
    ]) {
      expect(cleanUrl(bad)).toEqual({ error: "unsupported_url" });
    }
    expect(
      buildSave("image", { srcUrl: "data:image/png;base64,AAAA", pageUrl: page }, "t"),
    ).toEqual({
      ok: false,
      reason: "unsupported_url",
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
    });
  });

  test("URLs over the limit are refused, never cut", () => {
    const long = `https://example.com/${"a".repeat(MAX_URL_LENGTH)}`;
    expect(cleanUrl(long)).toEqual({ error: "url_too_long" });
    expect(buildSave("page", { pageUrl: long }, "t")).toEqual({
      ok: false,
      reason: "url_too_long",
    });
  });

  test("titles are plain text, capped at 500 code points", () => {
    expect(cleanTitle("a\u0000b\nc‮d")).toBe("a b c d");
    expect(cleanTitle("   ")).toBeUndefined();
    expect(cleanTitle({ toString: () => "x" })).toBeUndefined();
    const emoji = "😀".repeat(600);
    expect(Array.from(cleanTitle(emoji) ?? "")).toHaveLength(MAX_TITLE_CODE_POINTS);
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

  test("added and duplicate are connected", () => {
    expect(stateFromSave(ok({ status: "added", index: 0, id: "itm_1" }), id)).toEqual({
      kind: "connected",
      last: "saved",
    });
    expect(stateFromSave(ok({ status: "duplicate", index: 0, id: "itm_1" }), id)).toEqual({
      kind: "connected",
      last: "duplicate",
    });
  });

  test("queued means the app is closed", () => {
    expect(stateFromSave({ host: "queued", id, entry: "01J" }, id)).toEqual({
      kind: "closed",
      queued: true,
    });
    expect(stateFromSave({ host: "queued", id: "other", entry: "01J" }, id).kind).toBe("failed");
  });

  test("errors", () => {
    expect(stateFromSave(err("APP_NOT_RUNNING"), id)).toEqual({ kind: "closed", queued: false });
    expect(stateFromSave(err("APP_NOT_RUNNING", "spool_full"), id)).toEqual({
      kind: "failed",
      reason: "spool_full",
    });
    expect(stateFromSave(err("ACCESS_DENIED", "not_paired"), id)).toEqual({
      kind: "failed",
      reason: "not_paired",
    });
    expect(stateFromSave(err("ACCESS_DENIED", "revoked"), id)).toEqual({
      kind: "failed",
      reason: "revoked",
    });
    expect(stateFromSave(err("INVALID", undefined, null), id)).toEqual({
      kind: "failed",
      reason: "unknown",
    });
    expect(stateFromSave(ok({ status: "failed", index: 0, error: {} }), id)).toEqual({
      kind: "failed",
      reason: "unknown",
    });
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
      ok({ status: "weird" }),
      ok(null),
      { status: "error", id, error: "x" },
      err("INVALID", undefined, "other"),
      { __proto__: { status: "ok" } },
    ]) {
      expect(stateFromSave(bad, id)).toEqual({ kind: "failed", reason: "bad_reply" });
    }
  });

  test("a reason that is an Object.prototype key is not looked up", () => {
    expect(stateFromSave(err("ACCESS_DENIED", "constructor"), id)).toEqual({
      kind: "failed",
      reason: "refused",
    });
  });

  test("status replies", () => {
    expect(stateFromStatus({ host: "status", app: "running", paired: true })).toEqual({
      kind: "connected",
    });
    expect(stateFromStatus({ host: "status", app: "closed", paired: true, spooled: 3 })).toEqual({
      kind: "closed",
      queued: false,
    });
    expect(stateFromStatus({ host: "status", app: "running", paired: false })).toEqual({
      kind: "failed",
      reason: "not_paired",
    });
    expect(stateFromStatus({ host: "status", app: "??", paired: true }).kind).toBe("failed");
    expect(stateFromStatus({ host: "nope" }).kind).toBe("failed");
  });

  test("each state has short, plain badge text", () => {
    const states = [
      { kind: "connected" },
      { kind: "closed", queued: true },
      { kind: "no_host" },
      { kind: "failed", reason: "unknown" },
    ] as const;
    const texts = states.map((s) => badgeFor(s).text);
    expect(new Set(texts).size).toBe(4);
    for (const t of texts) expect(t.length).toBeLessThanOrEqual(4);
  });
});

describe("saving through a fake port", () => {
  test("sends exactly one items.add to the host and reports connected", async () => {
    const port = fakePort((m: unknown) => ({
      status: "ok",
      id: (m as { id: string }).id,
      result: { outcomes: [{ status: "added", index: 0, id: "itm_1" }] },
    }));
    const state = await save(port.send, "page", { pageUrl: page }, "T");
    expect(state).toEqual({ kind: "connected", last: "saved" });
    expect(port.sent).toHaveLength(1);
    expect(port.sent[0]).toMatchObject({ command: "items.add" });
    expect(HOST_NAME).toBe("com.squurl.host");
  });

  test("an unsaveable address never reaches the port", async () => {
    const port = fakePort({});
    expect(await save(port.send, "image", { srcUrl: "data:,x", pageUrl: page }, "T")).toEqual({
      kind: "failed",
      reason: "unsupported_url",
    });
    expect(port.sent).toHaveLength(0);
  });

  test("host not installed and other transport failures", async () => {
    expect(
      (
        await save(
          fakePort(new Error("Specified native messaging host not found.")).send,
          "page",
          { pageUrl: page },
          "T",
        )
      ).kind,
    ).toBe("no_host");
    expect(
      (
        await checkStatus(
          fakePort(new Error("Access to the specified native messaging host is forbidden.")).send,
        )
      ).kind,
    ).toBe("no_host");
    expect(await checkStatus(fakePort(new Error("Native host has exited.")).send)).toEqual({
      kind: "failed",
      reason: "unknown",
    });
  });

  test("status asks the host and maps the answer", async () => {
    const port = fakePort({ host: "status", app: "closed", paired: true, spooled: 0 });
    expect(await checkStatus(port.send)).toEqual({ kind: "closed", queued: false });
    expect(port.sent).toEqual([{ host: "status" }]);
  });
});
