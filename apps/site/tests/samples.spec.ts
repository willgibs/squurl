// The sample library: the public-domain museum works the live demo and the home's fragments show.
// Their files, their record (brand/samples/manifest.json), the PROVENANCE.md block and the demo's
// data file are checked against each other here.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import {
  buildLibrary,
  checkWords,
  cutTitle,
  KEPT_BACK,
  LIBRARY_FILE,
  PROVENANCE_FILE,
  provenanceLines,
  readManifest,
  withSamplesBlock,
} from "../scripts/samples.ts";
import { COLLECTION_COVERS, FIND_RESULTS, PHONE_CARDS } from "../src/content/samples.ts";

const STATIC = fileURLToPath(new URL("../src/static/", import.meta.url));
const pictures = readManifest();
const files = (dir: "grid" | "full") =>
  readdirSync(join(STATIC, "samples", dir)).map((name) => `samples/${dir}/${name}`);

/** A WebP file's width and height, from its header (lossy, lossless or extended). */
function webpSize(bytes: Buffer): [number, number] {
  const chunk = bytes.toString("latin1", 12, 16);
  if (chunk === "VP8 ") return [bytes.readUInt16LE(26) & 0x3fff, bytes.readUInt16LE(28) & 0x3fff];
  if (chunk === "VP8L") {
    const v = bytes.readUInt32LE(21);
    return [(v & 0x3fff) + 1, ((v >> 14) & 0x3fff) + 1];
  }
  return [bytes.readUIntLE(24, 3) + 1, bytes.readUIntLE(27, 3) + 1];
}

test("every sample picture is a small WebP of the decided size, and only those", () => {
  const all = [...files("grid"), ...files("full")];
  expect(all.length).toBe(2 * pictures.length);
  expect(new Set(all)).toEqual(new Set(pictures.flatMap((p) => [p.files.grid, p.files.full])));
  let total = 0;
  for (const file of all) {
    const bytes = readFileSync(join(STATIC, file));
    total += bytes.length;
    expect(bytes.length, file).toBeLessThanOrEqual(350_000);
    expect(bytes.toString("latin1", 0, 4) + bytes.toString("latin1", 8, 12), file).toBe("RIFFWEBP");
    const [w, h] = webpSize(bytes);
    if (file.includes("/grid/")) expect(w, file).toBe(480);
    else expect(Math.max(w, h), file).toBe(1400);
  }
  expect(total).toBeLessThan(28_000_000);
});

