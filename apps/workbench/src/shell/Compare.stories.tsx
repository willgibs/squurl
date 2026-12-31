// Two to four pictures looked at together (packages/app/src/compare): prints of several shapes, and
// among them what is awkward: a scroll of a picture, a banner, a name that is too long and none, a
// clip, a loop, and a logo on no ground of its own.
import { App, type HostServices } from "@squurl/app";
import { samplePicture } from "@squurl/app/sample";
import "@squurl/app/styles.css";
import type { Item } from "@squurl/api/types";
import { createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useState } from "react";
import museum from "../../museum/library.json";
import { storyHost } from "./fakeHost.ts";
import loopUrl from "./media/bounce.gif?url";
import clipUrl from "./media/dusk.mp4?url";
import clipStill from "./media/dusk.png?url";

const FILES = new Map(museum.items.map((item) => [item.sourceUrl, item.file]));
/** By their names in the museum's list; the newest first, as they stand in the grid. */
const SHOWN = [
  "met-37193",
  "cma-126086",
  "aic-130521",
  "cma-156858",
  "met-211388",
  "aic-87064",
  "cma-159240",
  "met-700315",
  "cma-171296",
  "cma-98708",
  "met-39649",
  "cma-109212",
];
/** The core's tile for what is dark on nothing. */
const LIGHT_TILE = 0xf0f0ee;
const LOGO = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="240"><circle cx="120" cy="120" r="96" fill="#161616"/><path d="M260 60h360v32H260zm0 88h240v32H260z" fill="#161616"/></svg>',
)}`;

type Look = Partial<Pick<Item, "kind" | "mime" | "title" | "width" | "height" | "color">> & {
  src?: string;
  play?: string;
};
const LOOKS: Record<string, Look> = {
  "cma-159240": { title: `${"A title page with a name that goes on, ".repeat(6)}and on` },
  "met-700315": { title: "", src: LOGO, width: 640, height: 240, color: LIGHT_TILE },
  "cma-171296": {
    kind: "video",
    mime: "video/mp4",
    src: clipStill,
    play: clipUrl,
    width: 1920,
    height: 1080,
  },
  "cma-98708": {
    kind: "gif",
    mime: "image/gif",
    src: loopUrl,
    play: loopUrl,
    width: 160,
    height: 120,
  },
};

function CompareStory(): ReactElement {
  const [env] = useState(() => {
    const items = SHOWN.map((file, i) => {
      const item = museum.items.find((one) => one.file === file) as (typeof museum.items)[number];
      return { ...item, age: 1000 * (i + 1) };
    });
    const library = new MockLibrary({ library: { ...museum, items }, analysis: "manual" });
    for (const row of library.tables.item.values()) {
      const { src: _src, play: _play, ...look } = LOOKS[FILES.get(row.sourceUrl ?? "") ?? ""] ?? {};
      Object.assign(row, look);
    }
    const mediaUrl: HostServices["mediaUrl"] = (item, use, at) => {
      const file = FILES.get(item.sourceUrl ?? "");
      const look = file ? LOOKS[file] : undefined;
      if (use === "play") return look?.play;
      return look?.src ?? (file ? samplePicture(file, use, at) : undefined);
    };
    return {
      client: createCoreClient(inProcessTransport(library.connect())),
      host: storyHost({ mediaUrl }, true, { "grid.cardSize": '"small"' }),
    };
  });
  return <App client={env.client} host={env.host} initial={{}} />;
}

export default {
  title: "App/Compare",
  component: CompareStory,
  parameters: { layout: "fullscreen" },
  // The library it starts from: what comes of it takes a choice, which a test makes.
  tags: ["no-snap"],
} satisfies Meta<typeof CompareStory>;

export const Prints: StoryObj<typeof CompareStory> = {};
