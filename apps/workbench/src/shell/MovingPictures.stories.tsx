// Videos and animated pictures among the others, on cards and on shelves: the sign at rest, and
// what an interaction test plays under the pointer. Most are museum pictures that say they are
// videos, so a picture of the sign waits for no decoder; the clips are those of the focused view.
import { App, type HostServices, type InitialState } from "@squurl/app";
import "@squurl/app/styles.css";
import type { Item, ItemID } from "@squurl/api/types";
import { samplePicture } from "@squurl/app/sample";
import { createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useEffect, useState } from "react";
import museum from "../../museum/library.json";
import { storyHost } from "./fakeHost.ts";
import loopUrl from "./media/bounce.gif?url";
import clipUrl from "./media/dusk.mp4?url";
import clipStill from "./media/dusk.png?url";
import longUrl from "./media/dusk-long.mp4?url";
import longStill from "./media/dusk-long.png?url";

declare global {
  interface Window {
    /** Every item's media is said to be ready once more, as when another preview was made of it. */
    __mediaReadyAgain?: () => void;
  }
}

interface Setup {
  size?: "small" | "medium" | "large";
  show: "signs" | "shelves" | "plays";
}

interface Clip {
  kind: "video" | "gif";
  mime?: string;
  url: string;
  still?: string;
  w: number;
  h: number;
  /** Its bytes are damaged. */
  broken?: boolean;
}

/** Named by what a test asks of them. */
const CLIPS: Record<string, Clip> = {
  "A clip": { kind: "video", url: clipUrl, still: clipStill, w: 1920, h: 1080 },
  "A long clip": { kind: "video", url: longUrl, still: longStill, w: 1920, h: 1080 },
  "A loop": { kind: "gif", url: loopUrl, w: 160, h: 120 },
  "A damaged clip": {
    kind: "video",
    url: clipUrl,
    still: clipStill,
    w: 1920,
    h: 1080,
    broken: true,
  },
  "A clip in an odd format": {
    kind: "video",
    mime: "video/x-squurl-unplayable",
    url: clipUrl,
    still: clipStill,
    w: 1920,
    h: 1080,
  },
  "A missing clip": { kind: "video", url: clipUrl, still: clipStill, w: 1920, h: 1080 },
};

const FILES = new Map(museum.items.map((item) => [item.sourceUrl, item.file]));

/** Shapes a card seldom has, for the museum pictures that take them, newest first. */
const SHAPES: Record<number, readonly [number, number]> = { 3: [2400, 200], 6: [400, 1900] };

function Moving({ size = "medium", show }: Setup): ReactElement {
  const [env] = useState(() => {
    const library = new MockLibrary({ library: museum });
    const rows = [...library.tables.item.values()].sort((a, b) => b.addedAt - a.addedAt);
    const plays = new Map<ItemID, { url: string; still: string | undefined }>();
    const missing = new Set<ItemID>();
    const ids = rows.map((row) => row.id);
    let version = 0;
    window.__mediaReadyAgain = () => {
      version += 1;
      library.mediaReady(ids, ["large"]);
    };
    const clips = show === "plays" ? Object.entries(CLIPS) : [];
    for (const [i, row] of rows.entries()) {
      const clip = clips[i];
      if (clip) {
        const [title, { kind, mime, w, h }] = clip;
        Object.assign(row, { title, kind, width: w, height: h });
        row.mime = mime ?? (kind === "gif" ? "image/gif" : "video/mp4");
        if (title === "A missing clip") missing.add(row.id);
      } else if (show !== "plays" && i % 3 !== 1) {
        const [width, height] = SHAPES[i] ?? [row.width, row.height];
        const gif = i % 3 === 2;
        Object.assign(row, { width, height, kind: gif ? "gif" : "video" });
        row.mime = gif ? "image/gif" : "video/mp4";
      }
    }
    const mediaUrl: HostServices["mediaUrl"] = (item: Item, use, at) => {
      const clip = plays.get(item.id);
      if (use === "play" && clip) return version ? `${clip.url}#v=${version}` : clip.url;
      if (use === "play") return item.kind === "gif" ? loopUrl : "./no-clip.mp4";
      if (clip?.still) return clip.still;
      const file = item.sourceUrl === undefined ? undefined : FILES.get(item.sourceUrl);
      return file === undefined ? undefined : samplePicture(file, use, at);
    };
    const real = createCoreClient(inProcessTransport(library.connect()));
    const client: typeof real = {
      subscribe: (handler) => real.subscribe(handler),
      onReconnect: (handler) => real.onReconnect?.(handler) ?? (() => {}),
      call: ((command: string, ...args: unknown[]) => {
        const asked = args[0] as { ids: ItemID[]; variant: string };
        if (command === "items.media" && asked.variant === "original") {
          const gone = asked.ids.filter((id) => missing.has(id));
          return Promise.resolve({ media: [], missing: gone, pending: [] });
        }
        return (real.call as (c: string, ...a: unknown[]) => Promise<unknown>)(command, ...args);
      }) as typeof real.call,
    };
    const host = storyHost({ mediaUrl }, true, { "grid.cardSize": JSON.stringify(size) });
    return { client, host, plays, ids, clips };
  });
  const [ready, setReady] = useState(false);
  useEffect(() => {
    void (async () => {
      for (const [i, [, clip]] of env.clips.entries()) {
        // Blobs, which every engine can seek.
        const blob = clip.broken
          ? new Blob([new Uint8Array(64).fill(7)], { type: "video/mp4" })
          : await (await fetch(clip.url)).blob();
        const id = env.ids[i];
        if (id) env.plays.set(id, { url: URL.createObjectURL(blob), still: clip.still });
      }
      setReady(true);
    })();
  }, [env]);
  if (!ready) return <div data-settling="" />;
  const initial: InitialState = show === "shelves" ? { mode: "collections" } : { view: "all" };
  return <App client={env.client} host={env.host} initial={initial} />;
}

export default {
  title: "App/Moving pictures",
  component: Moving,
  parameters: { layout: "fullscreen" },
  // Photographs make large pictures: the smallest window shows as much of the sign.
  tags: ["snap-wide", "snap-width-720", "snap-height-500"],
} satisfies Meta<typeof Moving>;
type Story = StoryObj<typeof Moving>;

/** Two of three cards move: a small triangle in the ink of its corner. */
export const Signs: Story = { args: { show: "signs" } };
export const SignsSmall: Story = { args: { show: "signs", size: "small" } };
export const OnShelves: Story = { args: { show: "shelves" } };
/** For interaction tests: clips that play, one that is damaged, one no engine takes, one missing. */
export const Playground: Story = { args: { show: "plays" }, tags: ["no-snap"] };