test("PROVENANCE.md has one line for each sample picture and none for a picture not there", () => {
  const markdown = readFileSync(PROVENANCE_FILE, "utf8");
  expect(markdown, "run `pnpm --filter @squurl/site samples`").toBe(
    withSamplesBlock(markdown, pictures),
  );
  const block = markdown.slice(
    markdown.indexOf("<!-- samples:begin -->"),
    markdown.indexOf("<!-- samples:end -->"),
  );
  const named = [...block.matchAll(/`apps\/site\/src\/static\/(samples\/[^`]+)`/g)].map(
    (m) => m[1],
  );
  expect(new Set(named)).toEqual(new Set([...files("grid"), ...files("full")]));
  for (const file of named) expect(statSync(join(STATIC, file as string)).size).toBeGreaterThan(0);
});

test("a picture trimmed to the object's edge says so in PROVENANCE, and its box is on record", () => {
  const [plain] = pictures;
  if (!plain) throw new Error("no pictures");
  const crop = { x: 118, y: 236, width: 3762, height: 3259 };
  const [untrimmed, trimmed] = provenanceLines([
    { ...plain, crop: undefined },
    { ...plain, crop },
  ]);
  expect(untrimmed).not.toContain("Trimmed");
  expect(trimmed).toBe(
    untrimmed?.replace(". Public domain (", ". Trimmed to the object's edge. Public domain ("),
  );
  for (const n of Object.values(crop)) expect(trimmed).not.toContain(String(n));

  const cropped = pictures.filter((p) => p.crop);
  expect(cropped.map((p) => p.id).sort()).toEqual(["cma-126086", "met-216471", "met-447014"]);
  for (const p of cropped) {
    // The committed files are the box made smaller: the same shape, to a pixel of rounding.
    const box = p.crop as NonNullable<typeof p.crop>;
    expect(Math.abs(box.width / box.height - p.width / p.height), p.id).toBeLessThan(0.002);
    expect(Math.min(box.x, box.y), p.id).toBeGreaterThanOrEqual(0);
  }
});

test("the demo's data file is the one scripts/samples.ts writes from the manifest", () => {
  expect(
    JSON.parse(readFileSync(LIBRARY_FILE, "utf8")),
    "run `pnpm --filter @squurl/site samples`",
  ).toEqual(buildLibrary(pictures));
});

test("words from outside that could hide something are refused, and a long title is cut", () => {
  const [first] = pictures;
  if (!first) throw new Error("no pictures");
  for (const title of [
    "one\ntwo",
    "a\u0007b",
    "abc\u202Etxt",
    "in\u200Bvisible",
    "x <!-- samples:end -->",
  ])
    expect(() => checkWords([{ ...first, title }]), JSON.stringify(title)).toThrow();
  expect(() => checkWords([{ ...first, text: "TWO\nLINES" }])).not.toThrow();
  expect(cutTitle(`${"word ".repeat(30)}`)).toBe(`${"word ".repeat(16).trimEnd()}…`);
  expect(cutTitle(`${"a".repeat(79)}\u{1F600}b`)).toBe(`${"a".repeat(79)}…`);
});

test("the home's fragments name only pictures in the manifest", () => {
  const ids = new Set(pictures.map((p) => p.id));
  const named = [
    ...COLLECTION_COVERS.flat(),
    ...[...FIND_RESULTS, ...PHONE_CARDS.flat()].map((a) => a.id),
  ];
  for (const id of named) expect(ids.has(id), id).toBe(true);
});

test("the home says where the demo's pictures come from", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#live-hint")).toContainText(
    "The pictures are public-domain works from three museums.",
  );
});

test("the demo shows the sample pictures and links each back to its museum", async ({ page }) => {
  const asked: string[] = [];
  page.on("request", (r) => asked.push(new URL(r.url()).pathname));
  await page.goto("/demo");
  const grid = page.locator("img[src*='/samples/grid/']");
  await expect(grid.first()).toBeVisible();

  await page.locator("[role='option']").nth(1).dblclick();
  await expect
    .poll(() => asked.find((path) => path.startsWith("/samples/full/")))
    .toMatch(/^\/samples\/full\/(met|aic|cma)-[\d.]+\.webp$/);
  const file = asked.find((path) => path.startsWith("/samples/full/")) ?? "";
  const picture = pictures.find((p) => `/${p.files.full}` === file);
  expect(picture, file).toBeDefined();
  const source = page.locator("aside[aria-label='Inspector'] a.sq-shell-link");
  await expect(source).toHaveAttribute("href", picture?.page ?? "");
  await expect(source).toHaveText(picture?.museum ?? "");
});

test("the two pictures that left are gone, and the demo's collections keep their counts", () => {
  const ids = pictures.map((p) => p.id);
  expect(ids).not.toContain("met-637486");
  expect(ids).not.toContain("met-49779");
  const { items } = buildLibrary(pictures);
  const count = (name: string) => items.filter((i) => i.collections?.includes(name)).length;
  expect(items).toHaveLength(184);
  expect(count("Posters")).toBe(9);
  expect(count("Type & lettering")).toBe(12);
  expect(items.filter((i) => !i.collections)).toHaveLength(33);
});

test("a picture kept back is on no cover and not in the demo's first frame", () => {
  const { items } = buildLibrary(pictures);
  const newest = [...items].sort((a, b) => b.addedAt - a.addedAt);
  for (const id of KEPT_BACK) {
    const item = items.find((i) => i.file === id);
    expect(item, id).toBeDefined();
    const group = newest.filter((i) => i.collections?.[0] === item?.collections?.[0]);
    // Among the oldest of its collection, or of the Inbox: far from a cover's three and the first frame.
    expect(
      group.slice(-KEPT_BACK.length).map((i) => i.file),
      id,
    ).toContain(id);
    expect(newest.slice(0, 16).map((i) => i.file)).not.toContain(id);
  }
});

test("the built site ships no generated sample art", async ({ request }) => {
  const dist = fileURLToPath(new URL("../dist/", import.meta.url));
  expect(readdirSync(dist)).not.toContain("sample-art");
  const res = await request.get("/sample-art/0.png");
  expect(res.headers()["content-type"] ?? "").not.toContain("image/png");
});
