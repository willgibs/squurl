import type { Item } from "@squurl/api/types";
import { expect, test } from "vitest";
import { macLiftedUrl, macMediaUrl, macPageUrl, openedMediaUrl, openedPageUrl } from "./media.ts";

const item = (mime: string | undefined) => ({ id: "itm_01", mime }) as unknown as Item;

test("the host maps a use to the shell's media address", () => {
  expect(macMediaUrl(item("image/png"), "card")).toBe("squurl-media://media/itm_01/thumb768");
  expect(macMediaUrl(item("image/png"), "focus")).toBe("squurl-media://media/itm_01/original");
  expect(macMediaUrl(item("video/mp4"), "card")).toBe("squurl-media://media/itm_01/poster");
  expect(macMediaUrl(item(undefined), "card")).toBeUndefined();
});

test("what is lifted out of a picture is named by the part it was found in and a point on each", () => {
  const url = (lift: Parameters<typeof macLiftedUrl>[1], pixels: number) =>
    macLiftedUrl(item("image/png"), lift, pixels).split("/").at(-1);
  expect(url({}, 300)).toBe("cutout.512.0");
  const at = [
    { x: 0.25, y: 1 },
    { x: 0, y: 0.00005 },
  ];
  expect(url({ at, from: { x: 0, y: 0.5, w: 0.5, h: 0.5 } }, 1537)).toBe(
    "cutout.4096.0000500050005000.25009999.00000000",
  );
});

test("what is in a collection file has addresses of its own", () => {
  expect(openedMediaUrl(item("image/png"), "card")).toBe("squurl-media://opened/itm_01/thumb768");
  expect(openedPageUrl(item("application/pdf"), 2, { width: 800 })).toBe(
    "squurl-media://opened/itm_01/page.2.w800",
  );
  expect(macPageUrl(item("application/pdf"), 2, { width: 800 })).toBe(
    "squurl-media://media/itm_01/page.2.w800",
  );
});

test("the focused view shows the large thumbnail when the original cannot be shown", () => {
  expect(macMediaUrl(item("image/vnd.adobe.photoshop"), "focus")).toBe(
    "squurl-media://media/itm_01/thumb1536",
  );
  expect(macMediaUrl(item("application/pdf"), "focus")).toBe(
    "squurl-media://media/itm_01/thumb1536",
  );
  expect(macMediaUrl(item("image/HEIC"), "focus")).toBe("squurl-media://media/itm_01/original");
});

test("a picture on a board is the large thumbnail, whatever its file is", () => {
  for (const mime of ["image/png", "image/HEIC", "image/vnd.adobe.photoshop"])
    expect(macMediaUrl(item(mime), "board")).toBe("squurl-media://media/itm_01/thumb1536");
  expect(macMediaUrl(item("video/mp4"), "board")).toBe("squurl-media://media/itm_01/poster");
});

test("an SVG is never asked for itself: its previews are, once it has some", () => {
  const drawn = { ...item("image/svg+xml"), color: 0xffffff } as Item;
  const uses = ["mark", "card", "board", "focus", "play"] as const;
  expect(uses.map((use) => macMediaUrl(drawn, use)?.split("/").at(-1))).toEqual([
    "thumb256",
    "thumb768",
    "thumb1536",
    "thumb1536",
    "thumb1536",
  ]);
  for (const use of uses) expect(macMediaUrl(item("image/svg+xml"), use)).toBeUndefined();
});

test("a picture of a kind that has no media type still has its thumbnails", () => {
  const icon = { id: "itm_01", kind: "image" } as unknown as Item;
  expect(macMediaUrl(icon, "card")).toBe("squurl-media://media/itm_01/thumb768");
  expect(macMediaUrl(icon, "focus")).toBe("squurl-media://media/itm_01/thumb1536");
});

test("a mark takes the smallest thumbnail there is", () => {
  for (const mime of ["image/png", "image/gif", "video/mp4", "application/pdf"])
    expect(macMediaUrl(item(mime), "mark")).toBe("squurl-media://media/itm_01/thumb256");
  expect(macMediaUrl(item(undefined), "mark")).toBeUndefined();
});

test("a video plays from its original; every other use, and every other kind, maps as before", () => {
  expect(macMediaUrl(item("video/mp4"), "play")).toBe("squurl-media://media/itm_01/original");
  expect(macMediaUrl(item("video/quicktime"), "play")).toBe("squurl-media://media/itm_01/original");
  expect(macMediaUrl(item("video/mp4"), "focus")).toBe("squurl-media://media/itm_01/poster");
  expect(macMediaUrl(item("video/mp4"), "card")).toBe("squurl-media://media/itm_01/poster");
  for (const mime of ["image/gif", "image/png", "image/svg+xml", "application/pdf", undefined])
    expect(macMediaUrl(item(mime), "play")).toBe(macMediaUrl(item(mime), "focus"));
});
