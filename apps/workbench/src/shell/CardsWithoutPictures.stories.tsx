// A save without a picture shows what it is (lane KC1). The real core sends no picture for a
// note or a link and none for a file it cannot read or a video it cannot make a frame from; this
// stand-in host does the same: no address for a note or a link, an address that fails to load for
// the file and the video. The newest six saves are rewritten to the cases the real core makes
// (sizes included: a note its 800 by 600 placeholder, which the core answers as no size and how much
// text it holds, a link and a file 0 by 0, a video 640 by 360). Every
// picture is drawn here in code (SVG); no image file is used.
import { App, type HostServices } from "@squurl/app";
import { Selection } from "@squurl/app/grid";
import "@squurl/app/styles.css";
import type { Event, Item, ItemID } from "@squurl/api/types";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useEffect, useState } from "react";
import { storyHost } from "./fakeHost.ts";

type Size = "small" | "medium" | "large";
type Show = "grid" | "notes" | "selected" | "missing" | "trash";
interface Setup {
  size: Size;
  show: Show;
}

declare global {
  interface Window {
    /** The six saves by case, and `fix(id)`: the host now has a picture for it, and a
     * `media.ready` names it (as the core does once a picture is made). */
    __cardsWithoutPictures?: {
      ids: Record<Case, ItemID>;
      fix(id: ItemID): void;
    };
  }
}

type Case = "note" | "noteWord" | "link" | "linkBare" | "file" | "video";

const LONG_NOTE = [
  "Kerning notes: tighten the wordmark at small sizes.",
  "",
  "The pair r and n reads as m below 12 px, so open it by a hair. The a and the y sit too far apart in the light weight; bring them in and check against the bold.",
  "",
  "Next: try the tighter cut on the poster series, then on the phone screens.",
  "",
  "word ".repeat(4000),
].join("\n");

const LONG_TITLE =
  "Type specimens from the foundry archive, with every weight, the italics and the small capitals set at display and text sizes across six decades of printing";

const LONG_NAME = `${"festival-poster-final-final-approved-by-everyone-".repeat(5)}v12.mkv`;

/** The newest six saves become the cases the real core makes. */
function rewrite(library: MockLibrary): Record<Case, ItemID> {
  const rows = [...library.tables.item.values()]
    .filter((r) => r.trashedAt === undefined && r.hiddenAt === undefined)
    .sort((a, b) => (a.addedAt < b.addedAt ? 1 : -1));
  const cases: [Case, Partial<(typeof rows)[number]>][] = [
    ["note", { kind: "note", title: "Kerning notes", note: LONG_NOTE, width: 800, height: 600 }],
    ["link", { kind: "url", title: LONG_TITLE, url: "https://www.example.com/specimens/archive" }],
    ["file", { kind: "file", fileName: LONG_NAME, mime: "application/octet-stream" }],
    ["noteWord", { kind: "note", note: "Kerning", width: 800, height: 600 }],
    ["linkBare", { kind: "url", url: "https://example.org/type-specimens?ref=feed" }],
    ["video", { kind: "video", fileName: "clip.avi", mime: "video/avi", duration: 2 }],
  ];
  const sizes: Record<Case, [number, number]> = {
    note: [800, 600],
    noteWord: [800, 600],
    link: [0, 0],
    linkBare: [0, 0],
    file: [0, 0],
    video: [640, 360],
  };
  const ids = {} as Record<Case, ItemID>;
  cases.forEach(([name, over], i) => {
    const row = rows[i];
    if (!row) return;
    for (const k of [
      "title",
      "note",
      "url",
      "sourceUrl",
      "sourceTitle",
      "fileName",
      "mime",
    ] as const) {
      delete row[k];
    }
    Object.assign(row, over);
    if (row.url) row.sourceUrl = row.url;
    if (name === "file") row.byteSize = 2_100_000;
    else if (name === "video") row.byteSize = 117_000;
    else delete row.byteSize;
    [row.width, row.height] = sizes[name];
    ids[name] = row.id as ItemID;
  });
  return ids;
}

const PARAGRAPH =
  "Looking for a warmer red for the spring poster: somewhere between brick and vermilion. The woodblock prints have it; try those before the swatch book. Ask the printer whether the second pass can go down lighter, and whether the paper takes it without a varnish. If not, drop the gray and let the sheet do the work, as the old travel posters did when the ink ran short.";

/** Notes that wrap in their own ways: a word, a sentence, lengths about the old steps, a list,
 * paragraphs, capitals, one long word, emoji, and scripts of other widths and directions. */
