// A save without a picture opens as what it is, set as type on the ground: a
// note's words, a link's address, a file's type and name. The stand-in host does what the
// real core does: no address for a note or a link, one that fails to load for a file and for a
// video with no frame. The newest saves are rewritten to these cases. Every picture is drawn here
// in code (SVG); no image file is used.
import { App, type HostServices } from "@squurl/app";
import "@squurl/app/styles.css";
import type { Event, Item, ItemID } from "@squurl/api/types";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useEffect, useState } from "react";
import { storyHost } from "./fakeHost.ts";

export type PageCase =
  | "note"
  | "noteTitleOnly"
  | "noteTextOnly"
  | "noteEmpty"
  | "noteLongest"
  | "link"
  | "linkBare"
  | "post"
  | "file"
  | "fileLong"
  | "video"
  | "large";

interface Setup {
  open: PageCase | null;
  /** Under 832: the Inspector shown by its button. */
  toggle?: boolean;
  /** A browser's host: no Open in, no Show in Finder. */
  browser?: boolean;
  /** The opened save's original is missing: its panel wins. */
  missing?: boolean;
  /** Links have addresses a test answers as it likes (late, failing). */
  asked?: boolean;
}

declare global {
  interface Window {
    /**
     * The rewritten saves by case. `hold` keeps every later `items.get` waiting until `release`
     * (records that have not arrived yet); `add` adds a note as another app would and gives its
     * id; `ready` sends a `media.ready` for a save, as the core does once a picture is made.
     */
    __focusWithoutPictures?: {
      ids: Record<PageCase, ItemID>;
      hold(): void;
      release(): void;
      add(text: string): Promise<ItemID>;
      ready(id: ItemID): void;
    };
  }
}

const NOTE = [
  "Kerning notes: tighten the wordmark at small sizes.",
  "",
  "The pair r and n reads as m below 12 px, so open it by a hair. The a and the y sit too far apart in the light weight; bring them in and check against the bold.",
  "",
  "Next: try the tighter cut on the poster series, then on the phone screens.",
].join("\n");

const PARAGRAPH =
  "Set a paragraph in the text weight at fifteen on twenty-two and read it at arm's length; then set the same paragraph a size down and see which one the eye keeps. ";

/** 20,000 characters in paragraphs of about 600. */
const LONGEST = Array.from({ length: 34 }, (_, i) => `${i + 1}. ${PARAGRAPH.repeat(4)}`)
  .join("\n\n")
  .slice(0, 20_000);

/** 255 characters, the longest name the schema allows, ending in its extension. */
const LONG_NAME = `${"festival-poster-final-final-approved-by-everyone-".repeat(6).slice(0, 251)}.zip`;

const CASES: [PageCase, Partial<Item> & Record<string, unknown>, [number, number]][] = [
  ["note", { kind: "note", title: "Kerning notes", note: NOTE }, [800, 600]],
  ["noteTitleOnly", { kind: "note", title: "Grid studies for the spring issue" }, [800, 600]],
  [
    "noteTextOnly",
    { kind: "note", note: "Ask the printer for the uncoated stock samples." },
    [800, 600],
  ],
  ["noteEmpty", { kind: "note" }, [800, 600]],
  ["noteLongest", { kind: "note", title: "Reading at arm's length", note: LONGEST }, [800, 600]],
  [
    "link",
    {
      kind: "url",
      title: "Type specimens from the foundry archive",
      url: "https://www.example.com/specimens/archive/2026/poster-type?ref=feed",
    },
    [0, 0],
  ],
  ["linkBare", { kind: "url", url: "https://example.org/type-specimens?ref=feed" }, [0, 0]],
  [
    "post",
    {
      kind: "post",
      title: "Poster series in progress",
      url: "https://social.example.net/studio/posts/1120",
    },
    [0, 0],
  ],
  [
    "file",
    {
      kind: "file",
      fileName: "moodboard-assets.zip",
      mime: "application/zip",
      byteSize: 2_100_000,
    },
    [0, 0],
  ],
  [
    "fileLong",
    { kind: "file", fileName: LONG_NAME, mime: "application/octet-stream", byteSize: 0 },
    [0, 0],
  ],
  [
    "video",
    { kind: "video", fileName: "clip.avi", mime: "video/avi", duration: 2, byteSize: 117_000 },
    [640, 360],
  ],
  // Its header was refused, so the core knows no size of it.
  [
    "large",
    { kind: "image", fileName: "station-map.png", mime: "image/png", byteSize: 291_000 },
    [0, 0],
  ],
];

