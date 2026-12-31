// Play (packages/app/src/shell/play): one thing after another over the whole window. The museum's
// pictures, and first one of each other kind, in the order `FIRST` names them.
import { App, type HostServices } from "@squurl/app";
import { samplePicture } from "@squurl/app/sample";
import "@squurl/app/styles.css";
import type { ItemID } from "@squurl/api/types";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useEffect, useState } from "react";
import museum from "../../museum/library.json";
import { storyPreferences } from "./fakeHost.ts";
import loopUrl from "./media/bounce.gif?url";
import clipUrl from "./media/dusk.mp4?url";
import clipStill from "./media/dusk.png?url";

const FILES = new Map(museum.items.map((item) => [item.sourceUrl, item.file]));

/** A page far taller than any window, its sections numbered. */
const TALL = { w: 900, h: 5400 };
const TALL_PAGE = `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${TALL.w}" height="${TALL.h}"><rect width="100%" height="100%" fill="#fbfaf7"/>${Array.from(
    { length: 9 },
    (_, i) =>
      `<g transform="translate(60 ${i * 600 + 60})"><text y="60" font-family="Helvetica" font-size="64" font-weight="700" fill="#22211f">Section ${i + 1}</text><rect y="110" width="780" height="380" fill="${i % 2 ? "#d9552b" : "#2b4fd9"}"/></g>`,
  ).join("")}</svg>`,
)}`;

const FIRST = {
  "A picture": {},
  "A page": { width: TALL.w, height: TALL.h },
  "A clip": { kind: "video", mime: "video/mp4", width: 320, height: 180 },
  "A loop": { kind: "gif", mime: "image/gif", width: 160, height: 120 },
  "A file": { kind: "file", mime: "application/zip", width: 0, height: 0 },
  "A note": {
    kind: "note",
    width: 0,
    height: 0,
    note: "Try the brick red from the woodblock prints.",
  },
  "A link": { kind: "url", width: 0, height: 0, url: "https://example.org/type-specimens" },
} as const;

/** `few`: only those, and one more picture. */
function PlayStory({ few = false }: { few?: boolean }): ReactElement {
  const [env, setEnv] = useState<{ client: CoreClient; host: HostServices }>();
  useEffect(() => {
    const count = Object.keys(FIRST).length + 1;
    const items = few ? museum.items.slice(0, count) : museum.items;
    const library = new MockLibrary({ library: { ...museum, items }, analysis: "manual" });
    const rows = [...library.tables.item.values()].sort((a, b) => b.addedAt - a.addedAt);
    const of = new Map<ItemID, string>();
    for (const [i, [title, as]] of Object.entries(FIRST).entries()) {
      const row = rows[i];
      if (!row) continue;
      const wordy = "kind" in as && as.kind !== "video" && as.kind !== "gif";
      if (wordy) for (const key of ["color", "sourceUrl", "fileName"] as const) delete row[key];
      Object.assign(row, { title, ...as });
      of.set(row.id, title);
    }
    const host: HostServices = {
      mediaUrl: (item, use, size) => {
        const title = of.get(item.id);
        if (title === "A page") return use === "play" ? undefined : TALL_PAGE;
        if (title === "A clip") return use === "play" ? clipUrl : clipStill;
        if (title === "A loop") return loopUrl;
        if (use === "play") return undefined;
        const file = item.sourceUrl && FILES.get(item.sourceUrl);
        return file ? samplePicture(file, use, size) : undefined;
      },
      preferences: storyPreferences(),
      presentingBoard: (on) => document.documentElement.toggleAttribute("data-display-on", on),
    };
    setEnv({ client: createCoreClient(inProcessTransport(library.connect())), host });
  }, [few]);
  if (!env) return <div data-settling="" />;
  return <App client={env.client} host={env.host} initial={{}} />;
}

export default {
  title: "App/Play",
  component: PlayStory,
  parameters: { layout: "fullscreen" },
  // The window at rest is another story's; what is played moves.
  tags: ["no-snap"],
} satisfies Meta<typeof PlayStory>;
type Story = StoryObj<typeof PlayStory>;

export const Museum: Story = {};
export const Few: Story = { args: { few: true } };
