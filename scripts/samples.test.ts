// The sample library's files against each other: the pictures, their record, how picks.ts arranges
// them, and what the product reads.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { PICKS, type Picks } from "../brand/samples/picks.ts";
import { RUN_GAP_SECONDS } from "../packages/api/src/limits.ts";
import {
  APART,
  arrange,
  checkWords,
  HOME_FILE,
  LIBRARY_FILE,
  LOOP_BYTES,
  PROVENANCE_FILE,
  playsAtOnce,
  provenanceLines,
  readManifest,
  type Sample,
  webpParts,
  withSamplesBlock,
} from "./samples.ts";

const PICTURES = fileURLToPath(new URL("../apps/site/src/static/samples/", import.meta.url));
const manifest = readManifest();
const { pictures } = manifest;
const json = (file: string) => JSON.parse(readFileSync(file, "utf8")) as unknown;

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

describe("the set in the product", () => {
  test("each picture has its files, of the sizes the app and the site draw, and no others are there", () => {
    let total = 0;
    const loops = pictures.filter((p) => p.seconds);
    expect(readdirSync(`${PICTURES}play`).sort()).toEqual(loops.map((p) => `${p.id}.mp4`).sort());
    for (const p of loops) {
      const bytes = readFileSync(`${PICTURES}play/${p.id}.mp4`);
      total += bytes.length;
      expect(bytes.length, p.id).toBeLessThan(LOOP_BYTES);
      expect(playsAtOnce(bytes), p.id).toBe(true);
    }
    for (const size of ["small", "grid", "full"] as const) {
      const files = readdirSync(`${PICTURES}${size}`);
      expect(files.sort()).toEqual(pictures.map((p) => `${p.id}.webp`).sort());
      for (const p of pictures) {
        const bytes = readFileSync(`${PICTURES}${size}/${p.id}.webp`);
        // The Mac app takes no small ones.
        if (size !== "small") total += bytes.length;
        const [w, h] = webpSize(bytes);
        expect(bytes.length, p.id).toBeLessThan(
          { small: 60_000, grid: 200_000, full: 800_000 }[size],
        );
        if (size !== "full") expect(w, p.id).toBe(size === "grid" ? 640 : 320);
        else expect([w, h], p.id).toEqual([p.width, p.height]);
        // What a picture's maker or its tools wrote into the file does not ship.
        const parts = webpParts(bytes);
        expect(parts.includes("EXIF") || parts.includes("XMP "), p.id).toBe(false);
      }
    }
    // The whole set is in the app's download: this much for a hundred pictures.
    expect(total).toBeLessThan(20_000_000);
  });

  test("what the product reads is what `just samples` writes", () => {
    const { library, home } = arrange(pictures);
    expect(json(LIBRARY_FILE), "run `just samples`").toEqual(library);
    expect(json(HOME_FILE), "run `just samples`").toEqual(home);
    const markdown = readFileSync(PROVENANCE_FILE, "utf8");
    expect(markdown, "run `just samples`").toBe(withSamplesBlock(markdown, manifest));
    expect(provenanceLines(manifest)).toHaveLength(pictures.length + manifest.tools.length);
  });

  test("each picture has the color that stands in its place, and few have their strongest there", () => {
    for (const { id, color } of pictures) {
      expect(Number.isInteger(color) && color >= 0 && color <= 0xffffff, id).toBe(true);
    }
    // The average of a picture is hardly ever one of its colors.
    const same = pictures.filter((p) => p.color === p.palette[0]?.color);
    expect(same.length).toBeLessThan(pictures.length / 10);
  });

  test("a person has looked at everything the command asks about", () => {
    expect(arrange(pictures).notes).toEqual([]);
  });

  test("the first rows hold no two pictures of one thing, and neither do neighbors", () => {
    const { order } = arrange(pictures);
    const first = new Set(order.slice(0, 16));
    for (const group of PICKS.related) {
      expect(group.filter((id) => first.has(id)).length, group.join()).toBeLessThan(2);
    }
  });
});

/** A picture `apart` from each before it, in a category, with nothing else to say. */
const picture = (id: string, category: string, apart: number[]): Sample => ({
  id,
  title: `Picture ${id}`,
  category,
  tags: ["one", id],
  width: 1500,
  height: 1800,
  made: "Drawn here. Original work, no third-party content.",
  color: 0x505050,
  palette: [{ color: 0x2440c8, share: 1000 }],
  labels: [],
  apart,
  // The other way round than they come.
  place: -apart.length,
});