/** The newest saves become the cases the real core makes. */
function rewrite(library: MockLibrary): Record<PageCase, ItemID> {
  const rows = [...library.tables.item.values()]
    .filter((r) => r.trashedAt === undefined && r.hiddenAt === undefined)
    .sort((a, b) => (a.addedAt < b.addedAt ? 1 : -1));
  const ids = {} as Record<PageCase, ItemID>;
  CASES.forEach(([name, over, size], i) => {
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
      "byteSize",
    ] as const) {
      delete row[k];
    }
    Object.assign(row, over);
    if (row.url) row.sourceUrl = row.url;
    [row.width, row.height] = size;
    // None of these is a picture the real core reads, so none carries `analysis`, a palette or
    // anything to compare: the reading the row had as a picture goes with it.
    library.analysis.forget(row.id as ItemID);
    ids[name] = row.id as ItemID;
  });
  return ids;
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

const mediaUrl: HostServices["mediaUrl"] = (it) => {
  if (it.kind === "note" || it.kind === "url" || it.kind === "post") return undefined;
  if (it.kind === "file" || it.fileName === "clip.avi" || it.fileName === "station-map.png")
    return BROKEN;
  return art(it);
};

/** A link's picture at an address of its own for each use, which the interaction test answers. */
const askedUrl: HostServices["mediaUrl"] = (it, use) =>
  it.kind === "url" ? `/kc2-asked/${it.id}/${use}.png` : mediaUrl(it, use);

/** The hooks a test drives the stand-in client by (see `__focusWithoutPictures`). */
type Hooks = Pick<
  NonNullable<Window["__focusWithoutPictures"]>,
  "hold" | "release" | "add" | "ready"
>;

/** The mock's client, with chosen originals called missing and the test's hooks. */
function standIn(real: CoreClient, missing: Set<ItemID>): CoreClient & Hooks {
  const handlers = new Set<(e: Event) => void>();
  let held: (() => void)[] | null = null;
  /** What was added while records are held: the list asks where it belongs, and is answered that. */
  let placed = 0;
  const pass = (command: string, args: unknown[]) =>
    (real.call as (c: string, ...a: unknown[]) => Promise<unknown>)(command, ...args);
  return {
    hold: () => {
      held ??= [];
    },
    release: () => {
      const waiting = held ?? [];
      held = null;
      for (const go of waiting) go();
    },
    add: async (text) => {
      if (held) placed++;
      const r = (await pass("items.add", [{ inputs: [{ kind: "note", text }] }])) as {
        outcomes: { id?: ItemID }[];
      };
      return r.outcomes[0]?.id as ItemID;
    },
    ready: (id) => {
      const e = { event: "media.ready", at: new Date().toISOString(), itemIds: [id] };
      for (const h of handlers) h({ ...e, truncated: false, variants: ["thumbnail"] } as Event);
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
        // The mock calls every file's original missing; here only the chosen ones are.
        return Promise.resolve({ media: [], missing: gone, pending: [] });
      }
      if (command === "items.get" && held && placed-- <= 0) {
        const wait = held;
        return new Promise<void>((go) => wait.push(go)).then(() => pass(command, args));
      }
      return pass(command, args);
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
const animationsDone = () =>
  Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined)));

async function drive(setup: Setup, ids: Record<PageCase, ItemID>): Promise<void> {
  await until(settled);
  if (!setup.open) return;
  const c = await until(() => cardOf(ids[setup.open as PageCase]));
  c.focus();
  c.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  await until(() => document.querySelector(".sq-focus-controls"));
  await animationsDone();
  if (setup.toggle) {
    (
      await until(() => document.querySelector<HTMLElement>(".sq-focus-corner [aria-controls]"))
    ).click();
    await frame();
    await animationsDone();
  }
  await until(() => document.querySelector(".sq-focus-page, .sq-focus-failed"));
  const isFile = setup.open === "file" || setup.open === "fileLong" || setup.open === "large";
  if (isFile && !setup.browser && !setup.missing) {
    // The app's name arrives once `defaultApp` answers.
    await until(() =>
      document.querySelector(".sq-focus-page .sq-button")?.textContent?.match(/^Open in (?!def)/),
    );
  }
  await frame();
  await animationsDone();
}

