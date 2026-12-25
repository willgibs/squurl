import type { Item, ItemID } from "@squurl/api/types";
import { App, type HostServices, type InitialState, type PageAsk } from "@squurl/app";
import { createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Meta } from "@storybook/react-vite";
import { type ReactElement, useEffect, useState } from "react";
import "@squurl/app/styles.css";
import { storyHost } from "./fakeHost.ts";

// Saved SVGs as the Mac app has them: previews, and in the focused view what is on screen of one,
// drawn by the host for every zoom. The host never has the file itself for the page.

declare global {
  interface Window {
    /** What the host was asked for, in order: a use, or a part of the drawing. */
    __svgAsks?: string[];
    /** How often the core was asked to try one again. */
    __svgTries?: number;
  }
}

/** The core's dark tile, which a white mark stands on. */
const DARK = 0x2c2c2e;
const MARK =
  '<circle cx="40" cy="40" r="26" fill="#fff"/><rect x="80" y="26" width="100" height="28" rx="14" fill="#fff" fill-opacity=".6"/>';
const SVGS: { title: string; body: string; color?: number; cut?: boolean }[] = [
  { title: "White mark", body: MARK, color: DARK },
  { title: "Full poster", body: '<rect width="200" height="80" fill="#0f8a5f"/>', color: 0x0f8a5f },
  { title: "Cut short", body: MARK, cut: true },
];
const WHOLE = [0, 0, 200, 80];

const svg = (body: string, box = WHOLE, size = "") =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box.join(" ")}" ${size}>${body}</svg>`;
const picture = (body: string, box: number[], w: number, h: number) =>
  `data:image/svg+xml,${encodeURIComponent(svg(body, box, `width="${w}" height="${h}"`))}`;
const of = (item: Item) => SVGS.find((s) => s.title === item.title);

function SvgStory(): ReactElement {
  const [{ client, host, library }] = useState(() => {
    const library = new MockLibrary({ items: 8, seed: 11 });
    window.__svgAsks = [];
    window.__svgTries = 0;
    const host: HostServices = {
      mediaUrl: (item, use) => {
        const own = of(item);
        if (!own || item.color === undefined) return undefined;
        window.__svgAsks?.push(use);
        return picture(own.body, WHOLE, 768, 307);
      },
      pageUrl: (item, _page, ask: PageAsk) => {
        const own = of(item);
        if (!own) return undefined;
        const what =
          "width" in ask ? `w${ask.width}` : `z${ask.scale}.${ask.x}.${ask.y}.${ask.w}.${ask.h}`;
        window.__svgAsks?.push(what);
        if ("width" in ask) return picture(own.body, WHOLE, ask.width, Math.round(ask.width * 0.4));
        const box = [ask.x, ask.y, ask.w, ask.h].map((v) => (v * 1000) / ask.scale);
        return picture(own.body, box, ask.w, ask.h);
      },
    };
    const client = createCoreClient(inProcessTransport(library.connect()));
    const call = client.call.bind(client);
    client.call = (name, ...rest) => {
      if (name === "items.pages") window.__svgTries = (window.__svgTries ?? 0) + 1;
      return call(name, ...rest);
    };
    return { library, host: storyHost(host, true), client };
  });
  const [initial, setInitial] = useState<InitialState | null>(null);
  useEffect(() => {
    void (async () => {
      const { outcomes } = await client.call("items.add", {
        inputs: SVGS.map(({ title, body, cut }) => {
          const text = svg(body, WHOLE, 'width="200" height="80"');
          return {
            kind: "data" as const,
            mime: "image/svg+xml",
            base64: btoa(cut ? text.slice(0, -12) : text),
            fileName: `${title}.svg`,
            title,
          };
        }),
      });
      outcomes.forEach((added, i) => {
        const row = "id" in added ? library.tables.item.get(added.id as ItemID) : undefined;
        const color = SVGS[i]?.color;
        if (!row) return;
        if (color === undefined) delete row.color;
        else row.color = color as Item["color"] & number;
      });
      setInitial({ view: "all" });
    })();
  }, [client, library]);
  return initial ? <App client={client} host={host} initial={initial} /> : <div data-settling="" />;
}

export default {
  title: "App/SVG",
  component: SvgStory,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof SvgStory>;
export const Library = { tags: ["snap-wide", "snap-width-720", "snap-height-500"] };