describe("another set", () => {
  // Five in a row, each 0.1 further from the first.
  const five = ["a", "b", "c", "d", "e"].map((id, i) =>
    picture(
      id,
      i < 3 ? "Print" : "Other",
      Array.from({ length: i }, (_, j) => (i - j) / 10),
    ),
  );
  const picks: Picks = {
    leaveOut: [],
    loops: {},
    order: ["c", "gone"],
    related: [],
    collections: [
      { name: "Prints", categories: ["Print"], also: ["gone"] },
      { name: "Inside", in: "Prints", also: ["d"] },
      { name: "Empty", categories: ["Nothing"] },
    ],
    inbox: ["a"],
    screenshots: [],
    makers: {},
    fix: { b: { title: "B, by hand", tags: ["one"], text: "B" } },
    boards: [
      {
        name: "Kept",
        age: 1,
        blocks: [{ layout: "rows", at: { x: 0, y: 0 }, pictures: ["a", "gone", "b", "c"] }],
      },
      {
        name: "Lost",
        age: 1,
        blocks: [{ layout: "rows", at: { x: 0, y: 0 }, pictures: ["a", "gone", "b"] }],
      },
    ],
    home: { ...PICKS.home, picture: "gone", beside: ["a", "gone", "b"] },
    readme: { open: "gone", color: "#2440c8" },
  };
  const { order, library, home, notes } = arrange(five, picks);

  test("a picture picks.ts does not name follows, as unlike the last ones as can be", () => {
    expect(order).toEqual(["c", "a", "e", "b", "d"]);
    expect(notes).toContain("not in the order of picks.ts, so placed after it: a e b d");
  });

  test("a name it does not have is passed over, and said", () => {
    expect(notes).toContain("picks.ts names pictures the set does not have: gone");
    expect(library.boards?.map((b) => b.name)).toEqual(["Kept"]);
    // The newest is the one the page follows, so the next one stands in on the board.
    expect(home.picture).toBe("c");
    expect(home.beside).toEqual(["a", "e", "b"]);
  });

  test("collections go by category, the Inbox keeps its own, and thin ones are said", () => {
    expect(library.collections).toEqual([{ name: "Prints" }, { name: "Inside", parent: "Prints" }]);
    const within = (id: string) => library.items.find((item) => item.file === id)?.collections;
    expect([within("a"), within("b"), within("d"), within("e")]).toEqual([
      undefined,
      ["Prints"],
      ["Inside"],
      undefined,
    ]);
    expect(notes).toContain("Prints holds 2 pictures, under 6");
    expect(notes).toContain("in the Inbox, their category in no collection: e");
  });

  test("the distances follow the items, oldest first", () => {
    const files = library.items.map((item) => item.file);
    expect(files).toEqual([...order].reverse());
    // d and b, then e to both: 0.2, 0.1, 0.3.
    expect(library.apart?.slice(0, 3)).toEqual([[], [0.2], [0.1, 0.3]]);
  });

  test("the walk by likeness names the items by where they stand", () => {
    const walk = library.likeness?.map((at) => library.items[at]?.file);
    expect(walk).toEqual(["e", "d", "c", "b"].filter((id) => order.includes(id)).concat("a"));
  });

  test("our own title, tags and words stand before the set's", () => {
    const b = library.items.find((item) => item.file === "b");
    expect(b).toMatchObject({ title: "B, by hand", tags: ["one"], text: "B", languages: ["en"] });
  });

  test("a run of screenshots is a little apart, as its app's, and has no address", () => {
    const run = { ...picks, screenshots: [{ app: "Harbor", pictures: ["b", "gone", "e"] }] };
    const { items } = arrange(five, { ...run, makers: { Halden: ["d"] } }).library;
    const [b, d, e] = ["b", "d", "e"].map((id) => items.find((item) => item.file === id));
    expect([b?.screenshotOf, b?.sourceUrl, e?.screenshotOf]).toEqual([
      "Harbor",
      undefined,
      "Harbor",
    ]);
    // The last of them is the newest, and the run holds together (RUN_GAP_SECONDS).
    const between = ((b?.age ?? 0) - (e?.age ?? 0)) / 1000;
    expect(between).toBeGreaterThan(0);
    expect(between).toBeLessThan(RUN_GAP_SECONDS);
    expect([d?.author, d?.screenshotOf, b?.author]).toEqual(["Halden", undefined, undefined]);
  });

  test("two pictures of one thing too near each other are said", () => {
    const said = arrange(five, { ...picks, related: [["a", "e"]] }).notes;
    expect(said).toContain(`a and e stand under ${APART} places apart`);
  });
});

test("words that hide something, or tell of a person or a machine, are refused", () => {
  const [first] = pictures as [Sample];
  for (const title of [
    "one\ntwo",
    "a\u0007b",
    "abc\u202Etxt",
    "in\u200Bvisible",
    "x <!-- samples:end -->",
    "by someone@example.com",
    "from /Users/someone/pictures",
  ])
    expect(() => checkWords([{ ...first, title }]), JSON.stringify(title)).toThrow();
  expect(() => checkWords([{ ...first, text: "TWO\nLINES" }])).not.toThrow();
});