function FocusPagesStory(setup: Setup): ReactElement {
  const [env] = useState(() => {
    const library = new MockLibrary({ items: 40, seed: 3 });
    const ids = rewrite(library);
    const missing = new Set<ItemID>(setup.missing && setup.open ? [ids[setup.open]] : []);
    const client = standIn(createCoreClient(inProcessTransport(library.connect())), missing);
    const { hold, release, add, ready } = client;
    window.__focusWithoutPictures = { ids, hold, release, add, ready };
    const host = storyHost(
      {
        mediaUrl: setup.asked ? askedUrl : mediaUrl,
        isTooLarge: (id) => Promise.resolve(id === ids.large),
      },
      !setup.browser,
    );
    return { client, ids, host };
  });
  const [driving, setDriving] = useState(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once per story.
  useEffect(() => {
    void drive(setup, env.ids)
      .then(frame)
      .then(() => setDriving(false));
  }, []);
  return (
    <div style={{ display: "contents" }}>
      <App client={env.client} host={env.host} initial={{ view: "all" }} />
      {driving ? <span data-settling="" data-story-driving="" hidden /> : null}
    </div>
  );
}

export default {
  title: "App/Focused view/Without pictures",
  component: FocusPagesStory,
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide"],
  args: { open: "note" },
} satisfies Meta<typeof FocusPagesStory>;
type Story = StoryObj<typeof FocusPagesStory>;

/** A note's own paragraphs, large, from the top of the stage; its title is in the label. */
export const Note: Story = {};
/** A note with a title and no text: the stage waits for its words. */
export const NoteTitleOnly: Story = { args: { open: "noteTitleOnly" } };
/** A note with text and no title: the text starts at the top. */
export const NoteTextOnly: Story = { args: { open: "noteTextOnly" } };
/** A note with neither. */
export const NoteEmpty: Story = { args: { open: "noteEmpty" } };
/** A note of 20,000 characters, at its top: it scrolls inside the stage. */
export const NoteLongest: Story = { args: { open: "noteLongest" } };
/** A link with no picture: its address large, and Open Link; its title is in the label. */
export const Link: Story = { args: { open: "link" } };
/** A link saved by its address alone: the address is all it says, once. */
export const LinkNoTitle: Story = { args: { open: "linkBare" } };
/** A post with no picture opens as a link does. */
export const Post: Story = { args: { open: "post" } };
/** A file with no preview: its type and name, Open in and Show in Finder. */
export const File: Story = { args: { open: "file" } };
/** A file named with 255 characters, 0 bytes: the name wraps whole. */
export const FileLongName: Story = { args: { open: "fileLong" } };
/** In a browser, which cannot open a file: there are no buttons. */
export const FileInBrowser: Story = { args: { open: "file", browser: true } };
/** A picture that would take too much memory: the file it is, why it is not seen, and its way out. */
export const TooLarge: Story = { args: { open: "large" } };
/** A file whose original is missing: that panel, not the file's page. */
export const MissingFile: Story = { args: { open: "file", missing: true } };
/** The window at its smallest (720 by 500), the Inspector hidden: the note fits the room. */
export const Narrow: Story = { tags: ["snap-width-720", "snap-height-500"] };
/** Under 832 with the Inspector shown: a file beside it. */
export const InspectorNarrow: Story = {
  args: { open: "file", toggle: true },
  tags: ["snap-width-720"],
};
/** A video with no frame keeps the panel for a video that cannot be played (for the interaction test). */
export const VideoNoFrame: Story = { args: { open: "video" }, tags: ["no-snap"] };
/** Nothing opened: the interaction test opens what it needs. */
export const Closed: Story = { args: { open: null }, tags: ["no-snap"] };
/** Links whose pictures a test holds, then refuses or answers. */
export const Asked: Story = { args: { open: null, asked: true }, tags: ["no-snap"] };
/** Any of the cases, chosen by hand. */
export const Playground: Story = {
  tags: ["no-snap"],
  argTypes: {
    open: {
      control: "select",
      options: CASES.map(([c]) => c),
    },
  },
};
