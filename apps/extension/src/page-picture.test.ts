// A saved page's picture: when it is taken, what goes along, and that a page is saved whatever
// becomes of it.
import { RequestEnvelope } from "@squurl/api";
import { describe, expect, test, vi } from "vitest";
import type { CaptureFn } from "./capture.ts";
import { describeTarget, finished, isOver, type LastSave } from "./last-save.ts";
import {
  lightest,
  PAGE_PICTURE_BYTES,
  PAGE_PICTURE_QUALITIES,
  PAGE_PICTURE_SIDES,
  pagePicture,
} from "./page-picture.ts";
import { viewFor } from "./popup-view.ts";
import { buildSave, type Picture } from "./request.ts";
import { savePage } from "./save.ts";
import { type State, stateFromSave } from "./state.ts";

const PAGE = "https://ondel.example/work";
const TITLE = "Ondel Glassworks";
const THUMB = "data:image/jpeg;base64,/9j/AAAA";
const SMALL: Picture = { mime: "image/jpeg", base64: "c21hbGw=" };
const small = async () => SMALL;

/** A tab that shows each of `addresses` in turn, the last one from then on. */
function camera(addresses: (string | undefined)[], capture?: CaptureFn) {
  const left = [...addresses];
  const taken = vi.fn(capture ?? (async () => "data:image/jpeg;base64,YmlnCg=="));
  return {
    taken,
    camera: {
      capture: taken,
      shown: async () => (left.length > 1 ? left.shift() : left[0]),
    },
  };
}

/** A host that answers a save with this outcome. */
function host(outcome: object) {
  const sent: unknown[] = [];
  const send = async (message: unknown) => {
    sent.push(message);
    const { id } = message as { id: string };
    return { v: 1, id, status: "ok", result: { outcomes: [outcome] } };
  };
  const input = () =>
    (sent.at(-1) as { params: { inputs: Record<string, unknown>[] } }).params.inputs[0];
  return { sent, send, input };
}

describe("taking the picture", () => {
  test("of the page while its tab shows it, before and after", async () => {
    const { camera: one, taken } = camera([PAGE]);
    expect(await pagePicture(PAGE, one, small)).toEqual(SMALL);
    expect(taken).toHaveBeenCalledTimes(1);
  });

  test("not when another tab or another page is in front", async () => {
    for (const shown of [undefined, "https://other.example/", `${PAGE}#later`]) {
      const { camera: one, taken } = camera([shown]);
      expect(await pagePicture(PAGE, one, small)).toBeUndefined();
      expect(taken).not.toHaveBeenCalled();
    }
  });

  test("and thrown away when that changed while it was taken", async () => {
    for (const later of [undefined, "https://other.example/"]) {
      const { camera: one, taken } = camera([PAGE, later]);
      const shrink = vi.fn(small);
      expect(await pagePicture(PAGE, one, shrink)).toBeUndefined();
      expect(taken).toHaveBeenCalledTimes(1);
      expect(shrink).not.toHaveBeenCalled();
    }
  });

  test("a browser that refuses, answers something else or never answers gives none", async () => {
    const refuses = async () => Promise.reject(new Error("no activeTab"));
    for (const capture of [refuses, async () => "data:text/html,<b>x</b>", async () => ""]) {
      expect(await pagePicture(PAGE, camera([PAGE], capture).camera, small)).toBeUndefined();
    }
    const never = () => new Promise<string>(() => {});
    expect(await pagePicture(PAGE, camera([PAGE], never).camera, small, 20)).toBeUndefined();
    const broken = async () => Promise.reject(new Error("no canvas"));
    expect(await pagePicture(PAGE, camera([PAGE]).camera, broken)).toBeUndefined();
    expect(await pagePicture(undefined, camera([undefined]).camera, small)).toBeUndefined();
  });

  test("large first, then lighter, then smaller, and none at all when it stays too heavy", async () => {
    const tries: string[] = [];
    const weighing = (bytes: (side: number, quality: number) => number) => {
      tries.length = 0;
      return lightest(async (side, quality) => {
        tries.push(`${side} ${quality}`);
        return { size: bytes(side, quality) } as Blob;
      });
    };
    expect((await weighing(() => PAGE_PICTURE_BYTES))?.size).toBe(PAGE_PICTURE_BYTES);
    expect(tries).toEqual(["2048 0.85"]);
    await weighing((_side, quality) => (quality < 0.8 ? 1 : PAGE_PICTURE_BYTES + 1));
    expect(tries).toEqual(["2048 0.85", "2048 0.7"]);
    await weighing((side) => (side < 2048 ? 1 : PAGE_PICTURE_BYTES + 1));
    expect(tries).toEqual(["2048 0.85", "2048 0.7", "2048 0.5", "1536 0.85"]);
    expect(await weighing(() => PAGE_PICTURE_BYTES + 1)).toBeUndefined();
    expect(tries).toHaveLength(PAGE_PICTURE_SIDES.length * PAGE_PICTURE_QUALITIES.length);
    expect(await weighing(() => 0)).toBeUndefined();
  });
});

