// The small pictures beside the names of collections and boards, on a library of what is hard for
// them: pages with white grounds, notes alone, nothing but dark pictures, a single save, nothing at
// all, names that are too long, and two hundred collections.
import { App, type HostServices, type InitialState } from "@squurl/app";
import "@squurl/app/styles.css";
import { samplePicture } from "@squurl/app/sample";
import { createCoreClient, inProcessTransport } from "@squurl/core-client";
import { type GivenBoard, MockLibrary } from "@squurl/core-mock";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useState } from "react";
import museum from "../../museum/library.json";
import { storyPreferences } from "./fakeHost.ts";
import almanac from "./media/pages/almanac.jpg";
import index from "./media/pages/index.jpg";
import ondel from "./media/pages/ondel.jpg";
import paperfield from "./media/pages/paperfield.jpg";
import petal from "./media/pages/petal.jpg";

interface Setup {
  /** Collections in all, the odd ones first. */
  collections?: number;
  initial?: InitialState;
  /** Names of what was opened last, the newest first. */
  recent?: string[];
}

const MIN = 60_000;
const DAY = 1440 * MIN;
const PAGES = { paperfield, index, almanac, petal, ondel } as const;
const GROUND: Record<keyof typeof PAGES, number> = {
  paperfield: 0xffffff,
  index: 0xffffff,
  almanac: 0xf4efe4,
  petal: 0xefe9ea,
  ondel: 0x1a1a1b,
};
const LONG = "Everything for the autumn catalogue, first and second round, with what came back";

/** Each collection's saves, the newest first: pictures, `page:` and `note:`. */
const COLLECTIONS: Record<string, readonly string[]> = {
  "White page last": ["page:paperfield", "met-37193", "aic-130521", "cma-156858"],
  "Same page last": ["page:paperfield", "cma-83459", "aic-10902", "met-670804"],
  "Only pages": ["page:index", "page:paperfield", "page:almanac", "page:petal"],
  "Only notes": ["note:one", "note:two", "note:three"],
  "Only dark pictures": ["cma-93173", "aic-51263", "met-929087", "met-449686", "cma-142716"],
  "One save": ["aic-79763"],
  "Nothing yet": [],
  [LONG]: ["page:ondel", "met-855479", "cma-153760", "met-708072"],
  Posters: ["cma-171561", "cma-142626", "cma-129201", "met-433565"],
  Dress: ["met-398882", "aic-135607", "met-125954"],
};

const DARK = [...(COLLECTIONS["Only dark pictures"] ?? [])];
const BOARDS: GivenBoard[] = [
  board("Poster wall", ["aic-67194", "cma-129201", "aic-13602", "cma-143846", "cma-153129"]),
  board("One large picture", ["cma-83459", "met-37193", "aic-130521"], [3, 0.5]),
  board("Ideas", []),
  board("Loose ends", ["page:paperfield", "page:index", "page:almanac", "note:one"]),
  board("Dark", DARK),
  { ...board("Words", []), words: [{ x: 0, y: 0, w: 300, h: 60, text: "Quiet, warm, low" }] },
  board(
    "Everything so far",
    museum.items.slice(0, 60).map((i) => i.file),
  ),
];

/** The first `scale[0]` times its size and the others `scale[1]` times, or all as they come. */
function board(name: string, pictures: string[], scale?: [number, number]): GivenBoard {
  const block = (some: string[], x: number, times?: number) => ({
    layout: "rows" as const,
    at: { x, y: 0 },
    pictures: some,
    ...(times ? { scale: times } : {}),
  });
  const blocks = scale
    ? [block(pictures.slice(0, 1), 0, scale[0]), block(pictures.slice(1), 2400, scale[1])]
    : pictures.length > 0
      ? [block(pictures, 0)]
      : [];
  return { name, age: DAY, blocks };
}

function libraryOf(collections: number): MockLibrary {
  const known = new Map(museum.items.map((i) => [i.file, i]));
  const inside = new Map(Object.entries(COLLECTIONS));
  for (let n = 1; inside.size < collections; n++)
    inside.set(
      `Folder ${n}`,
      museum.items.slice((n * 7) % 170, ((n * 7) % 170) + 1 + (n % 5)).map((i) => i.file),
    );
  const ages = new Map<string, { age: number; collections: string[] }>();
  for (const [name, files] of inside)
    files.forEach((file, i) => {
      const at = ages.get(file) ?? { age: (i + 1) * DAY, collections: [] };
      at.collections.push(name);
      ages.set(file, at);
    });
  for (const { file } of museum.items)
    if (!ages.has(file)) ages.set(file, { age: 40 * DAY + ages.size * MIN, collections: [] });
  const library = new MockLibrary({
    library: {
      collections: [...inside.keys()].map((name) => ({ name })),
      items: [...ages].map(([file, at]) => {
        const picture = known.get(file);
        if (picture) return { ...picture, ...at };
        const page = file.slice(5) as keyof typeof PAGES;
        const color = GROUND[page];
        return {
          ...at,
          file,
          title: file,
          sourceUrl: `https://${page}.example/`,
          ...(color === undefined
            ? { width: 0, height: 0 }
            : { width: 1280, height: 800, palette: [{ color, share: 900 }] }),
        };
      }),
      boards: BOARDS,
    },
  });
  // A library given whole holds pictures: these are the pages and the notes among them.
  for (const row of library.tables.item.values()) {
    if (row.title?.startsWith("page:")) Object.assign(row, { kind: "url", url: row.sourceUrl });
    if (row.title?.startsWith("note:"))
      Object.assign(row, { kind: "note", note: "Two colors and the paper.", color: undefined });
  }
  return library;
}

const FILES = new Map(museum.items.map((i) => [i.sourceUrl, i.file]));
const mediaUrl: HostServices["mediaUrl"] = (item, use, size) => {
  const page = /^https:\/\/(\w+)\.example/.exec(item.sourceUrl ?? "")?.[1];
  if (page) return PAGES[page as keyof typeof PAGES];
  const file = FILES.get(item.sourceUrl ?? "");
  return file === undefined ? undefined : samplePicture(file, use, size);
};

function MarksStory({ collections = 0, initial, recent = [] }: Setup): ReactElement {
  const [env] = useState(() => {
    const library = libraryOf(collections);
    const { collection, board, item } = library.tables;
    const named = [
      ...[...collection.values(), ...board.values()].map((x) => [x.name, x.id] as const),
      ...[...item.values()].map((x) => [x.title ?? "", x.id] as const),
    ];
    const ids = recent.flatMap((name) => named.find(([n]) => n === name)?.[1] ?? []);
    const kept = { [`palette.recent:${library.id}`]: JSON.stringify(ids) };
    return {
      client: createCoreClient(inProcessTransport(library.connect())),
      host: { mediaUrl, preferences: storyPreferences(kept) } satisfies HostServices,
    };
  });
  return <App client={env.client} host={env.host} {...(initial ? { initial } : {})} />;
}

export default {
  title: "App/Marks",
  component: MarksStory,
  parameters: { layout: "fullscreen" },
  tags: ["no-snap"],
} satisfies Meta<typeof MarksStory>;
type Story = StoryObj<typeof MarksStory>;

export const Odd: Story = { args: { initial: { mode: "collections" } } };
export const TwoHundred: Story = { args: { collections: 200, initial: { mode: "collections" } } };

const recent = [
  "Poster wall",
  "Same page last",
  museum.items.find((i) => i.file === "aic-67194")?.title ?? "",
  LONG,
  "Loose ends",
  "note:one",
  "Only dark pictures",
];
export const Recent: Story = { args: { recent } };
