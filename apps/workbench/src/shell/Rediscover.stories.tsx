// Rediscover: a few old saves a day, one at a time and large, each like the one before it, and the
// day's saves together at the end. On the museum pictures, with their palettes and their palettes
// (the mock compares these by palette), added over the last two years of a pinned day.
import type { ItemKind } from "@squurl/api/types";
import { App, type HostServices } from "@squurl/app";
import { memoryPreferences, samplePicture } from "@squurl/app/sample";
import "@squurl/app/styles.css";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useEffect, useState } from "react";
import museum from "../../museum/library.json";
import { withFakeHost } from "./fakeHost.ts";
import dusk from "./media/dusk.mp4";

declare global {
  interface Window {
    /** Test hook: the story's core, its client, and its day, which a test can move on. */
    __rediscover?: { library: MockLibrary; client: CoreClient; now: Date };
  }
}

const DAY = 86_400_000;
/** 13 November 2026, 9:00: the mock's own day. */
const NOW = Date.UTC(2026, 10, 13, 9);

/** A save that is no picture, a day after the sixth old one, so it stands in that one's week. */
const WORDS: Record<string, { kind: ItemKind; title?: string; note?: string; url?: string }> = {
  note: {
    kind: "note",
    note: "Water drawn as parallel lines, never as blue. Try it for the spring poster.",
  },
  link: {
    kind: "url",
    title: "Type specimens to revisit",
    url: "https://example.com/type-specimens",
  },
  file: { kind: "file", title: "Spring poster brief" },
};
type Special = "tall" | "wide" | "video" | keyof typeof WORDS;

interface Setup {
  /** Old saves (added over 30 days ago); the three newest saves come on top. */
  old?: number;
  /** One save of another sort, which the day begins with, or meets as its third. */
  with?: Special;
  /** Opens the place and goes this many saves on; past the last one is the end. */
  steps?: number;
  /** Shows the library, or the Inbox (every sample is in a collection), and opens nothing. */
  closed?: "library" | "inbox";
  /** Every save was added this many days ago. */
  young?: number;
  /** The new pictures' name, which the first line of the day says. */
  named?: string;
}

const FILES = new Map(museum.items.map((item) => [item.sourceUrl, item.file]));
/** Drawn here, so that a story holds the two shapes the samples have none of. */
function drawn(w: number, h: number): string {
  const n = Math.max(1, Math.round(h / w));
  const bands = Array.from(
    { length: 12 * n },
    (_, i) =>
      `<rect x="0" y="${(i * h) / (12 * n)}" width="${w}" height="${h / (12 * n)}" fill="hsl(${200 + i * 7} 45% ${30 + ((i * 13) % 45)}%)"/>`,
  ).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${bands}<circle cx="${w / 2}" cy="${Math.min(w, h) / 2}" r="${Math.min(w, h) / 3}" fill="#f4ead7"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
const SHAPES: Record<"tall" | "wide", [number, number]> = { tall: [900, 6400], wide: [3600, 480] };

function make(s: Setup) {
  const pictures = museum.items.slice(0, (s.old ?? 60) + 3);
  const items = pictures.map((item, i) => ({
    ...item,
    ...(s.named !== undefined && i < 3 ? { title: s.named } : {}),
    // Three this week, then one every eleven days from the 40th.
    age: (s.young ?? (i < 3 ? 1 + 2 * i : 40 + 11 * (i - 3))) * DAY + i,
  }));
  const library = new MockLibrary({ startTime: NOW, library: { ...museum, items } });
  const rows = [...library.tables.item.values()].sort((a, b) => b.addedAt - a.addedAt);
  const words = s.with && WORDS[s.with];
  if (words) {
    // They were seeded as pictures: these have none to read.
    const { readings } = library.analysis as unknown as { readings: Map<string, unknown> };
    // One in every week: whichever the day begins with, the third is this.
    for (const [i, row] of rows.entries()) {
      if (i < 3 || i % 2 === 0) continue;
      const none = { title: undefined, sourceUrl: undefined, sourceTitle: undefined };
      Object.assign(row, none, { width: 0, height: 0, color: undefined }, words);
      readings.delete(row.id);
      row.addedAt = (rows[i - 1]?.addedAt ?? 0) - 1000;
    }
  }
  const shape = s.with === "tall" || s.with === "wide" ? SHAPES[s.with] : null;
  const picture = shape && drawn(...shape);
  if (shape)
    for (const row of rows.slice(3)) Object.assign(row, { width: shape[0], height: shape[1] });
  if (s.with === "video")
    for (const row of rows.slice(3)) Object.assign(row, { kind: "video", mime: "video/mp4" });
  const client = createCoreClient(inProcessTransport(library.connect()));
  const mediaUrl: HostServices["mediaUrl"] = (item, use, size) => {
    if (use === "play") return item.kind === "video" ? dusk : undefined;
    const file = item.sourceUrl && FILES.get(item.sourceUrl);
    if (!file) return undefined;
    const age = NOW - Date.parse(item.addedAt);
    return picture && age > 30 * DAY ? picture : samplePicture(file, use, size);
  };
  return { library, client, mediaUrl };
}

const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
async function until<T>(get: () => T | null | undefined | false): Promise<T> {
  for (;;) {
    const v = get();
    if (v) return v;
    await frame();
  }
}
const loaded = () =>
  [...document.querySelectorAll<HTMLImageElement>(".sq-morph img[src], .sq-rediscover img")].every(
    (i) => i.complete,
  );

async function run(s: Setup): Promise<void> {
  await until(() => !document.querySelector(".sq-shell[data-settling]"));
  if (s.closed) return;
  // By its key: a narrow window has no sidebar to press it in.
  const opens = { key: "R", code: "KeyR", metaKey: true, shiftKey: true, bubbles: true };
  document.dispatchEvent(new KeyboardEvent("keydown", opens));
  const place = () =>
    document.querySelector(
      ".sq-rediscover-why, .sq-rediscover-end, .sq-rediscover[data-beside-rail]",
    );
  await until(place);
  const count = () => document.querySelector(".sq-focus-count")?.textContent;
  for (let i = 0; i < (s.steps ?? 0); i++) {
    const was = count();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "j", bubbles: true }));
    await until(() => count() !== was);
  }
  await until(loaded);
  // Whole: WebKit draws a picture a little differently from a smaller copy it decoded first.
  await Promise.all(
    [...document.querySelectorAll<HTMLImageElement>(".sq-rediscover img, .sq-rediscover-from")].map(
      (img) => img.decode().catch(() => {}),
    ),
  );
  await until(() => document.getAnimations().every((a) => a.playState !== "running"));
}

