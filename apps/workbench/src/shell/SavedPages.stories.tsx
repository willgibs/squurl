// A link that carries a picture of its page, among images, notes and links without one: in the
// grid at each card size, on a board, on a collection's shelf, in Sort and in Rediscover. The pages
// are invented, drawn from the museum pictures (media/pages); no real site is shown.
import { App, type BoardPictureOut, type HostServices, type InitialState } from "@squurl/app";
import "@squurl/app/styles.css";
import type { BoardID, Item, ItemID, NodeID } from "@squurl/api/types";
import { layStill, type StillBoard } from "@squurl/app/board-still";
import { samplePicture } from "@squurl/app/sample";
import { createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useEffect, useRef, useState } from "react";
import museum from "../../museum/library.json";
import { storyHost } from "./fakeHost.ts";
import almanac from "./media/pages/almanac.jpg";
import cyan from "./media/pages/cyan.jpg";
import ember from "./media/pages/ember.jpg";
import idle from "./media/pages/idle.jpg";
import index from "./media/pages/index.jpg";
import marl from "./media/pages/marl.jpg";
import ondel from "./media/pages/ondel.jpg";
import paperfield from "./media/pages/paperfield.jpg";
import petal from "./media/pages/petal.jpg";
import tarn from "./media/pages/tarn.jpg";
import weft from "./media/pages/weft.jpg";

type Size = "small" | "medium" | "large";
type Show = "grid" | "shapes" | "board" | "collections" | "sort" | "rediscover" | "drawn";
interface Setup {
  size: Size;
  show: Show;
}

interface Page {
  src: string;
  url: string;
  title?: string;
  color: number;
}

const LONG =
  "Forty loud lilies, tulips and other bulbs that do not behave, with planting depths, flowering months and what to do when the squirrels arrive first — Saffron Hill Seeds";

/**
 * A page of plain shapes: its ground, and what stands on it in `ink`, by hundredths of its width.
 * Its sizes are whole times a card's at Medium in the picture matrix (249 px), and the shapes begin
 * and end on whole pixels there: WebKit softens an edge between two pixels in more than one way.
 */
function drawn(w: number, h: number, ground: string, ink: string, wide = 40): string {
  const canvas = Object.assign(document.createElement("canvas"), { width: w, height: h });
  const g = canvas.getContext("2d");
  if (!g) return "";
  g.fillStyle = ground;
  g.fillRect(0, 0, w, h);
  g.fillStyle = ink;
  const whole = (n: number) => Math.round(n / 4) * 4;
  const block = (x: number, y: number, bw: number, bh: number) =>
    g.fillRect(whole((x * w) / 100), whole(y), whole((bw * w) / 100), whole(bh));
  block(4, 40, 12, 12);
  for (const x of [72, 80, 88]) block(x, 40, 6, 12);
  block(4, 152, wide, 68);
  block(4, 260, 26, 12);
  block(4, 288, 22, 12);
  block(56, 152, 40, Math.max(120, h - 210));
  return canvas.toDataURL("image/png");
}

const PAGES: Record<string, Page> = {
  white: {
    src: drawn(996, 664, "#ffffff", "#1a1a1a"),
    url: "https://white.example/",
    title: "A white page",
    color: 0xffffff,
  },
  dark: {
    src: drawn(996, 664, "#141416", "#e8e8ea"),
    url: "https://dark.example/",
    title: LONG,
    color: 0x141416,
  },
  tall: {
    src: drawn(498, 1096, "#efe4da", "#8a3b2a", 48),
    url: "https://tall.example/on/a/phone",
    title: "Taller than a card shows",
    color: 0xefe4da,
  },
  wide: {
    src: drawn(1596, 360, "#dfe7df", "#2c4a3a"),
    url: "https://wide.example/",
    title: "Wider than one shows",
    color: 0xdfe7df,
  },
  untitled: {
    src: drawn(996, 664, "#f7f4ea", "#44506a"),
    url: "https://untitled.example/archive/plates/",
    color: 0xf7f4ea,
  },
  ondel: { src: ondel, url: "https://ondel.example/", title: "Ondel Glassworks", color: 0x1a1a1b },
  paperfield: {
    src: paperfield,
    url: "https://paperfield.example/faces/mollen",
    title: "Mollen, a wide sans in nine weights",
    color: 0xffffff,
  },
  ember: { src: ember, url: "https://saffronhill.example/bulbs", title: LONG, color: 0xe4512b },
  tarn: {
    src: tarn,
    url: "https://tarn.example/",
    title: "tarn — bowls and vases",
    color: 0xbfc4c2,
  },
  petal: {
    src: petal,
    url: "https://petalpost.example/",
    title: "Flowers by letterbox",
    color: 0xefe9ea,
  },
  marl: {
    src: marl,
    url: "https://marl.example/houses",
    title: "Marl Architects",
    color: 0x7f746a,
  },
  index: { src: index, url: "https://plates.example/archive/plates/", color: 0xffffff },
  almanac: {
    src: almanac,
    url: "https://slowalmanac.example/",
    title: "The Slow Almanac",
    color: 0xf4efe4,
  },
  idle: {
    src: idle,
    url: "https://idlechair.example/",
    title: "Idle Chair Company",
    color: 0x53555a,
  },
  weft: { src: weft, url: "https://weftwork.example/", title: "Weftwork Mill", color: 0x26332a },
  cyan: {
    src: cyan,
    url: "https://shadowgraph.example/folio",
    title: "Leaves, printed by the sun",
    color: 0x1f6fa8,
  },
};

