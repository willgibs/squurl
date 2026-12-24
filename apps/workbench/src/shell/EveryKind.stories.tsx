// One save of every kind and of every odd shape there is, for what goes from one save to the next:
// Sort, Rediscover and the focused view (tests/interaction/every-kind.spec.ts). Pictures and pages
// are drawn here in code.
import type { ItemID } from "@squurl/api/types";
import { App, type HostServices } from "@squurl/app";
import "@squurl/app/styles.css";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Meta } from "@storybook/react-vite";
import { type ReactElement, useEffect, useState } from "react";
import { storyHost } from "./fakeHost.ts";
import clipUrl from "./media/dusk.mp4?url";

declare global {
  interface Window {
    /** Test hook: the saves' names, the newest first, and the one whose file is missing. */
    __everyKind?: { names: string[]; now: Date };
  }
}

const DAY = 86_400_000;

/** Every picture and its size in px. Those past 1 to 3 open at the width that fits. */
const PICTURES: Record<string, [w: number, h: number, kind?: "video" | "gif"]> = {
  "Square print": [1400, 1400],
  "Whole page of a site": [1290, 4658],
  "Shelf banner": [3600, 480],
  "Small icon": [32, 32],
  "Large scan": [9000, 7000],
  "Short clip": [1280, 720, "video"],
  "Moving picture": [640, 480, "gif"],
  "Lost original": [1600, 1200],
};
const PAGES = 12;
const LONG = Array.from({ length: 30 }, (_, i) => `Sheet ${i + 1}. ${"Brick red. ".repeat(12)}`);

function drawn(name: string, w: number, h: number): string {
  const hue = (name.length * 47) % 360;
  const n = Math.max(3, Math.round((6 * h) / w));
  const bars = Array.from(
    { length: n },
    (_, i) =>
      `<rect x="${w * 0.1}" y="${((i + 0.3) * h) / n}" width="${w * (0.8 - (i % 3) * 0.15)}" height="${(h / n) * 0.4}"/>`,
  );
  return `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="hsl(${hue} 40% 82%)"/><g fill="hsl(${hue} 45% 32%)">${bars.join("")}</g></svg>`,
  )}`;
}

interface Setup {
  /** Every save was added long enough ago for Rediscover, and only what one day holds of them. */
  old?: boolean;
}

async function make(old: boolean) {
  const library = new MockLibrary({
    library: {
      collections: [{ name: "Posters" }, { name: "Pages" }],
      items: Object.entries(PICTURES).map(([title, [width, height]], i) => ({
        title,
        age: (i + 1) * 60_000,
        width,
        height,
        collections: [],
        // Greys a step apart: alike, and none so near that Rediscover takes it for a copy.
        palette: [{ color: 0x141414 * (i + 2), share: 1000 }],
      })),
    },
  });
  const client = createCoreClient(inProcessTransport(library.connect()));
  const add = async (input: object): Promise<ItemID> => {
    const { outcomes } = await client.call("items.add", { inputs: [input as never] });
    const [added] = outcomes;
    if (!added || !("id" in added) || !added.id) throw new Error("not added");
    return added.id;
  };
  const pdf = await add({
    kind: "data",
    mime: "application/pdf",
    base64: btoa(
      "%PDF-1.4\n1 0 obj<</Type/Page/MediaBox[0 0 612 792]>>endobj\n2 0 obj<</Type/Page/MediaBox[0 0 612 792]>>endobj\n%%EOF",
    ),
    fileName: "Brand book.pdf",
    title: "Brand book",
  });
  library.pages.set(pdf, {
    pages: Array.from({ length: PAGES }, () => ({ width: 612, height: 792 })),
  });
  await add({ kind: "note", text: "Try the brick red from the woodblock prints." });
  if (!old) {
    await add({ kind: "note", text: LONG.join("\n\n") });
    await add({ kind: "url", url: "https://example.com/type-specimens", title: "Type specimens" });
    await add({ kind: "url", url: "https://example.org/notes/grids-and-margins" });
    await add({
      kind: "data",
      mime: "application/x-palette",
      fileName: "Palette export.sqx",
      base64: "AAEC",
    });
  }
  const rows = [...library.tables.item.values()];
  for (const row of rows) {
    const [, , kind] = PICTURES[row.title ?? ""] ?? [];
    if (kind) Object.assign(row, { kind, mime: kind === "gif" ? "image/gif" : "video/mp4" });
    if (old) row.addedAt -= (60 + 11 * rows.indexOf(row)) * DAY;
  }
  rows.sort((a, b) => b.addedAt - a.addedAt);
  return { library, client, lost: rows.find((r) => r.title === "Lost original")?.id, rows };
}

/** The core, with one original that is not there. */
const losing = (client: CoreClient, lost: ItemID | undefined): CoreClient => ({
  ...client,
  call: (async (command: string, ...args: unknown[]) => {
    const [params] = args as [{ ids?: ItemID[]; variant?: string } | undefined];
    const answer = await (client.call as (c: string, ...a: unknown[]) => Promise<unknown>)(
      command,
      ...args,
    );
    if (command !== "items.media" || params?.variant !== "original" || !lost) return answer;
    if (!params.ids?.includes(lost)) return answer;
    const { media, missing } = answer as { media: { id: ItemID }[]; missing: ItemID[] };
    return {
      ...(answer as object),
      media: media.filter((m) => m.id !== lost),
      missing: [...new Set([...missing, lost])],
    };
  }) as CoreClient["call"],
});

function EveryKindStory({ old = false }: Setup): ReactElement {
  const [env, setEnv] = useState<{ client: CoreClient; host: HostServices } | null>(null);
  useEffect(() => {
    void make(old).then(({ client, lost, rows }) => {
      window.__everyKind = { names: rows.map((r) => r.title ?? r.kind), now: new Date() };
      const host: HostServices = {
        mediaUrl: (item, use) => {
          const [w, h, kind] = PICTURES[item.title ?? ""] ?? [];
          if (w && h) {
            if (use === "play") return kind === "video" ? clipUrl : undefined;
            return drawn(item.title ?? "", w, h);
          }
          return item.pageCount && use !== "play" ? drawn("1", 612, 792) : undefined;
        },
        pageUrl: (_, page) => drawn(String(page), 612, 792),
      };
      setEnv({ client: losing(client, lost), host: storyHost(host, true) });
    });
  }, [old]);
  return env ? (
    <App
      client={env.client}
      host={env.host}
      initial={{ view: old ? "all" : "inbox" }}
      library={{ countInbox: true }}
    />
  ) : (
    <div data-settling="" />
  );
}

export default {
  title: "App/Every kind",
  component: EveryKindStory,
  parameters: { layout: "fullscreen" },
  tags: ["no-snap"],
} satisfies Meta<typeof EveryKindStory>;
export const Inbox = { args: {} };
export const Old = { args: { old: true } };