const NOTES: readonly (string | { title: string; note: string })[] = [
  "Two colors and the paper. Nothing else.",
  PARAGRAPH.slice(0, 150),
  "Kerning",
  PARAGRAPH.slice(0, 159),
  PARAGRAPH.slice(0, 162),
  PARAGRAPH.slice(0, 262),
  `${PARAGRAPH} ${PARAGRAPH}`,
  "grey card\nloupe\nsheet numbers\nframe sizes\ncrops\nscans",
  `${PARAGRAPH.slice(0, 85)}.\n\n${PARAGRAPH.slice(87, 150)}`,
  { title: "Kerning notes", note: "Tighten AV and To; open the caps." },
  { title: "Spring poster", note: PARAGRAPH.slice(0, 200) },
  "WARM RED FOR THE SPRING POSTER, SOMEWHERE BETWEEN BRICK AND VERMILION.",
  "Donaudampfschifffahrtsgesellschaftskapit\u00e4n",
  "x".repeat(160),
  "\u{1f7e5}\u{1f7e7}\u{1f7e8} warm first, then \u{1f7e6}",
  "\u6625\u306e\u30dd\u30b9\u30bf\u30fc\u306e\u305f\u3081\u306b\u3001\u3082\u3046\u5c11\u3057\u6e29\u304b\u3044\u8d64\u3092\u63a2\u3057\u3066\u3044\u308b\u3002",
  "\u05e9\u05e0\u05d9 \u05e6\u05d1\u05e2\u05d9\u05dd \u05d5\u05d4\u05e0\u05d9\u05d9\u05e8. \u05e9\u05d5\u05dd \u05d3\u05d1\u05e8 \u05d0\u05d7\u05e8.",
  "\u0623\u0628\u062d\u062b \u0639\u0646 \u0623\u062d\u0645\u0631 \u0623\u062f\u0641\u0623 \u0644\u0645\u0644\u0635\u0642 \u0627\u0644\u0631\u0628\u064a\u0639: \u0634\u064a\u0621 \u0628\u064a\u0646 \u0627\u0644\u0637\u0648\u0628\u064a \u0648\u0627\u0644\u0642\u0631\u0645\u0632\u064a.",
];

/** The newest saves become the notes above, in their order. */
function writeNotes(library: MockLibrary): void {
  const rows = [...library.tables.item.values()].sort((a, b) => (a.addedAt < b.addedAt ? 1 : -1));
  NOTES.forEach((n, i) => {
    const row = rows[i];
    if (!row) return;
    for (const k of ["title", "url", "sourceUrl", "sourceTitle", "fileName", "mime"] as const)
      delete row[k];
    delete row.trashedAt;
    delete row.hiddenAt;
    Object.assign(row, { kind: "note", width: 800, height: 600 });
    Object.assign(row, typeof n === "string" ? { note: n } : n);
  });
}

const svg = (w: number, h: number, body: string) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`,
  )}`;

/** A field in the save's color with a disc, placed by its id. */
function art(it: Item): string {
  const w = it.width || 400;
  const h = it.height || 300;
  let n = 7;
  for (const ch of it.id) n = (n * 31 + ch.charCodeAt(0)) >>> 0;
  const fill = `#${(it.color ?? 0x8ea59b).toString(16).padStart(6, "0")}`;
  return svg(
    w,
    h,
    `<rect width="${w}" height="${h}" fill="${fill}"/>` +
      `<circle cx="${((25 + (n % 50)) * w) / 100}" cy="${((25 + ((n >>> 7) % 45)) * h) / 100}" r="${((12 + ((n >>> 13) % 18)) * Math.min(w, h)) / 100}" fill="#F6F1E8" fill-opacity="0.85"/>`,
  );
}

/** An address that never loads: what a variant the core never made answers (404). */
const BROKEN = "data:image/png;base64,AAAA";

function makeHost(fixed: Set<ItemID>): HostServices["mediaUrl"] {
  return (it) => {
    if (fixed.has(it.id)) return art(it);
    if (it.kind === "note" || it.kind === "url" || it.kind === "post") return undefined;
    if (it.kind === "file" || (it.kind === "video" && it.fileName === "clip.avi")) return BROKEN;
    return art(it);
  };
}

/** The mock's client, with `media.ready` sent on demand and chosen originals called missing. */
function standIn(real: CoreClient, missing: Set<ItemID>): CoreClient & { ready(id: ItemID): void } {
  const handlers = new Set<(e: Event) => void>();
  return {
    ready: (id) => {
      const e = { event: "media.ready", at: new Date().toISOString(), itemIds: [id] };
      for (const h of handlers) h({ ...e, truncated: false, variants: ["thumb768"] } as Event);
    },
    subscribe: (h) => {
      handlers.add(h);
      const off = real.subscribe(h);
      return () => {
        handlers.delete(h);
        off();
      };
    },
    onReconnect: (h) => real.onReconnect?.(h) ?? (() => {}),
    call: ((command: string, ...args: unknown[]) => {
      const p = args[0] as { ids: ItemID[]; variant: string };
      if (command === "items.media" && p.variant === "original") {
        const gone = p.ids.filter((id) => missing.has(id));
        return Promise.resolve({ media: [], missing: gone, pending: [] });
      }
      return (real.call as (c: string, ...a: unknown[]) => Promise<unknown>)(command, ...args);
    }) as CoreClient["call"],
  };
}