/** The newest saves, newest first: a page, the next image of the library, a note or a bare link. */
const ORDER: Record<"grid" | "shapes" | "drawn", readonly string[]> = {
  drawn: [
    "white",
    "dark",
    "untitled",
    "link:https://quietpress.example/|How a small press keeps its margins",
    "tall",
    "wide",
    "note:Two colors and the paper. Nothing else.",
    "link:https://linden-archive.example/specimens/1931/wood-letter",
  ],
  grid: [
    "ondel",
    "+",
    "note:Two colors and the paper. Nothing else.",
    "paperfield",
    "+",
    "tarn",
    "link:https://linden-archive.example/specimens/1931/wood-letter",
    "+",
    "ember",
    "+",
    "almanac",
    "+",
    "link:https://quietpress.example/|How a small press keeps its margins",
    "idle",
    "+",
    "petal",
    "+",
    "marl",
    "cyan",
    "+",
    "index",
    "+",
    "weft",
  ],
  shapes: ["paperfield", "ondel", "index", "ember", "petal", "marl", "almanac", "weft"],
};

const FILES = new Map(museum.items.map((item) => [item.sourceUrl, item.file]));
const SOURCES = new Map(Object.values(PAGES).map((p) => [p.url, p.src]));

const mediaUrl: HostServices["mediaUrl"] = (item, use, size) => {
  if (item.kind === "url") return item.width > 0 ? SOURCES.get(item.url ?? "") : undefined;
  const file = item.sourceUrl === undefined ? undefined : FILES.get(item.sourceUrl);
  return file === undefined ? undefined : samplePicture(file, use, size);
};

