import type { Event, Item, ItemID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { describe, expect, it } from "vitest";
import { keptAsFile } from "./keptAsFile.ts";
import { LIMITS } from "./limits.ts";
import { MissingFiles } from "./missingFiles.ts";

const id = (n: number) => `itm_${n}` as ItemID;
const rec = (n: number, kind: Item["kind"] = "image") => ({ id: id(n), kind });

interface Call {
  ids: ItemID[];
  answer(missing: ItemID[], pending?: ItemID[]): void;
  fail(): void;
}

/** A client whose `items.media` answers when a test says so. */
function heldClient() {
  const calls: Call[] = [];
  const handlers = new Set<(e: Event) => void>();
  const reconnects = new Set<() => void>();
  const client = {
    subscribe: (h: (e: Event) => void) => {
      handlers.add(h);
      return () => handlers.delete(h);
    },
    onReconnect: (h: () => void) => {
      reconnects.add(h);
      return () => reconnects.delete(h);
    },
    call: (command: string, p: { ids: ItemID[]; variant: string }) => {
      expect(command).toBe("items.media");
      expect(p.variant).toBe("original");
      return new Promise((resolve, reject) =>
        calls.push({
          ids: p.ids,
          answer: (missing, pending = []) => resolve({ media: [], missing, pending }),
          fail: () => reject(new Error("timed out")),
        }),
      );
    },
  } as unknown as CoreClient;
  const send = (e: Event) => {
    for (const h of handlers) h(e);
  };
  const reconnect = () => {
    for (const h of reconnects) h();
  };
  return { client, calls, send, reconnect };
}

/** `later` runs at once: the asks of one `want` go out in the same turn. */
const now = (fn: () => void) => fn();
const settle = () => new Promise((r) => setTimeout(r, 0));
const changes = (ids: ItemID[]) =>
  ({ event: "changes", itemIds: ids, truncated: false }) as unknown as Event;
const ready = (ids: ItemID[], truncated = false, variants: string[] = ["original"]) =>
  ({ event: "media.ready", itemIds: ids, truncated, variants }) as unknown as Event;

describe("keptAsFile", () => {
  it("is a picture, a GIF, a video or a document, never a link, a post or a note", () => {
    for (const k of ["image", "gif", "video", "file"] as const)
      expect(keptAsFile({ kind: k })).toBe(true);
    for (const k of ["url", "post", "note"] as const) expect(keptAsFile({ kind: k })).toBe(false);
  });
});

describe("MissingFiles", () => {
  it("asks only about saves kept as a file, each once a session", async () => {
    const { client, calls } = heldClient();
    const files = new MissingFiles(client, now);
    files.want([rec(1), rec(2, "url"), rec(3, "post"), rec(4, "note"), rec(5, "video")]);
    expect(calls.map((c) => c.ids)).toEqual([[id(1), id(5)]]);
    files.want([rec(1), rec(5)]);
    expect(calls).toHaveLength(1);
    calls[0]?.answer([id(5)]);
    await settle();
    files.want([rec(1), rec(5)]);
    expect(calls).toHaveLength(1);
    expect([...files.getSnapshot()]).toEqual([id(5)]);
    expect(files.isMissing(id(5))).toBe(true);
    expect(files.isMissing(id(1))).toBe(false);
  });

  it("asks in calls of at most 50 ids", () => {
    const { client, calls } = heldClient();
    const files = new MissingFiles(client, now);
    files.want(Array.from({ length: 120 }, (_, i) => rec(i)));
    expect(calls.map((c) => c.ids.length)).toEqual([LIMITS.mediaIds, LIMITS.mediaIds, 20]);
  });

  it("gathers the wants of one moment into one ask", () => {
    const { client, calls } = heldClient();
    const queued: (() => void)[] = [];
    const files = new MissingFiles(client, (fn) => queued.push(fn));
    files.want([rec(1)]);
    files.want([rec(2), rec(1)]);
    expect(calls).toHaveLength(0);
    for (const fn of queued) fn();
    expect(calls.map((c) => c.ids)).toEqual([[id(1), id(2)]]);
  });

  it("marks nothing when the ask fails, and asks again on the next load", async () => {
    const { client, calls } = heldClient();
    const files = new MissingFiles(client, now);
    const before = files.getSnapshot();
    files.want([rec(1)]);
    calls[0]?.fail();
    await settle();
    expect(files.getSnapshot()).toBe(before);
    files.want([rec(1)]);
    expect(calls).toHaveLength(2);
  });

  it("counts a file still being made as neither missing nor known", async () => {
    const { client, calls } = heldClient();
    const files = new MissingFiles(client, now);
    files.want([rec(1)]);
    calls[0]?.answer([], [id(1)]);
    await settle();
    expect(files.isMissing(id(1))).toBe(false);
    files.want([rec(1)]);
    expect(calls).toHaveLength(2);
  });

  it("keeps the snapshot while the missing set is the same", async () => {
    const { client, calls } = heldClient();
    const files = new MissingFiles(client, now);
    let told = 0;
    files.subscribe(() => told++);
    files.want([rec(1), rec(2)]);
    calls[0]?.answer([]);
    await settle();
    expect(told).toBe(0);
    void files.recheck([id(1)]);
    calls[1]?.answer([id(1)]);
    await settle();
    expect(told).toBe(1);
  });

  it("asks again when a loaded save changes, and never for one it was not shown", async () => {
    const { client, calls, send } = heldClient();
    const files = new MissingFiles(client, now);
    files.want([rec(1), rec(2)]);
    calls[0]?.answer([]);
    await settle();
    send(changes([id(2), id(9)]));
    expect(calls[1]?.ids).toEqual([id(2)]);
  });

  it("asks again about a missing save when media.ready names it, and says when it is found", async () => {
    const { client, calls, send } = heldClient();
    const files = new MissingFiles(client, now);
    const found: (readonly ItemID[])[] = [];
    files.onFound((ids) => found.push(ids));
    files.want([rec(1), rec(2)]);
    calls[0]?.answer([id(1)]);
    await settle();
    const mark = files.mark();
    send(ready([id(1)]));
    expect(calls[1]?.ids).toEqual([id(1)]);
    calls[1]?.answer([]);
    await settle();
    expect(files.isMissing(id(1))).toBe(false);
    expect(found).toEqual([[id(1)]]);
    expect(files.foundSince(id(1), mark)).toBe(true);
    expect(files.foundSince(id(1), files.mark())).toBe(false);
    expect(files.foundSince(id(2), mark)).toBe(false);
  });

  it("marks a save whose original left once media.ready names it, never one no view loaded", async () => {
    const { client, calls, send } = heldClient();
    const files = new MissingFiles(client, now);
    files.want([rec(1), rec(2)]);
    calls[0]?.answer([]);
    await settle();
    // Previews made for 1 and 2: nothing to ask about saves known to be there.
    send(ready([id(1), id(2)], false, ["thumbnail", "large"]));
    expect(calls).toHaveLength(1);
    // The core saw 2's original leave the library folder (no variant); 9 was never loaded.
    send(ready([id(2), id(9)], false, []));
    expect(calls[1]?.ids).toEqual([id(2)]);
    calls[1]?.answer([id(2)]);
    await settle();
    expect([...files.getSnapshot()]).toEqual([id(2)]);
    // Previews made again for 2 while it is missing: asked again.
    send(ready([id(2)], false, ["thumbnail"]));
    expect(calls[2]?.ids).toEqual([id(2)]);
  });

  it("asks about every missing save after a truncated media.ready, and after a gap in the events", async () => {
    const { client, calls, send, reconnect } = heldClient();
    const files = new MissingFiles(client, now);
    files.want([rec(1), rec(2), rec(3)]);
    calls[0]?.answer([id(1), id(3)]);
    await settle();
    send(ready([], true));
    expect(calls[1]?.ids).toEqual([id(1), id(3)]);
    calls[1]?.answer([id(1), id(3)]);
    await settle();
    // What came back while nothing was heard shows as there again.
    reconnect();
    expect(calls[2]?.ids).toEqual([id(1), id(3)]);
    calls[2]?.answer([id(3)]);
    await settle();
    expect([...files.getSnapshot()]).toEqual([id(3)]);
    files.dispose();
    reconnect();
    expect(calls).toHaveLength(3);
  });

  it("asks again about a save whose picture failed, whatever it answered before", async () => {
    const { client, calls } = heldClient();
    const files = new MissingFiles(client, now);
    files.want([rec(1), rec(2)]);
    calls[0]?.answer([]);
    await settle();
    // The file went after it was asked about: its card's picture fails.
    files.failed([rec(1), rec(3, "note")]);
    expect(calls.map((c) => c.ids)).toEqual([[id(1), id(2)], [id(1)]]);
    calls[1]?.answer([id(1)]);
    await settle();
    expect([...files.getSnapshot()]).toEqual([id(1)]);
    // A save no view loaded is asked about too; one being asked about is not asked twice.
    files.failed([rec(4)]);
    files.failed([rec(4)]);
    expect(calls.map((c) => c.ids)).toEqual([[id(1), id(2)], [id(1)], [id(4)]]);
    // One known missing says nothing new when its picture fails again.
    files.failed([rec(1)]);
    expect(calls.map((c) => c.ids)).toEqual([[id(1), id(2)], [id(1)], [id(4)]]);
  });

  it("never lets an older answer overwrite a newer one", async () => {
    const { client, calls } = heldClient();
    const files = new MissingFiles(client, now);
    files.want([rec(1)]);
    void files.recheck([id(1)]);
    calls[1]?.answer([id(1)]);
    await settle();
    calls[0]?.answer([]);
    await settle();
    expect(files.isMissing(id(1))).toBe(true);
  });

  it("stops asking and telling once disposed", async () => {
    const { client, calls, send } = heldClient();
    const files = new MissingFiles(client, now);
    let told = 0;
    files.subscribe(() => told++);
    files.want([rec(1)]);
    files.dispose();
    calls[0]?.answer([id(1)]);
    await settle();
    send(changes([id(1)]));
    files.want([rec(2)]);
    expect(told).toBe(0);
    expect(calls).toHaveLength(1);
  });
});