function RediscoverStory(s: Setup): ReactElement {
  const [env, setEnv] = useState<{ client: CoreClient; host: HostServices }>();
  const [driving, setDriving] = useState(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: made once per story.
  useEffect(() => {
    const { library, client, mediaUrl } = make(s);
    window.__rediscover = { library, client, now: new Date(NOW) };
    const preferences = memoryPreferences(window.__storyPreferences);
    window.__storyPreferencesKept = preferences;
    const dragOut = window.__dragOutHost;
    setEnv({
      client,
      host: withFakeHost({ mediaUrl, preferences, ...(dragOut ? { dragOut } : {}) }),
    });
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: driven once.
  useEffect(() => {
    if (env) void run(s).then(() => setDriving(false));
  }, [env]);
  if (!env) return <div data-settling="" />;
  return (
    <div style={{ display: "contents" }}>
      <App
        client={env.client}
        host={env.host}
        initial={s.closed === "inbox" ? { view: "inbox" } : {}}
        search={{ now: () => window.__rediscover?.now ?? new Date(NOW), locale: "en-US" }}
      />
      {driving ? <span data-settling="" hidden /> : null}
    </div>
  );
}

export default {
  title: "App/Rediscover",
  component: RediscoverStory,
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide"],
} satisfies Meta<typeof RediscoverStory>;
type Story = StoryObj<typeof RediscoverStory>;

/** The first of the day, and the new picture it is like. */
export const First: Story = { args: {} };

/** Gone on: the last one is the small picture beside the line. */
export const GoneOn: Story = { args: { steps: 2 } };

/** The seven together. */
export const Together: Story = { args: { steps: 7 } };

/** The new picture's name is longer than the line: it alone gives way. */
export const LongName: Story = {
  args: {
    named:
      "Capriccio: A Palace with a Courtyard by the Lagoon, with Figures, Boats and a Distant View of the Church",
  },
};

/** A note, a link and a file, met among the pictures. */
export const ANote: Story = { args: { with: "note", steps: 2 } };
export const ALink: Story = { args: { with: "link", steps: 2 } };
export const AFile: Story = { args: { with: "file", steps: 2 } };

/** A very tall picture starts at its top and goes under the ground before the line. */
export const VeryTall: Story = { args: { with: "tall" } };
export const VeryWide: Story = { args: { with: "wide" } };
export const AVideo: Story = { args: { with: "video" }, tags: ["no-snap"] };

/** Twenty old saves: three a day. */
export const Few: Story = { args: { old: 20, steps: 3 } };

/** Nothing is old yet: the day it will be. */
export const Young: Story = { args: { old: 9, young: 12 } };

/** The rail's row, with nothing open. */
export const Closed: Story = { args: { closed: "library" }, tags: ["no-snap"] };

/** An emptied Inbox offers it. */
export const EmptyInbox: Story = { args: { closed: "inbox" } };
