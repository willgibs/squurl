// A save whose file went missing (lane MF1; board R14-3 for the card, R10-5 w2 for the focused
// view). The Mac host's core says so through `items.media`; here a stand-in wraps the mock's
// client and answers it with chosen saves in `missing`. Every picture is drawn here in code from
// the save's own color (SVG); no image file is used.
import { App, type HostServices } from "@squurl/app";
import "@squurl/app/styles.css";
import type { Event, Item, ItemID } from "@squurl/api/types";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useEffect, useState } from "react";
import { storyHost } from "./fakeHost.ts";

type Show = "three" | "every" | "focus" | "video" | "details" | "menu" | "chip" | "caption";
interface Setup {
  show: Show;
}

declare global {
  interface Window {
    /** The stand-in's state: the ids it calls missing, the ids whose pictures fail to load from
     * now on, each `items.media` ask, and `ready`, which sends a `media.ready` for ids (with
     * `original`, as MF0 does when a file is put back, unless other variants are named). */
    __missingFiles?: {
      ids: Set<ItemID>;
      broken: Set<ItemID>;
      asked: ItemID[][];
      ready(ids: ItemID[], variants?: string[]): void;
    };
  }
}

const svg = (w: number, h: number, body: string) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`,
  )}`;

/** A small composition in the save's color: a field, a disc and two bars, placed by its id. */
function art(it: Item): string | undefined {
  if (it.kind === "url" || it.kind === "post" || it.kind === "note") return undefined;
  const w = it.width || 400;
  const h = it.height || 300;
  let n = 7;
  for (const ch of it.id) n = (n * 31 + ch.charCodeAt(0)) >>> 0;
  const fill = `#${(it.color ?? 0x8ea59b).toString(16).padStart(6, "0")}`;
  const cx = 25 + (n % 50);
  const cy = 25 + ((n >>> 7) % 45);
  const r = 12 + ((n >>> 13) % 18);
  const bar = 12 + ((n >>> 3) % 60);
  return svg(
    w,
    h,
    `<rect width="${w}" height="${h}" fill="${fill}"/>` +
      `<circle cx="${(cx * w) / 100}" cy="${(cy * h) / 100}" r="${(r * Math.min(w, h)) / 100}" fill="#F6F1E8" fill-opacity="0.85"/>` +
      `<rect x="${w * 0.1}" y="${(bar * h) / 100}" width="${w * 0.5}" height="${h * 0.05}" fill="#1F2A44" fill-opacity="0.75"/>` +
      `<rect x="${w * 0.1}" y="${((bar + 8) * h) / 100}" width="${w * 0.32}" height="${h * 0.05}" fill="#1F2A44" fill-opacity="0.5"/>`,
  );
}

/** The mock's client, with `items.media` for originals answered from `missing`. */
function standIn(real: CoreClient, missing: Set<ItemID>): CoreClient {
  const handlers = new Set<(e: Event) => void>();
  const asked: ItemID[][] = [];
  window.__missingFiles = {
    ids: missing,
    broken: new Set(),
    asked,
    ready: (ids, variants = ["original"]) => {
      const e = { event: "media.ready", at: new Date().toISOString(), itemIds: ids } as const;
      for (const h of handlers) h({ ...e, truncated: false, variants } as Event);
    },
  };
  return {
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
        asked.push(p.ids);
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
// A canceled animation's promise rejects (a missing card turning plain lays the grid out again
// while it still moves: lane CD1); the story still settles.
const animationsDone = () =>
  Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined)));
const settled = () =>
  !document.querySelector(".sq-shell [data-settling]:not([data-story-driving])") &&
  !document.querySelector(".sq-shell[data-settling]");
const cardOf = (id: ItemID) => {
  const ctl = window.__squurlShell?.grid?.controller;
  const idx = ctl?.rows.indexOf(id) ?? -1;
  return document.querySelector<HTMLElement>(`.sq-grid [data-idx='${idx}']`);
};

/** Which saves the story calls missing, from the grid's first places (newest first). */
function chosen(library: MockLibrary, show: Show): ItemID[] {
  const items = [...library.tables.item.values()]
    .filter((r) => r.trashedAt === undefined && r.hiddenAt === undefined)
    .sort((a, b) => (a.addedAt < b.addedAt ? 1 : -1));
  const files = items.filter((r) => r.kind !== "url" && r.kind !== "post" && r.kind !== "note");
  if (show === "every") return files.map((r) => r.id as ItemID);
  if (show === "three") return [1, 4, 8].flatMap((i) => (files[i] ? [files[i].id as ItemID] : []));
  const one = files.find((r) => r.kind === (show === "video" ? "video" : "image"));
  return one ? [one.id as ItemID] : [];
}

