// What lies under `${given}` in a scenario: folders a person might bring in (README "Bringing in
// folders"). The mock knows this table and reads no disk; for the real core the adapters make it.
import { mkdirSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { collectionFile } from "./collection-file.ts";

export interface GivenFile {
  /** Under `${given}`. */
  path: string;
  /** A picture of this one color: two of the same color are the same picture. */
  color?: string;
  /** What a file that is no picture holds. */
  text?: string;
  /** A symbolic link to this path under `${given}`. */
  link?: string;
  /** When it was made and last changed. */
  at?: string;
  /** It is a collection saved as one file. */
  collection?: GivenCollection;
}

/** A collection saved as one file (docs/protocols/collection-file.md). */
export interface GivenCollection {
  /** `squurl.json` without its first two fields. */
  record: Record<string, unknown>;
  /** The oldest reader that opens it; 1. */
  reads?: number;
  /** Its entries by name: a picture of one color, or a text, which is no picture. */
  entries: Readonly<Record<string, { color?: string; text?: string }>>;
  /** Its end is missing. */
  cut?: boolean;
}

/** One with a bit of everything, among it what a reader leaves out. */
const SMART_RING: GivenCollection = {
  record: {
    name: "Smart ring",
    color: "#e0c02b",
    cover: 1,
    inside: [{ name: "Surfaces", color: "#1f8a8b", cover: 0 }, { name: "The app" }],
    items: [
      {
        kind: "file",
        file: "Smart ring/001 Movement.gif",
        fileName: "movement.gif",
        color: "#8a6b3f",
        title: "Movement, seventeen jewels",
        author: "Orsund",
        source: "https://example.com/movement",
        sourceTitle: "Movement",
        tags: ["brass"],
        note: "The bridge.",
        details: [
          { x: 0.25, y: 0.25, width: 0.5, height: 0.5, words: "This curve" },
          { x: 0.9, y: 0.9, width: 0.5, height: 0.5, words: "Outside the picture" },
        ],
        description: {
          words: "A wristwatch movement under a loupe.",
          by: "agent",
          app: "Claude Code",
          language: "en",
        },
        in: [0, 1],
        later: { squurl: "says more here" },
      },
      // The same picture as Inspiration/cover.gif.
      {
        kind: "file",
        file: "Smart ring/002 Cover.gif",
        title: "Their title",
        tags: ["theirs"],
        note: "Their note.",
        description: { words: "Their words of it.", by: "person" },
      },
      { kind: "link", url: "https://example.com/ring", title: "The ring", in: [2] },
      { kind: "note", text: "Warm metal, cold light.", title: "Mood" },
      { kind: "hologram", file: "Smart ring/003 Later.holo" },
      { kind: "file", file: "Smart ring/004 Program.jpg" },
      { kind: "file", file: "Smart ring/001 Movement.gif", title: "The same entry again" },
      { kind: "file", file: "Smart ring/005 Missing.jpg" },
      { kind: "link", url: "javascript:alert(1)" },
      "no record",
    ],
  },
  entries: {
    "Smart ring/001 Movement.gif": { color: "#8b5a2b" },
    "Smart ring/002 Cover.gif": { color: "#d9542b" },
    "Smart ring/003 Later.holo": { text: "light" },
    "Smart ring/004 Program.jpg": { text: "#!/bin/sh\necho no picture\n" },
  },
};
const PLAIN = {
  record: { name: "Plain", items: [{ kind: "file", file: "Plain/001 A.gif" }] },
  entries: { "Plain/001 A.gif": { color: "#445566" } },
};

/** An item of an Eagle library: its record, and its picture beside it. */
function eagleItem(
  library: string,
  id: string,
  record: { name: string; ext: string } & Record<string, unknown>,
  picture: { color?: string; text?: string; name?: string } | null,
): GivenFile[] {
  const folder = `${library}/images/${id}.info`;
  const { name = `${record.name}.${record.ext}`, ...held } = picture ?? {};
  return [
    { path: `${folder}/metadata.json`, text: JSON.stringify({ id, ...record }) },
    ...(picture ? [{ path: `${folder}/${name}`, ...held }] : []),
  ];
}

const at = (time: string): number => Date.parse(time);

/** A picture of a color of its own, filed as `record` says. */
const eaglePicture = (library: string, id: string, record: Record<string, unknown>): GivenFile[] =>
  eagleItem(library, id, { name: id, ext: "gif", ...record }, { color: colorOf(library + id) });

function colorOf(text: string): string {
  let sum = 7;
  for (const char of text) sum = (sum * 31 + (char.codePointAt(0) as number)) % 0xffffff;
  return `#${sum.toString(16).padStart(6, "0")}`;
}

/**
 * Libraries in which nearly everything is hidden, each item in another way that could be missed: by
 * how an id or a flag is written, by an id that stands twice, by a folder around the folder.
 */
const HIDDEN: readonly GivenFile[] = [
  {
    path: "Hidden.library/metadata.json",
    text: JSON.stringify({
      folders: [
        { id: "O", name: "Open", password: "", children: null },
        { id: 7, name: "Number", password: "x" },
        { id: "KAB", name: "Capitals", password: 1234 },
        { id: "A", name: "Twice", children: [{ id: "B", name: "Inside" }] },
        { id: "A", name: "Twice", password: "x" },
        {
          id: "L",
          name: "Around",
          password: "x",
          children: [
            { id: "M", name: "Open", password: "", children: [{ id: "N", name: "Deep" }] },
          ],
        },
      ],
    }),
  },
  ...eaglePicture("Hidden.library", "open", { folders: ["O"], isDeleted: false }),
  ...eaglePicture("Hidden.library", "capitals", { folders: ["o", "gone"], isDeleted: 0 }),
  ...eaglePicture("Hidden.library", "nowhere", { folders: [null, ""], isDeleted: null }),
  ...eaglePicture("Hidden.library", "L1", { folders: ["7"] }),
  ...eaglePicture("Hidden.library", "L2", { folders: [7] }),
  ...eaglePicture("Hidden.library", "L3", { folders: [" kab"] }),
  ...eaglePicture("Hidden.library", "L4", { folders: "KAB" }),
  ...eaglePicture("Hidden.library", "L5", { folders: [{ id: "L" }] }),
  ...eaglePicture("Hidden.library", "L6", { folders: ["B"] }),
  ...eaglePicture("Hidden.library", "L7", { folders: ["O", "N"] }),
  ...eaglePicture("Hidden.library", "L8", {
    folders: [...Array.from({ length: 300 }, (_, n) => `gone ${n}`), "L"],
  }),
  ...eaglePicture("Hidden.library", "T1", { isDeleted: 1 }),
  ...eaglePicture("Hidden.library", "T2", { isDeleted: "true" }),
  ...eaglePicture("Hidden.library", "T3", { folders: ["L"], isDeleted: true }),
  // Nobody can say where these are filed.
  ...eaglePicture("Hidden.library", "U1", { folders: [["L"]] }),
  ...eaglePicture("Hidden.library", "U2", { folders: { first: "L" } }),
  // A bookmark: it has no file.
  ...eagleItem("Hidden.library", "page", { name: "page", ext: "url" }, null),
  // The folder within the locked one is not to be read, so what is in it may be hidden.
  {
    path: "Unclear.library/metadata.json",
    text: JSON.stringify({
      folders: [
        { id: "O", name: "Open" },
        { id: "L", name: "Private", password: "x", children: { first: { id: "B" } } },
      ],
    }),
  },
  ...eaglePicture("Unclear.library", "open", { folders: ["O"] }),
  ...eaglePicture("Unclear.library", "nowhere", {}),
  ...eaglePicture("Unclear.library", "U1", { folders: ["O", "B"] }),
  // Without its list; and with it, called something else.
  { path: "Attic/chair.gif", color: "#334455" },
  ...eaglePicture("Attic/Gone.library", "K1", { isDeleted: true }),
  { path: "Attic/Renamed/metadata.json", text: '{ "folders": [] }' },
  ...eaglePicture("Attic/Renamed", "K1", { isDeleted: true }),
  ...eaglePicture("Attic/Renamed", "K2", {}),
];

/** Two folders whose whole way begins and ends alike, and is longer than a collection's name. */
const longWay = (round: string): string =>
  [
    "Archive/Quay/Everything we ever drew for the harbor festival and its many small friends",
    `Round ${round} of the posters, with the notes of everybody who had something to say about them`,
    "What went to the printer in the end, on paper",
  ].join("/");

/** Folders deeper than collections nest (scenario 185), on a disk and in an Eagle library. */
const DEEP: readonly GivenFile[] = [
  { path: "Archive/Harbor/harbor.gif", color: "#400001" },
  { path: "Archive/Harbor/Logos/logo.gif", color: "#400002" },
  { path: "Archive/Harbor/Logos/Old/2019/old.gif", color: "#400003" },
  { path: "Archive/Harbor/Logos 2/second.gif", color: "#400004" },
  { path: "Archive/Harbor/Type/type.gif", color: "#400005" },
  { path: "Archive/Harbor/Type/Notes/words.txt", text: "Nothing to look at.\n" },
  { path: `${longWay("one")}/one.gif`, color: "#400006" },
  { path: `${longWay("two")}/two.gif`, color: "#400007" },
  {
    path: "Deep.library/metadata.json",
    text: JSON.stringify({
      folders: [
        {
          id: "H",
          name: "Harbor",
          children: [
            { id: "T", name: "Type" },
            {
              id: "L",
              name: "Logos",
              children: [
                { id: "O", name: "Old", children: [{ id: "Y", name: "2019" }] },
                { id: "S", name: "Shut", password: "x", children: [{ id: "W", name: "Within" }] },
              ],
            },
            { id: "A", name: "Logos 2" },
          ],
        },
      ],
    }),
  },
  ...eaglePicture("Deep.library", "type", { folders: ["T"] }),
  ...eaglePicture("Deep.library", "logo", { folders: ["L"] }),
  ...eaglePicture("Deep.library", "old", { folders: ["Y", "A"] }),
  ...eaglePicture("Deep.library", "within", { folders: ["W"] }),
];

/** Made after Eagle's public description of its data, with nothing of Eagle's in it. */
const EAGLE: readonly GivenFile[] = [
  {
    path: "Work.library/metadata.json",
    text: JSON.stringify({
      folders: [
        {
          id: "F1",
          name: "Posters",
          children: [
            { id: "F2", name: "Swiss", children: [{ id: "F3", name: "1950s", children: [] }] },
          ],
        },
        { id: "F4", name: "Chairs", children: [] },
        { id: "F5", name: "Private", password: "secret", children: [] },
      ],
      smartFolders: [{ id: "S1", name: "Red", conditions: [] }],
      applicationVersion: "4.0.0",
    }),
  },
  ...eagleItem(
    "Work.library",
    "K1",
    {
      name: "teal-chair",
      ext: "gif",
      tags: ["Seating", "teal"],
      folders: ["F4", "F2"],
      annotation: "Seen in Ulm.",
      url: "https://example.com/chair",
      star: 5,
      modificationTime: at("2021-05-04T10:00:00.000Z"),
    },
    { color: "#1f8a8a" },
  ),
  // A preview stands beside it, as Eagle makes one.
  {
    path: "Work.library/images/K1.info/teal-chair_thumbnail.png",
    color: "#1f8a8b",
  },
  ...eagleItem(
    "Work.library",
    "K2",
    {
      name: "Grid / Zurich",
      ext: "gif",
      tags: ["seating", ""],
      folders: ["F3", "F2", "gone"],
      url: "file:///grid",
      star: 1,
      comments: [{ id: "c1", x: 1, y: 1, width: 4, height: 4, annotation: "The grid" }],
      modificationTime: at("2020-05-04T10:00:00.000Z"),
    },
    { color: "#c9b52a", name: "Grid _ Zurich.gif" },
  ),
  ...eagleItem(
    "Work.library",
    "K3",
    { name: "nowhere", ext: "gif", modificationTime: at("2019-05-04T10:00:00.000Z") },
    { color: "#5a4a8f" },
  ),
  // The same picture as Shelf/shelf.gif.
  ...eagleItem(
    "Work.library",
    "K4",
    {
      name: "again",
      ext: "gif",
      tags: ["teal"],
      folders: ["F4"],
      annotation: "Eagle's own words.",
      modificationTime: at("2018-05-04T10:00:00.000Z"),
    },
    { color: "#77aa33" },
  ),
  ...eagleItem(
    "Work.library",
    "K5",
    { name: "thrown", ext: "gif", folders: ["F4"], isDeleted: true },
    { color: "#300000" },
  ),
  ...eagleItem(
    "Work.library",
    "K6",
    { name: "secret", ext: "gif", folders: ["F4", "F5"] },
    { color: "#003000" },
  ),
  ...eagleItem("Work.library", "K7", { name: "Grotesk", ext: "ttf" }, { text: "no font" }),
  ...eagleItem("Work.library", "K8", { name: "lost", ext: "gif" }, null),
  { path: "Work.library/images/K9.info/metadata.json", text: '{ "id": "K9", "name": ' },
  { path: "Work.library/images/K9.info/half.gif", color: "#000030" },
  ...HIDDEN,
  { path: "Damaged.library/metadata.json", text: "" },
  ...eagleItem("Damaged.library", "K1", { name: "a", ext: "gif" }, { color: "#111111" }),
  { path: "Shelf/shelf.gif", color: "#77aa33" },
  { path: "Shelf/Old.library/metadata.json", text: '{ "folders": [] }' },
  ...eagleItem("Shelf/Old.library", "K1", { name: "old", ext: "gif" }, { color: "#222222" }),
];

export const GIVEN_FILES: readonly GivenFile[] = [
  { path: "Inspiration/cover.gif", color: "#d9542b", at: "2016-03-12T10:00:00.000Z" },
  { path: "Inspiration/notes.txt", text: "Printer opens at nine.\n" },
  { path: "Inspiration/.hidden.gif", color: "#101010" },
  { path: "Inspiration/linked.gif", link: "loose.gif" },
  { path: "Inspiration/Posters/poster.gif", color: "#2b6cd9", at: "2018-07-01T10:00:00.000Z" },
  { path: "Inspiration/Posters/Swiss/grid.gif", color: "#e0c02b", at: "2020-01-05T10:00:00.000Z" },
  {
    path: "Inspiration/Posters/Swiss/1950s/zurich.gif",
    color: "#3a8f4f",
    at: "2012-11-30T10:00:00.000Z",
  },
  { path: "Inspiration/Type/again.gif", color: "#d9542b", at: "2014-02-02T10:00:00.000Z" },
  { path: "Inspiration/Type/type.gif", color: "#7a3ad9", at: "2022-09-09T10:00:00.000Z" },
  { path: "Inspiration/Sketch.app/icon.gif", color: "#202020" },
  { path: "Notes/readme.txt", text: "No pictures here.\n" },
  { path: "loose.gif", color: "#8fd0c8", at: "2019-04-04T10:00:00.000Z" },
  // More than one part of a move, the first of which makes both collections.
  ...Array.from({ length: 120 }, (_, n) => ({
    path: `Many/${n % 2 ? "Odd" : "Even"}/${n}.gif`,
    color: `#0000${n.toString(16).padStart(2, "0")}`,
    at: new Date(Date.UTC(2017, 0, 200 - n)).toISOString(),
  })),
  ...EAGLE,
  ...DEEP,
  { path: "Smart ring.squurl", collection: SMART_RING },
  { path: "Mailed.zip", collection: PLAIN },
  { path: "Newer.squurl", collection: { ...PLAIN, reads: 99 } },
  { path: "Cut.squurl", collection: { ...PLAIN, cut: true } },
  { path: "Words.squurl", text: "Not a collection.\n" },
];

/** A folder with nothing in it. */
export const GIVEN_EMPTY = "Inspiration/Empty";

/** A GIF of one pixel. */
export function pixel(color: string): Uint8Array {
  const rgb = [1, 3, 5].map((i) => Number.parseInt(color.slice(i, i + 2), 16));
  const head = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 0, 1, 0, 0x80, 0, 0];
  return new Uint8Array([
    ...head,
    ...rgb,
    0,
    0,
    0,
    0x2c,
    ...[0, 0, 0, 0, 1, 0, 1, 0, 0],
    ...[2, 2, 0x44, 1, 0, 0x3b],
  ]);
}

/** Makes the folders inside `root`, for a core that reads the disk. */
export function makeGivenFolders(root: string): void {
  mkdirSync(join(root, GIVEN_EMPTY), { recursive: true });
  for (const file of GIVEN_FILES) {
    const path = join(root, file.path);
    mkdirSync(dirname(path), { recursive: true });
    if (file.link) symlinkSync(join(root, file.link), path);
    else if (file.collection) writeFileSync(path, collectionFile(file.collection));
    else writeFileSync(path, file.color ? pixel(file.color) : (file.text ?? ""));
    if (file.at) utimesSync(path, new Date(file.at), new Date(file.at));
  }
}
