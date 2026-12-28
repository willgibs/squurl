import type { ItemID } from "@squurl/api/types";
import { afterEach, expect, test, vi } from "vitest";
import { connectHost, type HostServices, type KeptInSight } from "./host.ts";
import { canBeInSight, keepInSight, keepsInSight, notInSight } from "./inSight.ts";

const ids = ["itm_1", "itm_2"] as ItemID[];
let leave = () => {};
afterEach(() => leave());

function connected(keep?: (ids: readonly ItemID[]) => Promise<KeptInSight>) {
  const said: string[] = [];
  const host = { ...(keep ? { keepInSight: keep } : {}) } as HostServices;
  leave = connectHost(host, (message) => said.push(message));
  return said;
}

test("pictures and videos that are neither hidden nor in the Trash", () => {
  const kinds = ["image", "gif", "video", "url", "post", "note", "file"] as const;
  expect(kinds.filter((kind) => canBeInSight({ kind }))).toEqual(["image", "gif", "video"]);
  const at = "2026-01-01T00:00:00.000Z";
  expect(canBeInSight({ kind: "image", trashedAt: at })).toBe(false);
  expect(canBeInSight({ kind: "image", hiddenAt: at })).toBe(false);
});

test("the limit is said plainly, and nothing when they are in sight", () => {
  expect(notInSight({ kept: 2 })).toBeNull();
  expect(notInSight({ most: 5, already: 0 })).toBe("Only 5 items can be in sight at once");
  expect(notInSight({ most: 5, already: 1 })).toBe(
    "Only 5 items can be in sight at once, and 1 is already",
  );
  expect(notInSight({ most: 5, already: 4 })).toBe(
    "Only 5 items can be in sight at once, and 4 are already",
  );
});

test("asks the host, and says why when it did not", async () => {
  const keep = vi.fn(async (): Promise<KeptInSight> => ({ kept: 2 }));
  let said = connected(keep);
  await keepInSight(ids);
  expect(keep).toHaveBeenCalledWith(ids);
  expect(said).toEqual([]);

  leave();
  said = connected(async () => ({ most: 5, already: 5 }));
  await keepInSight(ids);
  expect(said).toEqual(["Only 5 items can be in sight at once, and 5 are already"]);

  leave();
  said = connected(() => Promise.reject(new Error("no picture")));
  await keepInSight(ids);
  expect(said).toEqual(["Could not keep it in sight"]);
});

test("a browser has no such windows", async () => {
  const said = connected();
  expect(keepsInSight()).toBe(false);
  await keepInSight(ids);
  expect(said).toEqual([]);
});