async function drive(show: Show, ids: ItemID[]): Promise<void> {
  await until(settled);
  await until(() => document.querySelectorAll(".sq-grid-card[data-missing]").length > 0);
  // Missing cards turn plain and the grid re-packs (lane CD1): a card that came into view is asked
  // about once its record arrives, a frame later (useMissingFiles). Settle after that ask.
  await until(() => {
    const ctl = window.__squurlShell?.grid?.controller;
    return !!ctl && ctl.visible.every((i) => ctl.records?.get(ctl.rows.idAt(i)) !== undefined);
  });
  await frame();
  await new Promise((r) => setTimeout(r, 0));
  // A missing save is a plain card with no picture (lane CD1): a view of missing saves alone
  // (every file missing, a search found by picture text, the Trash) shows none.
  if (show !== "every" && show !== "chip" && show !== "caption")
    await until(() => [...document.querySelectorAll(".sq-grid-card > img")].length > 0);
  const id = ids[0];
  if (id && (show === "focus" || show === "video" || show === "details")) {
    const c = await until(() => cardOf(id));
    c.focus();
    c.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
    );
    await until(() => document.querySelector(".sq-focus-failed"));
    await frame();
    await animationsDone();
    if (show === "details") {
      const details = await until(() =>
        [...document.querySelectorAll<HTMLElement>(".sq-shell-inspector h3")].find(
          (h) => h.textContent === "Details",
        ),
      );
      details.scrollIntoView({ block: "start" });
    }
  }
  if (id && show === "chip") {
    await until(() => cardOf(id)?.querySelector(".sq-card-source:not(.sq-grid-caption)"));
  }
  if (id && show === "caption") {
    const c = await until(() => cardOf(id));
    c.dataset.preview = "hover";
    await until(() => c.querySelector(".sq-grid-caption"));
  }
  if (id && show === "menu") {
    const c = await until(() => cardOf(id));
    const r = c.getBoundingClientRect();
    c.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: r.left + r.width / 2,
        clientY: r.top + 24,
      }),
    );
    await until(() => document.querySelector(".sq-menu-item[data-disabled]"));
  }
  await frame();
  await animationsDone();
}

function MissingStory({ show }: Setup): ReactElement {
  const [env] = useState(() => {
    const library = new MockLibrary({ items: 60, seed: 3 });
    const ids = chosen(library, show);
    // The Details' File row needs a file name (the seed gives none): R14's own.
    const row = ids[0] ? library.tables.item.get(ids[0]) : undefined;
    if (row && show !== "every") row.fileName = "harbor-poster-final.png";
    // The hover caption is the Trash's ("29 days"): the missing save was moved there a day ago.
    if (show === "caption" && row) row.trashedAt = Date.now() - 86_400_000;
    // Found only by the text read in its picture: the picture-text chip at rest.
    if (show === "chip" && ids[0]) {
      const own = library.analysis.searchText.bind(library.analysis);
      const read = ids[0];
      library.analysis.searchText = (id) =>
        id === read ? "QUAYSIDE 26\nsummer festival on the quay" : own(id);
    }
    const client = standIn(createCoreClient(inProcessTransport(library.connect())), new Set(ids));
    // A drag out is handed to a recording stand-in when a test installs one (drag-out.spec.ts).
    const base: HostServices = {
      // A picture a test broke answers as a variant the core cannot make does: it fails to load.
      mediaUrl: (it) =>
        window.__missingFiles?.broken.has(it.id) ? "data:image/png;base64,AAAA" : art(it),
      ...(window.__dragOutHost ? { dragOut: window.__dragOutHost } : {}),
    };
    return { client, ids, host: storyHost(base, true) };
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
        initial={{
          view: show === "caption" ? "trash" : "all",
          ...(show === "chip" ? { search: "quayside" } : {}),
        }}
      />
      {driving ? <span data-settling="" data-story-driving="" hidden /> : null}
    </div>
  );
}

export default {
  title: "App/Missing file",
  component: MissingStory,
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide"],
} satisfies Meta<typeof MissingStory>;
type Story = StoryObj<typeof MissingStory>;

/** Three saves whose files are missing among many: faded and gray, with the mark (R14-3). */
export const ThreeMissing: Story = { args: { show: "three" } };
/** `originals/` moved: every file-carrying card faded; links and notes as built. */
export const EveryFileMissing: Story = { args: { show: "every" } };
/** The focused view of a missing picture: faded, with one panel and Move to Trash (R10-5 w2). */
export const FocusedPicture: Story = { args: { show: "focus" } };
/** A missing video: its poster faded, and this panel, never "cannot be played". */
export const FocusedVideo: Story = { args: { show: "video" } };
/** The Inspector's Details: the File row says "· missing". */
export const InspectorDetails: Story = { args: { show: "details" } };
/** The card's menu for a missing save: the rows that need the file are dimmed. */
export const CardMenu: Story = { args: { show: "menu" } };
/** A missing save found by its picture's text: the chip at rest sits beside the mark. */
export const MissingWithChip: Story = { args: { show: "chip" } };
/** A missing save in the Trash, its caption on hover: the mark stays above it, the words clear. */
export const MissingWithCaption: Story = { args: { show: "caption" } };
/** The window at its smallest (720 by 500): the panel still fits over the stage. */
export const FocusedSmallest: Story = {
  args: { show: "focus" },
  tags: ["snap-width-720", "snap-height-500"],
};
