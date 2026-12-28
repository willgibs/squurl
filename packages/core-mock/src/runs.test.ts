import { readFileSync } from "node:fs";
import type { ItemID } from "@squurl/api/types";
import { expect, test } from "vitest";
import { runsOf, takenAt } from "./runs.ts";
import type { ItemRow } from "./store.ts";

const { names } = JSON.parse(
  readFileSync(new URL("../../api/conformance/screenshot-names.json", import.meta.url), "utf8"),
) as { names: [string, string | null][] };

test.each(names)("%s was taken at %s", (name, taken) => {
  expect(takenAt(name)).toBe(taken === null ? null : Date.parse(`${taken}Z`) / 1000);
});

const shot = (n: number, time: string, more: Partial<ItemRow> = {}): ItemRow =>
  ({
    id: `itm_${n}` as ItemID,
    kind: "image",
    fileName: `Screenshot 2026-12-${time}.png`,
    addedAt: 1000 + n,
    ...more,
  }) as ItemRow;
const said = (rows: ItemRow[]) =>
  runsOf(rows).map((run) => [run.app, ...run.rows.map((r) => Number(r.id.slice(4)))]);

test("five minutes to the second belong together, also over midnight, and one more does not", () => {
  const rows = [
    shot(1, "22 at 23.55.00"),
    shot(2, "23 at 00.00.00"),
    shot(3, "23 at 00.05.00"),
    shot(4, "23 at 00.10.01"),
  ];
  expect(said(rows)).toEqual([[undefined, 1, 2, 3]]);
  expect(said(rows.reverse())).toEqual([[undefined, 1, 2, 3]]);
});

test("apps go side by side, the newest run first, and those of one second as they were added", () => {
  const linear = { sourceTitle: " Linear " };
  const figma = { sourceTitle: "Figma" };
  const rows = [
    shot(1, "22 at 9.00.00", linear),
    shot(2, "22 at 9.01.00", figma),
    shot(3, "22 at 9.02.00", linear),
    shot(5, "22 at 9.03.00", figma),
    shot(4, "22 at 9.03.00", figma),
    shot(6, "22 at 9.04.00", { ...linear, sourceUrl: "https://example.com/" }),
  ];
  expect(said(rows)).toEqual([
    ["Figma", 2, 4, 5],
    ["Linear", 1, 3],
  ]);
});

test("a video is no screenshot, whatever it is called", () => {
  expect(said([shot(1, "22 at 9.00.00"), shot(2, "22 at 9.01.00", { kind: "video" })])).toEqual([]);
});

test("no more than 20,000 items are answered: the oldest run is left out", () => {
  // 10,001 apps, each with two screenshots of one second.
  const rows = Array.from({ length: 20_002 }, (_, i) =>
    shot(i, "22 at 9.00.00", { sourceTitle: `App ${i >> 1}`, addedAt: i }),
  );
  const runs = runsOf(rows);
  expect(runs).toHaveLength(10_000);
  expect([runs[0]?.app, runs.at(-1)?.app]).toEqual(["App 10000", "App 1"]);
});
