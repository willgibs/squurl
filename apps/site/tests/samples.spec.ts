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
  LIBRARY_FILE,
  PROVENANCE_FILE,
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