/** The page's picture as the extension sends it. */
async function pictureOf(page: Page): Promise<{ base64: string }> {
  const bytes = new Uint8Array(await (await fetch(page.src)).arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { base64: btoa(binary) };
}

async function fill(library: MockLibrary, order: readonly string[]): Promise<Map<string, ItemID>> {
  const core = createCoreClient(inProcessTransport(library.connect()));
  const images = [...library.tables.item.values()].sort((a, b) => b.addedAt - a.addedAt);
  const ids = new Map<string, ItemID>();
  let at = Date.now();
  let next = 0;
  for (const what of order) {
    at -= 60_000;
    if (what === "+") {
      const row = images[next++];
      if (row) row.addedAt = at;
      continue;
    }
    const [kind, rest = ""] = what.split(/:(.*)/s);
    const page = PAGES[what];
    const [url = "", title] = rest.split("|");
    const { outcomes } = await core.call("items.add", {
      inputs: [
        kind === "note"
          ? { kind: "note", text: rest }
          : page
            ? {
                kind: "url",
                url: page.url,
                picture: await pictureOf(page),
                ...(page.title ? { title: page.title } : {}),
              }
            : { kind: "url", url, ...(title ? { title } : {}) },
      ],
    });
    const id = outcomes[0]?.status === "added" ? outcomes[0].id : undefined;
    const row = id && library.tables.item.get(id);
    if (!row) continue;
    row.addedAt = at;
    ids.set(what, row.id);
    if (page) row.color = page.color;
  }
  return ids;
}

/** Takes a board's picture and draws nothing. */
const drawsNothing: BoardPictureOut = {
  ready: async () => {},
  save: async () => true,
  copy: async () => {},
  dragOut: async () => "copy",
};

function SavedPages({ size, show }: Setup): ReactElement {
  const [env] = useState(() => {
    const library = new MockLibrary(show === "drawn" ? { items: 0 } : { library: museum });
    const client = createCoreClient(inProcessTransport(library.connect()));
    const host = {
      ...storyHost({ mediaUrl }, true, { "grid.cardSize": JSON.stringify(size) }),
      // As in the Mac app, so that Export Picture shows the pages in what would come out.
      ...(show === "board" && { boardPicture: drawsNothing }),
    };
    return { library, client, host };
  });
  const [initial, setInitial] = useState<InitialState | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, before the window opens.
  useEffect(() => {
    void (async () => {
      const ids = await fill(
        env.library,
        ORDER[show === "shapes" || show === "drawn" ? show : "grid"],
      );
      const { client, library } = env;
      if (show === "collections") {
        const named: Record<string, readonly string[]> = {
          "Front pages": ["ondel", "paperfield", "tarn", "ember", "petal", "marl"],
          Studios: [
            "almanac",
            "idle",
            "weft",
            "link:https://quietpress.example/|How a small press keeps its margins",
          ],
        };
        for (const c of (await client.call("collections.list", {})).collections)
          if (!c.parentId) await client.call("collections.delete", { id: c.id });
        for (const [name, keys] of Object.entries(named)) {
          const { collection } = await client.call("collections.create", { name });
          const itemIds = keys.flatMap((k) => ids.get(k) ?? []);
          await client.call("collections.addItems", { id: collection.id, itemIds });
        }
        return setInitial({ mode: "collections" });
      }
      if (show === "rediscover") {
        // The pages and a few pictures, each old enough and a week apart; nothing else is there.
        const kept = [...library.tables.item.values()]
          .filter((row) => row.width > 0)
          .sort((a, b) => b.addedAt - a.addedAt)
          .slice(0, 14);
        for (const id of [...library.tables.item.keys()])
          if (!kept.some((row) => row.id === id)) library.tables.item.delete(id);
        kept.forEach((row, i) => {
          row.addedAt -= (60 + 7 * i) * 86_400_000;
        });
      }
      if (show !== "board") return setInitial({ view: "all" });
      const { board } = await client.call("boards.create", { name: "Front pages" });
      const images = [...library.tables.item.values()].filter((r) => r.kind === "image");
      const itemIds = [
        "ondel",
        0,
        "paperfield",
        "tarn",
        3,
        "ember",
        "petal",
        5,
        "marl",
        "link:https://linden-archive.example/specimens/1931/wood-letter",
        "almanac",
        8,
        "cyan",
      ].flatMap((k) => (typeof k === "number" ? images[k]?.id : ids.get(k)) ?? []);
      await client.call("boards.addItems", {
        id: board.id as BoardID,
        itemIds,
        layout: "rows",
      });
      setInitial({ mode: "boards", board: board.id } as InitialState);
    })();
  }, []);
  return initial ? (
    <App client={env.client} host={env.host} initial={initial} />
  ) : (
    <div data-settling="" />
  );
}

const MANY = 600;

/** A board of many pages laid out for its picture, as the Mac app does it, with the number of those
 * that were drawn at the moment it said it was done. */
function ManyInAPicture(): ReactElement {
  const host = useRef<HTMLDivElement>(null);
  const [drawn, setDrawn] = useState<number | null>(null);
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const { src, url, title } = PAGES.almanac as Page;
    const size = { width: 1200, height: 800 };
    const records = [
      { id: "itm_page", kind: "url", url, title, mime: "image/jpeg", ...size } as unknown as Item,
      { id: "itm_note", kind: "note", note: "Two colors.", width: 0, height: 0 } as unknown as Item,
    ];
    const nodes = Array.from({ length: MANY }, (_, i) => ({
      id: `nod_${i}` as NodeID,
      x: (i % 30) * 300,
      y: Math.floor(i / 30) * 240,
      w: 270,
      h: 200,
      z: i,
      item: { itemId: (records[i === 0 ? 1 : 0] as Item).id },
    }));
    const items = records.map(({ id, kind, width, height }) => ({ id, kind, width, height }));
    const board: StillBoard = {
      nodes,
      items,
      records,
      missing: [],
      scale: 1,
      maxSide: 1200,
      background: "light",
    };
    void layStill(el, board, (item) => (item.width > 0 ? src : undefined)).then(() =>
      setDrawn(el.querySelectorAll(".sq-node__face > *").length),
    );
    return () => el.replaceChildren();
  }, []);
  return (
    <div
      ref={host}
      data-drawn={drawn ?? undefined}
      data-settling={drawn === null ? "" : undefined}
    />
  );
}

export default {
  title: "App/Saved pages",
  component: SavedPages,
  parameters: { layout: "fullscreen" },
  tags: ["no-snap"],
  args: { size: "medium", show: "grid" },
} satisfies Meta<typeof SavedPages>;
type Story = StoryObj<typeof SavedPages>;

export const Medium: Story = {};
/** Every shape beside a link without a picture and a note, in the picture matrix: no photograph. */
export const Drawn: Story = { args: { show: "drawn" }, tags: ["!no-snap", "snap-wide"] };
export const Small: Story = { args: { size: "small" } };
export const Large: Story = { args: { size: "large" } };
/** A white page, a dark one, one with no title, a very long title, a very narrow window's picture
 * and a very wide one's. */
export const Shapes: Story = { args: { show: "shapes" } };
export const OnBoard: Story = { args: { show: "board" } };
export const OnShelves: Story = { args: { show: "collections" } };
/** Open Sort and Rediscover from their tabs. */
export const ToSort: Story = { args: { show: "sort" } };
export const ToRediscover: Story = { args: { show: "rediscover" } };
export const ManyInPicture: Story = { render: () => <ManyInAPicture /> };