describe("saving the page with it", () => {
  const added = { status: "added", index: 0, id: "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E" };

  test("the request is the contract's, and only a page carries one", () => {
    const built = buildSave("page", { pageUrl: PAGE }, TITLE, "x-1", SMALL);
    if (!built.ok) throw new Error(built.reason);
    expect(RequestEnvelope.parse(built.request)).toEqual(built.request);
    expect(built.request.params.inputs).toEqual([
      {
        kind: "url",
        url: PAGE,
        title: TITLE,
        picture: { base64: SMALL.base64 },
        sourceUrl: PAGE,
        sourceTitle: TITLE,
      },
    ]);
    const link = buildSave("link", { linkUrl: PAGE, pageUrl: PAGE }, TITLE, "x-2", SMALL);
    expect(JSON.stringify(link)).not.toContain(SMALL.base64);
  });

  test("one request, with the picture or without it", async () => {
    for (const taken of [SMALL, undefined]) {
      const { send, sent, input } = host({ ...added, picture: "added" });
      const told: Picture[] = [];
      const state = await savePage(
        send,
        camera([PAGE]).camera,
        { pageUrl: PAGE },
        TITLE,
        async (picture) => void told.push(picture),
        1000,
        async () => taken,
      );
      expect(state).toMatchObject({ kind: "saved", item: added.id });
      expect(sent).toHaveLength(1);
      expect(input()?.["picture"]).toEqual(taken && { base64: taken.base64 });
      expect(input()?.["url"]).toBe(PAGE);
      expect(told).toEqual(taken ? [taken] : []);
    }
  });

  test("an address that cannot be saved is refused before anything is taken or sent", async () => {
    const { send, sent } = host(added);
    const take = vi.fn(async () => SMALL);
    const info = { pageUrl: "chrome://settings/" };
    const state = await savePage(send, camera([PAGE]).camera, info, TITLE, undefined, 1000, take);
    expect(state).toEqual({ kind: "problem", reason: "unsupported_url" });
    expect(take).not.toHaveBeenCalled();
    expect(sent).toEqual([]);
  });

  test("the panel shows the small picture only where the link has it", () => {
    const record: LastSave = {
      id: "s1",
      phase: "saving",
      kind: "page",
      ...describeTarget("page", { pageUrl: PAGE }, TITLE),
      at: 0,
      retry: { info: { pageUrl: PAGE }, title: TITLE },
      thumb: THUMB,
    };
    const answered = (outcome: object): State =>
      stateFromSave({ id: "x", status: "ok", result: { outcomes: [outcome] } }, "x");
    const shown = (state: State) =>
      viewFor({ last: finished(record, state), connection: "connected" }).row?.thumb;
    expect(shown(answered({ ...added, picture: "added" }))).toBe(THUMB);
    expect(shown(answered({ ...added, status: "duplicate", picture: "added" }))).toBe(THUMB);
    // Waiting for the app: it goes along when Squurl opens.
    expect(shown({ kind: "saved", queued: true })).toBe(THUMB);
    // The link kept an earlier one, the app took none, or the app is older than pages with one.
    for (const picture of ["kept", "unreadable", "failed", "not_allowed", "later_word", undefined])
      expect(shown(answered({ ...added, status: "duplicate", picture })), picture).toBeUndefined();
    // Nothing was saved.
    for (const reason of ["not_paired", "spool_full", "timeout"] as const)
      expect(shown({ kind: "problem", reason }), reason).toBeUndefined();
    expect(shown({ kind: "idle" })).toBeUndefined();
    // One from an incognito window never had one: the glyph for its kind.
    const { thumb: _, ...bare } = record;
    const incognito = finished(
      { ...bare, incognito: true },
      answered({ ...added, picture: "added" }),
    );
    expect(viewFor({ last: incognito, connection: "connected" }).row).toBeDefined();
    expect(viewFor({ last: incognito, connection: "connected" }).row?.thumb).toBeUndefined();
    // Nothing of it stays once the last of those windows has closed.
    expect(isOver(incognito, [{ incognito: false }, { incognito: true }])).toBe(false);
    expect(isOver(incognito, [{ incognito: false }])).toBe(true);
    expect(isOver(incognito, [])).toBe(true);
    expect(isOver(finished(record, answered(added)), [])).toBe(false);
    expect(isOver(undefined, [])).toBe(false);
    // A capture is its picture.
    const capture = finished({ ...record, kind: "capture" }, answered(added));
    expect(capture.thumb).toBe(THUMB);
  });
});