const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
async function until<T>(get: () => T | null | undefined | false): Promise<T> {
  for (;;) {
    const v = get();
    if (v) return v;
    await frame();
  }
}
const settled = () =>
  !document.querySelector(".sq-shell [data-settling]:not([data-story-driving])") &&
  !document.querySelector(".sq-shell[data-settling]");
const cardOf = (id: ItemID) => {
  const ctl = window.__squurlShell?.grid?.controller;
  const idx = ctl?.rows.indexOf(id) ?? -1;
  return document.querySelector<HTMLElement>(`.sq-grid [data-idx='${idx}']`);
};

async function drive(show: Show, ids: Record<Case, ItemID>): Promise<void> {
  await until(settled);
  // Every case card the grid draws shows its words: not a count, since at 720 by 500 one column
  // of Large cards draws fewer than the six cases.
  await until(() => {
    const drawn = Object.values(ids)
      .map(cardOf)
      .filter((c) => c !== null);
    return drawn.length > 0 && drawn.every((c) => c.matches("[data-words]"));
  });
  if (show === "selected") {
    await until(() => cardOf(ids.link));
    window.__squurlShell?.grid?.controller.setSelection(Selection.of([ids.link, ids.file]));
    await until(() => cardOf(ids.link)?.querySelector(".sq-grid-tick"));
  }
  // A missing file says so in its words, with no mark (lane CD1).
  if (show === "missing")
    await until(() => cardOf(ids.file)?.matches("[data-missing][data-words]"));
  if (show === "trash") {
    const c = await until(() => cardOf(ids.file));
    c.dataset.preview = "hover";
    await until(() => c.querySelector(".sq-grid-caption"));
  }
  await frame();
  // A canceled animation's promise rejects; the story still settles.
  await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined)));
}

function CardsStory({ size, show }: Setup): ReactElement {
  const [env] = useState(() => {
    const library = new MockLibrary({ items: 40, seed: 3 });
    const ids = rewrite(library);
    if (show === "notes") writeNotes(library);
    if (show === "trash") {
      const row = library.tables.item.get(ids.file);
      if (row) row.trashedAt = Date.now() - 86_400_000;
    }
    const missing = new Set<ItemID>(show === "missing" ? [ids.file] : []);
    const client = standIn(createCoreClient(inProcessTransport(library.connect())), missing);
    const fixed = new Set<ItemID>();
    window.__cardsWithoutPictures = {
      ids,
      fix: (id) => {
        fixed.add(id);
        client.ready(id);
      },
    };
    const host = storyHost({ mediaUrl: makeHost(fixed) }, true, {
      "grid.cardSize": JSON.stringify(size),
    });
    return { client, ids, host };
  });
  const [driving, setDriving] = useState(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once per story.
  useEffect(() => {
    void drive(show, env.ids)
      .then(frame)
      .then(() => setDriving(false));
  }, []);
  return (
    <div style={{ display: "contents" }}>
      <App
        client={env.client}
        host={env.host}
        initial={{ view: show === "trash" ? "trash" : "all" }}
      />
      {driving ? <span data-settling="" data-story-driving="" hidden /> : null}
    </div>
  );
}

export default {
  title: "App/Cards without pictures",
  component: CardsStory,
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide"],
  args: { size: "medium", show: "grid" },
} satisfies Meta<typeof CardsStory>;
type Story = StoryObj<typeof CardsStory>;

/** The six cases first (a long note, a one-word note, a long-titled link, a bare link, a file
 * with a long name, a video with no frame), then saves with pictures: Medium cards. */
export const Mixed: Story = {};
/** Notes that wrap in their own ways: each fits its card, but the one of seven hundred characters. */
export const Notes: Story = { args: { show: "notes" }, tags: ["snap-height-1200"] };
/** For the interaction tests: the same at Small and at Large. */
export const NotesSmall: Story = { args: { show: "notes", size: "small" }, tags: ["no-snap"] };
export const NotesLarge: Story = { args: { show: "notes", size: "large" }, tags: ["no-snap"] };
/** The six at Small. */
export const Small: Story = { args: { size: "small" } };
/** The same at Large. */
export const Large: Story = { args: { size: "large" } };
/** A selected link and file: the tick sits clear of the first line. */
export const Selected: Story = { args: { show: "selected" } };
/** A file without a picture whose original is gone: its words faded, the mark at rest. */
export const Missing: Story = { args: { show: "missing" } };
/** A file without a picture in the Trash, its caption shown: the words end above it. */
export const Trash: Story = { args: { show: "trash" } };
/** The window at its smallest (720 by 500), Small cards. */
export const SmallestSmall: Story = {
  args: { size: "small" },
  tags: ["snap-width-720", "snap-height-500"],
};
/** The window at its smallest (720 by 500), Large cards. */
export const SmallestLarge: Story = {
  args: { size: "large" },
  tags: ["snap-width-720", "snap-height-500"],
};
